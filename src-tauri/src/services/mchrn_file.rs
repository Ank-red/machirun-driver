//! `.mchrn` 路線プリセットファイルの保存・読み込み。

use crate::error::{AppError, AppResult};
use crate::models::file::{RawFileResult, StartupLoadResult};
use std::fs;
use std::path::PathBuf;

/// `read_raw_file` で許可する1ファイルあたりの最大読み込みサイズ (256 MiB)
const MAX_RAW_FILE_BYTES: u64 = 256 * 1024 * 1024;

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

/// 1つのファイルパスから非シンボリックリンクの通常ファイルかつ上限サイズ以下であることを検証して読み込む
pub(crate) fn read_raw_file(path: PathBuf) -> Result<RawFileResult, String> {
    let full_path = path.to_string_lossy().to_string();
    let meta = fs::symlink_metadata(&path).map_err(|e| format!("{}: {}", full_path, e))?;
    let file_type = meta.file_type();
    if file_type.is_symlink() || !file_type.is_file() {
        return Err(format!(
            "{}: シンボリックリンクまたは通常ファイル以外は読み込めません",
            full_path
        ));
    }
    if meta.len() > MAX_RAW_FILE_BYTES {
        return Err(format!(
            "{}: ファイルサイズが上限 ({} バイト) を超えています",
            full_path, MAX_RAW_FILE_BYTES
        ));
    }

    let file_name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let data = fs::read(&path).map_err(|e| format!("{}: {}", full_path, e))?;
    if data.len() as u64 > MAX_RAW_FILE_BYTES {
        return Err(format!(
            "{}: ファイルサイズが上限 ({} バイト) を超えています",
            full_path, MAX_RAW_FILE_BYTES
        ));
    }

    Ok(RawFileResult {
        path: full_path,
        file_name,
        data,
    })
}

/// 保存ダイアログを開き、選ばれた場所へ `.mchrn` バイナリを書き出す（呼び出しスレッドをブロックする）
///
/// 前回のディレクトリ（存在する場合）または OS 標準のドキュメントフォルダを初期表示する。
pub(crate) fn save_with_dialog(
    default_name: &str,
    default_dir: Option<String>,
    document_dir: Option<PathBuf>,
    data: Vec<u8>,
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

    match dialog.save_file() {
        Some(path) => {
            fs::write(&path, data)?;
            Ok(path.to_string_lossy().to_string())
        }
        None => Err(AppError::Cancelled),
    }
}

/// ファイル選択ダイアログで `.mchrn` ファイルを複数選択して読み込む（呼び出しスレッドをブロックする）
pub(crate) fn pick_and_read_files(
    default_dir: Option<String>,
    document_dir: Option<PathBuf>,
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

    dialog
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|path| read_raw_file(path).ok())
        .collect()
}

/// 指定されたファイルパス群を読み込み、読めなかった（移動・削除された）パスも返す
pub(crate) fn read_files_by_paths(paths: Vec<String>) -> StartupLoadResult {
    let mut loaded = Vec::new();
    let mut missing = Vec::new();

    for p in paths {
        match read_raw_file(PathBuf::from(&p)) {
            Ok(res) => loaded.push(res),
            Err(_) => missing.push(p),
        }
    }

    StartupLoadResult { loaded, missing }
}

/// 指定されたファイルパスへ `.mchrn` バイナリを直接上書き保存する
/// （元ファイルが移動・削除されて親ディレクトリが存在しない場合はエラーを返す）
pub(crate) fn write_direct(path: String, data: Vec<u8>) -> AppResult<String> {
    let path_buf = PathBuf::from(&path);
    if let Some(parent) = path_buf.parent()
        && !parent.exists()
    {
        return Err(AppError::from(
            "Parent directory does not exist".to_string(),
        ));
    }
    fs::write(&path_buf, data)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn read_raw_file_rejects_directories_and_non_existent_paths() {
        let dir = std::env::temp_dir();
        let err = read_raw_file(dir)
            .err()
            .expect("directory should be rejected");
        assert!(err.contains("通常ファイル以外"));
    }

    #[test]
    fn write_direct_rejects_missing_parent_directory() {
        let missing = std::env::temp_dir()
            .join("machirun-driver-missing-dir-for-test")
            .join("nested")
            .join("preset.mchrn");
        let err = write_direct(missing.to_string_lossy().to_string(), vec![1, 2, 3])
            .expect_err("missing parent should be rejected");
        assert_eq!(err.to_string(), "Parent directory does not exist");
    }
}
