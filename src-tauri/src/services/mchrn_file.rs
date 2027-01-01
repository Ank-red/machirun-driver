//! `.mchrn` 路線プリセットファイルの保存・読み込み。

use super::global_keys::NativeDialogKeySuppressGuard;
use super::process_path::is_symlink_or_reparse_point;
use crate::error::{AppError, AppResult};
use crate::models::file::{RawFileResult, StartupLoadResult};
use crate::state::AppState;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_WRITE_SEQ: AtomicU64 = AtomicU64::new(1);

/// `read_raw_file` で許可する1ファイルあたりの最大読み込みサイズ (256 MiB)
const MAX_RAW_FILE_BYTES: u64 = 256 * 1024 * 1024;
/// 初期バッファ確保上限 (8 MiB、過大な事前確保を防止)
const MAX_INITIAL_READ_CAP_BYTES: u64 = 8 * 1024 * 1024;
/// 読み込みを許可する拡張子（ASCII 大文字・小文字無視）
const ALLOWED_READ_EXTENSIONS: &[&str] = &["mchrn", "zip"];
/// 直接上書き保存を許可する拡張子（ASCII 大文字・小文字無視）
const ALLOWED_WRITE_EXTENSION: &str = "mchrn";

/// OS 禁止文字・制御文字・Windows 予約名を無害化して安全な `.mchrn` ファイル名を生成する
pub(crate) fn sanitize_mchrn_filename(raw_name: &str) -> String {
    let trimmed_ext =
        if raw_name.len() >= 6 && raw_name[raw_name.len() - 6..].eq_ignore_ascii_case(".mchrn") {
            &raw_name[..raw_name.len() - 6]
        } else {
            raw_name
        };

    let mut cleaned = String::with_capacity(trimmed_ext.len());
    for ch in trimmed_ext.chars() {
        if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let trimmed = cleaned.trim().trim_matches(|c: char| c == '.' || c == ' ');
    let mut base = if trimmed.is_empty() {
        "preset".to_string()
    } else {
        trimmed.to_string()
    };

    let upper = base.to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_reserved {
        base = format!("_{base}");
    }

    format!("{base}.mchrn")
}

/// 拡張子が許可リストに含まれるか（ASCII 大文字・小文字無視）を判定する
fn has_allowed_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            allowed
                .iter()
                .any(|candidate| ext.eq_ignore_ascii_case(candidate))
        })
}

/// Windows 環境でリパースポイント本体を開くフラグを付与し、オープン直後の検証でリンク先アクセスを防ぐ
fn apply_open_no_reparse_flag(opts: &mut OpenOptions) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        opts.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = opts;
    }
}

/// 親ディレクトリ・対象ファイルが非シンボリックリンク（非リパースポイント）であることを検証し、正規化パスを返す
fn normalize_safe_write_target(path: &Path, require_mchrn_ext: bool) -> AppResult<PathBuf> {
    if !path.is_absolute() {
        return Err(AppError::from(
            "保存先には絶対パスを指定してください".to_string(),
        ));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(AppError::from(
            "保存先パスに相対移動 (..) は含められません".to_string(),
        ));
    }
    let Some(file_name) = path.file_name() else {
        return Err(AppError::from("保存先ファイル名が不正です".to_string()));
    };
    if require_mchrn_ext && !has_allowed_extension(path, &[ALLOWED_WRITE_EXTENSION]) {
        return Err(AppError::from(
            "直接上書き保存は .mchrn ファイルのみ許可されています".to_string(),
        ));
    }

    let Some(parent) = path.parent() else {
        return Err(AppError::from(
            "Parent directory does not exist".to_string(),
        ));
    };
    let parent_meta = match fs::symlink_metadata(parent) {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            return Err(AppError::from(
                "Parent directory does not exist".to_string(),
            ));
        }
        Err(e) => return Err(AppError::from(e)),
    };
    if is_symlink_or_reparse_point(&parent_meta) || !parent_meta.file_type().is_dir() {
        return Err(AppError::from(
            "親ディレクトリがシンボリックリンクまたは通常ディレクトリ以外のため書き込めません"
                .to_string(),
        ));
    }

    let canonical_parent = fs::canonicalize(parent)?;
    let candidate = canonical_parent.join(file_name);

    match fs::symlink_metadata(&candidate) {
        Ok(meta) => {
            if is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file() {
                return Err(AppError::from(
                    "シンボリックリンクまたは通常ファイル以外へは書き込めません".to_string(),
                ));
            }
            Ok(fs::canonicalize(&candidate)?)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(candidate),
        Err(e) => Err(AppError::from(e)),
    }
}

/// 検証済みパスへ一時ファイル書き出し＋アトミック置換により、書き込み失敗時に既存ファイルを破壊せず安全に保存する
fn write_file_safely(path: &Path, data: &[u8]) -> AppResult<()> {
    if let Ok(meta) = fs::symlink_metadata(path)
        && (is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file())
    {
        return Err(AppError::from(
            "シンボリックリンクまたは通常ファイル以外へは書き込めません".to_string(),
        ));
    }

    let Some(parent) = path.parent() else {
        return Err(AppError::from(
            "Parent directory does not exist".to_string(),
        ));
    };
    let parent_meta = fs::symlink_metadata(parent)?;
    if is_symlink_or_reparse_point(&parent_meta) || !parent_meta.file_type().is_dir() {
        return Err(AppError::from(
            "親ディレクトリがシンボリックリンクまたは通常ディレクトリ以外のため書き込めません"
                .to_string(),
        ));
    }

    let base_name = path.file_name().unwrap_or_default().to_string_lossy();
    let seq = TEMP_WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
    let temp_path = parent.join(format!(".{base_name}.tmp.{}.{seq}", std::process::id()));

    let write_temp_result = (|| -> AppResult<()> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        apply_open_no_reparse_flag(&mut opts);
        let mut temp_file = opts.open(&temp_path)?;
        let temp_meta = temp_file.metadata()?;
        if is_symlink_or_reparse_point(&temp_meta) || !temp_meta.file_type().is_file() {
            return Err(AppError::from(
                "一時ファイルがシンボリックリンクまたは通常ファイル以外です".to_string(),
            ));
        }
        temp_file.write_all(data)?;
        temp_file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_temp_result {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    // 置換直前にもう一度宛先がシンボリックリンクにすり替わっていないことを確認する
    if let Ok(meta) = fs::symlink_metadata(path)
        && (is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file())
    {
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::from(
            "シンボリックリンクまたは通常ファイル以外へは書き込めません".to_string(),
        ));
    }

    if let Err(err) = fs::rename(&temp_path, path) {
        let _ = fs::remove_file(&temp_path);
        return Err(AppError::from(err));
    }

    Ok(())
}

/// 指定サイズ上限付きで許可拡張子・非シンボリックリンクの通常ファイルを安全に読み込む
fn read_raw_file_with_limit(path: PathBuf, max_bytes: u64) -> Result<RawFileResult, String> {
    let full_path = path.to_string_lossy().to_string();
    if !has_allowed_extension(&path, ALLOWED_READ_EXTENSIONS) {
        return Err(format!(
            "{full_path}: 許可されていないファイル形式です（.mchrn / .zip のみ）"
        ));
    }

    let meta = fs::symlink_metadata(&path).map_err(|e| format!("{full_path}: {e}"))?;
    if is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file() {
        return Err(format!(
            "{full_path}: シンボリックリンクまたは通常ファイル以外は読み込めません"
        ));
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "{full_path}: ファイルサイズが上限 ({max_bytes} バイト) を超えています"
        ));
    }

    let mut opts = OpenOptions::new();
    opts.read(true);
    apply_open_no_reparse_flag(&mut opts);
    let file = opts.open(&path).map_err(|e| format!("{full_path}: {e}"))?;

    let opened_meta = file.metadata().map_err(|e| format!("{full_path}: {e}"))?;
    if is_symlink_or_reparse_point(&opened_meta) || !opened_meta.file_type().is_file() {
        return Err(format!(
            "{full_path}: シンボリックリンクまたは通常ファイル以外は読み込めません"
        ));
    }
    if opened_meta.len() > max_bytes {
        return Err(format!(
            "{full_path}: ファイルサイズが上限 ({max_bytes} バイト) を超えています"
        ));
    }

    let initial_cap = opened_meta
        .len()
        .min(max_bytes)
        .min(MAX_INITIAL_READ_CAP_BYTES) as usize;
    let mut data = Vec::with_capacity(initial_cap);
    let read_limit = max_bytes.saturating_add(1);
    file.take(read_limit)
        .read_to_end(&mut data)
        .map_err(|e| format!("{full_path}: {e}"))?;

    if data.len() as u64 > max_bytes {
        return Err(format!(
            "{full_path}: ファイルサイズが上限 ({max_bytes} バイト) を超えています"
        ));
    }

    let file_name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    Ok(RawFileResult {
        path: full_path,
        file_name,
        data,
    })
}

/// 1つのファイルパスから許可拡張子・非シンボリックリンクの通常ファイルかつ上限サイズ以下であることを検証して読み込む
pub(crate) fn read_raw_file(path: PathBuf) -> Result<RawFileResult, String> {
    read_raw_file_with_limit(path, MAX_RAW_FILE_BYTES)
}

/// 保存ダイアログを開き、選ばれた場所へ `.mchrn` バイナリを書き出して許可リストへ登録する（呼び出しスレッドをブロックする）
///
/// 前回のディレクトリ（存在する場合）または OS 標準のドキュメントフォルダを初期表示する。
pub(crate) fn save_with_dialog(
    default_name: &str,
    default_dir: Option<String>,
    document_dir: Option<PathBuf>,
    data: Vec<u8>,
    state: &AppState,
) -> AppResult<String> {
    let safe_name = sanitize_mchrn_filename(default_name);
    let mut dialog = rfd::FileDialog::new()
        .set_file_name(&safe_name)
        .add_filter("Machirun Preset", &["mchrn"]);

    let mut dir_set = false;
    if let Some(dir) = default_dir.filter(|d| !d.is_empty()) {
        let dir_path = PathBuf::from(dir);
        if dir_path.exists() {
            dialog = dialog.set_directory(dir_path);
            dir_set = true;
        }
    }
    if !dir_set && let Some(dir) = document_dir {
        dialog = dialog.set_directory(dir);
    }

    let picked_path = {
        let _suppress_keys = NativeDialogKeySuppressGuard::enter();
        dialog.save_file()
    };

    match picked_path {
        Some(path) => {
            let normalized = normalize_safe_write_target(&path, false)?;
            write_file_safely(&normalized, &data)?;
            if has_allowed_extension(&path, &[ALLOWED_WRITE_EXTENSION])
                && let Ok(authorized_key) = normalize_safe_write_target(&path, true)
            {
                state.authorize_write_path(authorized_key);
            }
            Ok(path.to_string_lossy().to_string())
        }
        None => Err(AppError::Cancelled),
    }
}

/// ファイル選択ダイアログで `.mchrn` / `.zip` ファイルを複数選択して読み込み、`.mchrn` のみ書き込み許可リストへ登録する（呼び出しスレッドをブロックする）
pub(crate) fn pick_and_read_files(
    default_dir: Option<String>,
    document_dir: Option<PathBuf>,
    state: &AppState,
) -> Vec<RawFileResult> {
    let mut dialog = rfd::FileDialog::new().add_filter("Machirun Preset", &["mchrn", "zip"]);

    if let Some(dir) = default_dir.filter(|d| !d.is_empty()) {
        let dir_path = PathBuf::from(dir);
        if dir_path.exists() {
            dialog = dialog.set_directory(dir_path);
        }
    } else if let Some(dir) = document_dir {
        dialog = dialog.set_directory(dir);
    }

    let picked_files = {
        let _suppress_keys = NativeDialogKeySuppressGuard::enter();
        dialog.pick_files().unwrap_or_default()
    };

    picked_files
        .into_iter()
        .filter_map(|path| {
            let loaded = read_raw_file(path.clone()).ok()?;
            if has_allowed_extension(&path, &[ALLOWED_WRITE_EXTENSION])
                && let Ok(authorized_key) = normalize_safe_write_target(&path, true)
            {
                state.authorize_write_path(authorized_key);
            }
            Some(loaded)
        })
        .collect()
}

/// 指定されたファイルパス群を読み込み、読めなかった（移動・削除・不正形式・上限超過の）パスも返す
///
/// 実在・サイズ・非シンボリックリンク検証を通過した `.mchrn` 通常ファイルのみを書き込み・ゴミ箱移動の許可リストへ登録する。
pub(crate) fn read_files_by_paths(paths: Vec<String>, state: &AppState) -> StartupLoadResult {
    let mut loaded = Vec::new();
    let mut missing = Vec::new();

    for p in paths {
        let path_buf = PathBuf::from(&p);
        match read_raw_file(path_buf.clone()) {
            Ok(res) => {
                if has_allowed_extension(&path_buf, &[ALLOWED_WRITE_EXTENSION])
                    && let Ok(authorized_key) = normalize_safe_write_target(&path_buf, true)
                {
                    state.authorize_write_path(authorized_key);
                }
                loaded.push(res);
            }
            Err(_) => missing.push(p),
        }
    }

    StartupLoadResult { loaded, missing }
}

/// 許可リスト登録済みかつ検証済みの `.mchrn` ファイルパスへバイナリを直接上書き保存する
/// （未許可パス・不正拡張子・シンボリックリンク・親ディレクトリ不存在の場合はエラーを返す）
pub(crate) fn write_direct(path: String, data: Vec<u8>, state: &AppState) -> AppResult<String> {
    let path_buf = PathBuf::from(&path);
    let normalized = normalize_safe_write_target(&path_buf, true)?;
    if !state.is_write_path_authorized(&normalized) {
        return Err(AppError::from(
            "このファイルパスへの直接上書き保存は許可されていません".to_string(),
        ));
    }
    write_file_safely(&normalized, &data)?;
    Ok(path)
}

/// 許可リスト登録済みかつ実在・非シンボリックリンクの `.mchrn` ファイルを OS のゴミ箱へ移動する
pub(crate) fn trash_file(path: String, state: &AppState) -> AppResult<()> {
    trash_file_with(path, state, |target| {
        trash::delete(target)
            .map_err(|e| AppError::from(format!("ゴミ箱への移動に失敗しました: {e}")))
    })
}

fn trash_file_with<F>(path: String, state: &AppState, delete_fn: F) -> AppResult<()>
where
    F: FnOnce(&Path) -> AppResult<()>,
{
    let path_buf = PathBuf::from(&path);
    let normalized = normalize_safe_write_target(&path_buf, true)?;
    let meta = fs::symlink_metadata(&normalized)
        .map_err(|_| AppError::from("削除対象のファイルが見つかりません".to_string()))?;
    if is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file() {
        return Err(AppError::from(
            "シンボリックリンクまたは通常ファイル以外は削除できません".to_string(),
        ));
    }
    if !state.is_write_path_authorized(&normalized) {
        return Err(AppError::from(
            "このファイルパスをゴミ箱へ移動する権限がありません".to_string(),
        ));
    }
    delete_fn(&normalized)?;
    state.revoke_write_path(&normalized);
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    fn make_temp_dir(label: &str) -> PathBuf {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "machirun_mchrn_test_{}_{}_{}",
            label,
            std::process::id(),
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn create_file_symlink(original: &Path, link: &Path) -> std::io::Result<()> {
        #[cfg(windows)]
        {
            std::os::windows::fs::symlink_file(original, link)
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(original, link)
        }
    }

    fn create_dir_symlink(original: &Path, link: &Path) -> std::io::Result<()> {
        #[cfg(windows)]
        {
            std::os::windows::fs::symlink_dir(original, link)
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(original, link)
        }
    }

    #[test]
    fn sanitize_mchrn_filename_removes_forbidden_chars_and_reserved_names() {
        assert_eq!(sanitize_mchrn_filename("町林循環線"), "町林循環線.mchrn");
        assert_eq!(
            sanitize_mchrn_filename("a/b\\c:d*e?f\"g<h>i|j\x00"),
            "a_b_c_d_e_f_g_h_i_j_.mchrn"
        );
        assert_eq!(sanitize_mchrn_filename("CON"), "_CON.mchrn");
        assert_eq!(sanitize_mchrn_filename("...   "), "preset.mchrn");
        assert_eq!(sanitize_mchrn_filename("demo.mchrn"), "demo.mchrn");
    }

    #[test]
    fn read_raw_file_rejects_directories_and_invalid_extensions() {
        let dir = make_temp_dir("read_invalid");
        let dir_err = read_raw_file(dir.clone())
            .err()
            .expect("directory should be rejected");
        assert!(dir_err.contains("許可されていないファイル形式"));

        let txt_path = dir.join("note.txt");
        fs::write(&txt_path, b"hello").expect("write txt");
        let txt_err = read_raw_file(txt_path)
            .err()
            .expect("txt extension should be rejected");
        assert!(txt_err.contains("許可されていないファイル形式"));

        let mchrn_path = dir.join("route.MCHRN");
        fs::write(&mchrn_path, b"ok-mchrn").expect("write mchrn");
        let loaded = read_raw_file(mchrn_path).expect("uppercase mchrn should succeed");
        assert_eq!(loaded.data, b"ok-mchrn");

        let zip_path = dir.join("route.ZIP");
        fs::write(&zip_path, b"ok-zip").expect("write zip");
        let loaded_zip = read_raw_file(zip_path).expect("uppercase zip should succeed");
        assert_eq!(loaded_zip.data, b"ok-zip");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_raw_file_with_limit_rejects_oversized_file() {
        let dir = make_temp_dir("read_limit");
        let exact_path = dir.join("exact.mchrn");
        fs::write(&exact_path, vec![0x42u8; 16]).expect("write exact");
        let ok = read_raw_file_with_limit(exact_path, 16).expect("exact limit should succeed");
        assert_eq!(ok.data.len(), 16);

        let over_path = dir.join("over.mchrn");
        fs::write(&over_path, vec![0x42u8; 17]).expect("write over");
        let err = read_raw_file_with_limit(over_path, 16)
            .err()
            .expect("oversized file should be rejected");
        assert!(err.contains("上限"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_files_by_paths_filters_invalid_and_missing_files_and_authorizes_mchrn_only() {
        let dir = make_temp_dir("read_batch");
        let state = AppState::default();
        let valid = dir.join("valid.mchrn");
        let valid_zip = dir.join("archive.zip");
        let invalid_ext = dir.join("bad.txt");
        let missing = dir.join("none.mchrn");
        fs::write(&valid, b"abc").expect("write valid");
        fs::write(&valid_zip, b"abc").expect("write zip");
        fs::write(&invalid_ext, b"abc").expect("write bad");

        let res = read_files_by_paths(
            vec![
                valid.to_string_lossy().to_string(),
                valid_zip.to_string_lossy().to_string(),
                invalid_ext.to_string_lossy().to_string(),
                missing.to_string_lossy().to_string(),
            ],
            &state,
        );
        assert_eq!(res.loaded.len(), 2);
        assert_eq!(res.missing.len(), 2);

        let valid_key = normalize_safe_write_target(&valid, true).expect("normalize valid mchrn");
        assert!(state.is_write_path_authorized(&valid_key));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trash_file_with_enforces_allowlist_and_revokes_permission_after_delete() {
        let dir = make_temp_dir("trash_allowlist");
        let state = AppState::default();
        let target = dir.join("route.mchrn");
        fs::write(&target, b"preset-bytes").expect("write target");

        // 未許可パスは拒否される
        let unauth_err = trash_file_with(target.to_string_lossy().to_string(), &state, |_| Ok(()))
            .expect_err("unauthorized trash should fail");
        assert!(unauth_err.to_string().contains("権限がありません"));

        // 許可後はゴミ箱移動ハンドラが呼ばれ、直後に許可リストから除外される
        let key = normalize_safe_write_target(&target, true).expect("normalize target");
        state.authorize_write_path(key.clone());
        trash_file_with(target.to_string_lossy().to_string(), &state, |p| {
            fs::remove_file(p).map_err(|e| AppError::from(e.to_string()))
        })
        .expect("authorized trash should succeed");
        assert!(!target.exists());
        assert!(!state.is_write_path_authorized(&key));

        // 存在しないファイルの削除要求は拒否される
        state.authorize_write_path(key);
        let missing_err = trash_file_with(target.to_string_lossy().to_string(), &state, |_| Ok(()))
            .expect_err("missing target should fail");
        assert!(missing_err.to_string().contains("見つかりません"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_direct_enforces_extension_parent_and_allowlist() {
        let dir = make_temp_dir("write_allowlist");
        let state = AppState::default();

        // 親ディレクトリ欠落
        let missing = dir.join("missing").join("preset.mchrn");
        let missing_err = write_direct(missing.to_string_lossy().to_string(), vec![1, 2], &state)
            .expect_err("missing parent should be rejected");
        assert_eq!(missing_err.to_string(), "Parent directory does not exist");

        // 不正拡張子
        let bad_ext = dir.join("preset.txt");
        let ext_err = write_direct(bad_ext.to_string_lossy().to_string(), vec![1, 2], &state)
            .expect_err("non-mchrn extension should be rejected");
        assert!(ext_err.to_string().contains(".mchrn"));

        // 相対移動 (..) を含むパス
        let traversal = dir.join("sub").join("..").join("preset.mchrn");
        let traversal_err =
            write_direct(traversal.to_string_lossy().to_string(), vec![1, 2], &state)
                .expect_err("parent traversal should be rejected");
        assert!(traversal_err.to_string().contains(".."));

        // 未許可の正当な .mchrn パス
        let target = dir.join("preset.MCHRN");
        let unauth_err = write_direct(target.to_string_lossy().to_string(), vec![1, 2], &state)
            .expect_err("unauthorized path should be rejected");
        assert!(unauth_err.to_string().contains("許可されていません"));

        // 許可リストへ登録した新規ファイルは保存成功し、続く上書きも成功する
        let key = normalize_safe_write_target(&target, true).expect("normalize new target");
        state.authorize_write_path(key);
        write_direct(target.to_string_lossy().to_string(), vec![1, 2, 3], &state)
            .expect("authorized new write should succeed");
        assert_eq!(fs::read(&target).expect("read written"), vec![1, 2, 3]);

        // 既存ファイル上書き時も同じキーで成功する
        let canonical_key =
            normalize_safe_write_target(&target, true).expect("normalize existing target");
        state.authorize_write_path(canonical_key);
        write_direct(target.to_string_lossy().to_string(), vec![4, 5], &state)
            .expect("authorized overwrite should succeed");
        assert_eq!(fs::read(&target).expect("read overwritten"), vec![4, 5]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_symlink_targets_and_symlink_parents() {
        let dir = make_temp_dir("symlink");
        let real_dir = dir.join("real");
        fs::create_dir_all(&real_dir).expect("create real dir");
        let real_file = real_dir.join("real.mchrn");
        fs::write(&real_file, b"secret").expect("write real file");

        let link_file = real_dir.join("link.mchrn");
        match create_file_symlink(&real_file, &link_file) {
            Ok(()) => {
                let state = AppState::default();
                let read_err = read_raw_file(link_file.clone())
                    .err()
                    .expect("symlink read should be rejected");
                assert!(read_err.contains("シンボリックリンク"));

                let write_err =
                    write_direct(link_file.to_string_lossy().to_string(), vec![9], &state)
                        .expect_err("symlink write should be rejected");
                assert!(write_err.to_string().contains("シンボリックリンク"));
            }
            Err(err) => {
                eprintln!("ファイル symlink 作成権限がないため当該ケースをスキップしました: {err}");
            }
        }

        let link_dir = dir.join("link_dir");
        match create_dir_symlink(&real_dir, &link_dir) {
            Ok(()) => {
                let state = AppState::default();
                let via_link_parent = link_dir.join("real.mchrn");
                let err = write_direct(
                    via_link_parent.to_string_lossy().to_string(),
                    vec![9],
                    &state,
                )
                .expect_err("symlink parent write should be rejected");
                assert!(
                    err.to_string()
                        .contains("親ディレクトリがシンボリックリンク")
                );
            }
            Err(err) => {
                eprintln!(
                    "ディレクトリ symlink 作成権限がないため当該ケースをスキップしました: {err}"
                );
            }
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
