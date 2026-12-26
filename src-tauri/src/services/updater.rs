//! ソフトウェア自動更新（`tauri-plugin-updater`）モジュール。
//!
//! 検証・ロック・進捗追跡・minisign Key ID 選択は `toolkit_vr::updater` へ委譲し、
//! 本モジュールは新共通鍵・旧専用鍵のデュアルキー信頼リスト、`download()` 完了後の
//! バックグラウンド出力停止順序、および Windows 終了補助のみを担う。

use std::sync::Arc;
use tauri::{AppHandle, Emitter, Url};
use tauri_plugin_updater::UpdaterExt;
use toolkit_vr::updater::{
    DEFAULT_UNKNOWN_TOTAL_INTERVAL_BYTES, PRIMARY_COMMON_UPDATER_PUBKEY, UpdateProgressTracker,
    acquire_global_install_lock, format_install_failure_error, should_relaunch_after_install,
    validate_github_release_update_url, verify_expected_version,
};

pub use toolkit_vr::updater::{UpdateCheckInfo, UpdateInstallResult};

/// アップデートダウンロード進捗をフロントエンドへ通知するイベント名
pub const EVENT_UPDATE_PROGRESS: &str = "machirun://update-progress";

/// 更新取得先として許可する GitHub リポジトリ識別子
const ALLOWED_REPO_SLUG: &str = "Ank-red/machirun-driver";

/// 旧専用署名鍵（`machirun-driver.key.pub` / Key ID `5A5B97A3BFD0324C`）
const LEGACY_DRIVER_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDVBNUI5N0EzQkZEMDMyNEMKUldSTU10Qy9vNWRiV3YzKzVyUjh2aTEwZFhSYmVKVWdycTFhWTlrUW11SkhDWHVVZG9zcHdjNk0K";

/// 更新検証で信頼する公開鍵一覧（新共通鍵・旧専用鍵）
const TRUSTED_UPDATER_PUBKEYS: [&str; 2] = [PRIMARY_COMMON_UPDATER_PUBKEY, LEGACY_DRIVER_PUBKEY];

/// 指定エンドポイント URL を厳格検査し、公式リポジトリの `latest.json` のみ許可する
pub fn parse_allowed_update_url(endpoint: &str) -> Result<Url, String> {
    let validated = validate_github_release_update_url(endpoint, ALLOWED_REPO_SLUG)?;
    Url::parse(&validated).map_err(|e| format!("更新エンドポイント URL が不正です: {e}"))
}

/// 更新署名の Key ID に対応する信頼済み公開鍵を返す（未知の鍵は Fail-Closed で遮断）
pub fn select_trusted_pubkey_for_signature(
    release_signature: &str,
) -> Result<&'static str, String> {
    toolkit_vr::updater::select_trusted_pubkey_for_signature(
        release_signature,
        &TRUSTED_UPDATER_PUBKEYS,
    )
}

/// 指定したエンドポイントで最新アップデートの有無を確認する
pub async fn check_update_with_endpoint(
    app: AppHandle,
    endpoint: String,
) -> Result<UpdateCheckInfo, String> {
    let url = parse_allowed_update_url(&endpoint)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .pubkey(PRIMARY_COMMON_UPDATER_PUBKEY)
        .build()
        .map_err(|e| format!("アップデータの初期化に失敗しました: {e}"))?;

    let current_version = app.package_info().version.to_string();
    let update = updater
        .check()
        .await
        .map_err(|e| format!("更新確認に失敗しました: {e}"))?;

    match update {
        Some(info) => {
            select_trusted_pubkey_for_signature(&info.signature)?;
            Ok(UpdateCheckInfo {
                available: true,
                current_version,
                version: Some(info.version),
                body: info.body,
                date: info.date.map(|d| d.to_string()),
            })
        }
        None => Ok(UpdateCheckInfo {
            available: false,
            current_version,
            version: None,
            body: None,
            date: None,
        }),
    }
}

/// 指定エンドポイントの更新を照合・署名検証・ダウンロード完了後にバックグラウンド出力を停止して適用する
pub async fn install_update_with_endpoint(
    app: AppHandle,
    endpoint: String,
    expected_version: String,
) -> Result<UpdateInstallResult, String> {
    let _guard = acquire_global_install_lock()?;
    let url = parse_allowed_update_url(&endpoint)?;
    let initial_updater = app
        .updater_builder()
        .endpoints(vec![url.clone()])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .pubkey(PRIMARY_COMMON_UPDATER_PUBKEY)
        .build()
        .map_err(|e| format!("アップデータの初期化に失敗しました: {e}"))?;

    let Some(initial_update) = initial_updater
        .check()
        .await
        .map_err(|e| format!("更新情報の再取得に失敗しました: {e}"))?
    else {
        return Err("適用可能な更新が見つかりませんでした".to_string());
    };

    verify_expected_version(&expected_version, &initial_update.version)?;

    let trusted_pubkey = select_trusted_pubkey_for_signature(&initial_update.signature)?;
    let verified_updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .pubkey(trusted_pubkey)
        .build()
        .map_err(|e| format!("アップデータの初期化に失敗しました: {e}"))?;

    let Some(update) = verified_updater
        .restore_update(initial_update.raw_json)
        .map_err(|e| format!("更新検証設定の復元に失敗しました: {e}"))?
    else {
        return Err("適用可能な更新が見つかりませんでした".to_string());
    };

    let tracker = Arc::new(UpdateProgressTracker::new(
        DEFAULT_UNKNOWN_TOTAL_INTERVAL_BYTES,
    ));
    let dl_tracker = Arc::clone(&tracker);
    let progress_app = app.clone();
    let finish_tracker = Arc::clone(&tracker);
    let finish_app = app.clone();

    // ダウンロード失敗時に配信・マイク割り込み・VR・OSC 出力が停止したままにならないよう、先に全バイトを取得する
    let bytes = update
        .download(
            move |chunk_len, content_len| {
                if let Some(event) = dl_tracker.on_chunk(chunk_len, content_len) {
                    let _ = progress_app.emit(EVENT_UPDATE_PROGRESS, event);
                }
            },
            move || {
                let _ = finish_app.emit(EVENT_UPDATE_PROGRESS, finish_tracker.on_finish());
            },
        )
        .await
        .map_err(|e| format!("アップデートのダウンロードに失敗しました: {e}"))?;

    // ダウンロード完了後にバックグラウンド出力を停止し、デバイス・プロセスのロックを解放する
    let _ = tauri::async_runtime::spawn_blocking(super::stop_background_outputs).await;

    update
        .install(bytes)
        .map_err(format_install_failure_error)?;

    // Windows NSIS (passive) で install が自動終了せず戻った場合も、
    // 本体プロセスを確実に終了させて上書き・再起動を阻害しないようにする
    #[cfg(target_os = "windows")]
    {
        let exit_app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            exit_app.exit(0);
        });
    }

    Ok(UpdateInstallResult {
        should_relaunch: should_relaunch_after_install(),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::{
        LEGACY_DRIVER_PUBKEY, parse_allowed_update_url, select_trusted_pubkey_for_signature,
    };
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;
    use toolkit_vr::updater::{PRIMARY_COMMON_UPDATER_PUBKEY, extract_minisign_key_id};

    #[allow(clippy::trivially_copy_pass_by_ref)]
    fn build_encoded_signature(algo: &[u8; 2], key_id: [u8; 8]) -> String {
        let mut raw = Vec::with_capacity(74);
        raw.extend_from_slice(algo);
        raw.extend_from_slice(&key_id);
        raw.extend_from_slice(&[0x42u8; 64]);
        let body_b64 = STANDARD.encode(&raw);
        let box_text = format!(
            "untrusted comment: signature from test\n{body_b64}\ntrusted comment: test\nAAAA\n"
        );
        STANDARD.encode(box_text.as_bytes())
    }

    #[test]
    fn allows_valid_stable_and_prerelease_urls() {
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json"
            )
            .is_ok()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/download/v1.3.1-pre.1/latest.json"
            )
            .is_ok()
        );
    }

    #[test]
    fn rejects_foreign_repo_and_traversal_urls() {
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-navigator/releases/latest/download/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/%2e%2e/evil/latest.json"
            )
            .is_err()
        );
    }

    #[test]
    fn selects_trusted_pubkey_matching_signature_key_id() {
        let primary_id = extract_minisign_key_id(PRIMARY_COMMON_UPDATER_PUBKEY).unwrap();
        let legacy_id = extract_minisign_key_id(LEGACY_DRIVER_PUBKEY).unwrap();
        assert_ne!(primary_id, legacy_id);

        let primary_sig = build_encoded_signature(b"ED", primary_id);
        let legacy_sig = build_encoded_signature(b"Ed", legacy_id);

        assert_eq!(
            select_trusted_pubkey_for_signature(&primary_sig).unwrap(),
            PRIMARY_COMMON_UPDATER_PUBKEY
        );
        assert_eq!(
            select_trusted_pubkey_for_signature(&legacy_sig).unwrap(),
            LEGACY_DRIVER_PUBKEY
        );
    }

    #[test]
    fn rejects_unknown_key_id() {
        let unknown_sig =
            build_encoded_signature(b"ED", [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]);
        assert!(select_trusted_pubkey_for_signature(&unknown_sig).is_err());
    }
}
