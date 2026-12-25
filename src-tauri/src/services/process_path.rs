//! 外部実行バイナリをカレントディレクトリ除外の絶対パスへ安全に解決するヘルパー。

use std::env;
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

/// メタデータがシンボリックリンクまたは Windows リパースポイントか判定する
pub(crate) fn is_symlink_or_reparse_point(meta: &fs::Metadata) -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        meta.file_type().is_symlink() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        meta.file_type().is_symlink()
    }
}

/// 同梱 sidecar バイナリが非シンボリックリンクの通常ファイルであることを検証し、絶対パスを返す
pub(crate) fn verify_sidecar_executable(path: &Path) -> Option<PathBuf> {
    let abs_path = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::path::absolute(path).ok()?
    };
    let meta = fs::symlink_metadata(&abs_path).ok()?;
    if is_symlink_or_reparse_point(&meta) || !meta.file_type().is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    Some(abs_path)
}

/// システム `PATH` から実行ファイルを探索する
///
/// 空要素・`.` などの相対パス要素および現在のカレントディレクトリと同一のディレクトリを除外し、
/// 実在する通常ファイルの絶対パスのみを返す。
pub(crate) fn resolve_executable_in_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    let current_dir = env::current_dir().ok();
    resolve_executable_in_path_list(exe_name, &path_var, current_dir.as_deref())
}

/// 指定した `PATH` 文字列から実行ファイルを探索する（環境変数非依存のテスト可能コア実装）
pub(crate) fn resolve_executable_in_path_list(
    exe_name: &str,
    path_var: &OsStr,
    current_dir: Option<&Path>,
) -> Option<PathBuf> {
    if exe_name.is_empty()
        || exe_name == "."
        || exe_name == ".."
        || exe_name.contains('/')
        || exe_name.contains('\\')
    {
        return None;
    }

    let normalized_cwd = current_dir.and_then(|dir| fs::canonicalize(dir).ok());

    for dir in env::split_paths(path_var) {
        if !is_safe_absolute_search_dir(&dir, current_dir, normalized_cwd.as_deref()) {
            continue;
        }
        let candidate = dir.join(exe_name);
        if verify_path_executable(&candidate, current_dir, normalized_cwd.as_deref()) {
            return Some(candidate);
        }
    }

    None
}

/// 探索対象ディレクトリが安全な絶対パスであり、カレントディレクトリと一致しないことを検証する
fn is_safe_absolute_search_dir(
    dir: &Path,
    current_dir: Option<&Path>,
    normalized_cwd: Option<&Path>,
) -> bool {
    if dir.as_os_str().is_empty() || !dir.is_absolute() {
        return false;
    }
    if current_dir.is_some_and(|cwd| dir == cwd) {
        return false;
    }
    let Ok(canonical_dir) = fs::canonicalize(dir) else {
        return false;
    };
    !normalized_cwd.is_some_and(|cwd| canonical_dir == cwd)
}

/// `PATH` 候補ファイルが通常ファイル（Unix では実行可能）であり、実体の親もカレントディレクトリ外か検証する
fn verify_path_executable(
    candidate: &Path,
    current_dir: Option<&Path>,
    normalized_cwd: Option<&Path>,
) -> bool {
    if !candidate.is_absolute() {
        return false;
    }
    let Ok(canonical_file) = fs::canonicalize(candidate) else {
        return false;
    };
    if let Some(canonical_parent) = canonical_file.parent() {
        if current_dir.is_some_and(|cwd| canonical_parent == cwd) {
            return false;
        }
        if normalized_cwd.is_some_and(|cwd| canonical_parent == cwd) {
            return false;
        }
    }
    let Ok(meta) = fs::metadata(&canonical_file) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.file_type().is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.file_type().is_file()
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(1);

    fn make_temp_dir(label: &str) -> PathBuf {
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = env::temp_dir().join(format!(
            "machirun_proc_path_{}_{}_{}",
            label,
            std::process::id(),
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn write_dummy_executable(dir: &Path, name: &str) -> PathBuf {
        let file = dir.join(name);
        fs::write(&file, b"dummy").expect("write dummy executable");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(&file).expect("metadata").permissions();
            perms.set_mode(0o755);
            fs::set_permissions(&file, perms).expect("chmod");
        }
        file
    }

    #[test]
    fn resolves_absolute_path_and_excludes_empty_dot_and_cwd() {
        let cwd = make_temp_dir("cwd");
        let safe_dir = make_temp_dir("safe");
        let exe_name = if cfg!(target_os = "windows") {
            "machirun_dummy.exe"
        } else {
            "machirun_dummy"
        };

        let _cwd_dummy = write_dummy_executable(&cwd, exe_name);
        let safe_dummy = write_dummy_executable(&safe_dir, exe_name);

        // 空要素・"."・カレントディレクトリのみの場合は拒否される
        let unsafe_path =
            env::join_paths([Path::new(""), Path::new("."), cwd.as_path()]).expect("join paths");
        assert_eq!(
            resolve_executable_in_path_list(exe_name, &unsafe_path, Some(&cwd)),
            None
        );

        // 安全な絶対ディレクトリが後続にあればそちらが返る
        let mixed_path = env::join_paths([
            Path::new(""),
            Path::new("."),
            cwd.as_path(),
            safe_dir.as_path(),
        ])
        .expect("join paths");
        let resolved = resolve_executable_in_path_list(exe_name, &mixed_path, Some(&cwd))
            .expect("should resolve safe executable");
        assert!(resolved.is_absolute());
        assert_eq!(resolved, safe_dummy);

        let _ = fs::remove_dir_all(&cwd);
        let _ = fs::remove_dir_all(&safe_dir);
    }

    #[test]
    fn rejects_relative_exe_names_and_relative_search_dirs() {
        let safe_dir = make_temp_dir("rel");
        let path_var = env::join_paths([Path::new("./bin"), Path::new("relative_dir")])
            .expect("join relative paths");
        assert_eq!(
            resolve_executable_in_path_list("ffmpeg", &path_var, Some(&safe_dir)),
            None
        );

        let safe_var = env::join_paths([safe_dir.as_path()]).expect("join safe path");
        for invalid in ["", ".", "..", "./ffmpeg", "sub/ffmpeg", r"sub\ffmpeg"] {
            assert_eq!(
                resolve_executable_in_path_list(invalid, &safe_var, None),
                None
            );
        }

        let _ = fs::remove_dir_all(&safe_dir);
    }

    #[test]
    fn rejects_symlink_pointing_into_current_directory() {
        let cwd = make_temp_dir("sym_cwd");
        let safe_dir = make_temp_dir("sym_safe");
        let exe_name = if cfg!(target_os = "windows") {
            "machirun_sym.exe"
        } else {
            "machirun_sym"
        };
        let cwd_file = write_dummy_executable(&cwd, exe_name);
        let link_path = safe_dir.join(exe_name);

        let created = {
            #[cfg(windows)]
            {
                std::os::windows::fs::symlink_file(&cwd_file, &link_path)
            }
            #[cfg(unix)]
            {
                std::os::unix::fs::symlink(&cwd_file, &link_path)
            }
        };

        match created {
            Ok(()) => {
                let path_var = env::join_paths([safe_dir.as_path()]).expect("join path");
                assert_eq!(
                    resolve_executable_in_path_list(exe_name, &path_var, Some(&cwd)),
                    None
                );
            }
            Err(err) => {
                eprintln!("symlink 作成権限がないため当該ケースをスキップしました: {err}");
            }
        }

        let _ = fs::remove_dir_all(&cwd);
        let _ = fs::remove_dir_all(&safe_dir);
    }
}
