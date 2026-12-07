//! ソフトウェア自動更新（`tauri-plugin-updater`）モジュール。
//!
//! 許可された GitHub Releases 配下の `latest.json` エンドポイントのみを厳格検証し、
//! 更新確認および構造化進捗イベント付きのダウンロード・インストールを提供する。

use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Url};
use tauri_plugin_updater::UpdaterExt;

/// アップデートダウンロード進捗をフロントエンドへ通知するイベント名
pub const EVENT_UPDATE_PROGRESS: &str = "machirun://update-progress";

/// 更新取得先として許可するホスト名
const ALLOWED_GITHUB_HOST: &str = "github.com";

/// 更新取得先として許可するパス接頭辞（小文字比較）
const ALLOWED_RELEASES_PATH_PREFIX: &str = "/ank-red/machirun-driver/releases/";

/// 自動更新チェックの結果情報
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckInfo {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
}

/// 自動更新ダウンロード進捗イベントのペイロード
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
}

/// 自動更新インストール実行後のクライアント側制御情報
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    /// インストール完了後にフロントエンド側から `relaunch()` を呼ぶ必要があるか
    /// （Windows NSIS ではインストーラ側が終了・置換・再起動を制御するため `false`）
    pub should_relaunch: bool,
}

/// 現在の OS でインストール完了後にフロントエンド側の `relaunch()` が必要かを返す
pub const fn should_relaunch_after_install() -> bool {
    !cfg!(target_os = "windows")
}

/// 指定エンドポイント URL をパースし、公式リポジトリの `latest.json` であることを厳格検証する
pub fn parse_allowed_update_url(endpoint: &str) -> Result<Url, String> {
    let trimmed = endpoint.trim();
    let url = Url::parse(trimmed).map_err(|e| format!("更新エンドポイント URL が不正です: {e}"))?;

    if url.scheme() != "https" {
        return Err("更新エンドポイントは HTTPS である必要があります".to_string());
    }

    if url.host_str() != Some(ALLOWED_GITHUB_HOST)
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("許可されていない更新ホストが指定されました".to_string());
    }

    if url.query().is_some() || url.fragment().is_some() {
        return Err(
            "更新エンドポイントに不要なクエリまたはフラグメントが含まれています".to_string(),
        );
    }

    let normalized_path = url.path();
    let lower_path = normalized_path.to_ascii_lowercase();
    if !lower_path.starts_with(ALLOWED_RELEASES_PATH_PREFIX)
        || !lower_path.ends_with("/latest.json")
        || normalized_path.contains("..")
        || normalized_path.contains('\\')
    {
        return Err(
            "公式リポジトリの latest.json 以外のエンドポイントは許可されていません".to_string(),
        );
    }

    Ok(url)
}

/// 指定したエンドポイントで最新アップデートの有無を確認する Tauri コマンド
#[tauri::command]
pub async fn check_update_with_endpoint(
    app: AppHandle,
    endpoint: String,
) -> Result<UpdateCheckInfo, String> {
    let url = parse_allowed_update_url(&endpoint)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .build()
        .map_err(|e| format!("アップデータの初期化に失敗しました: {e}"))?;

    let current_version = app.package_info().version.to_string();
    let update = updater
        .check()
        .await
        .map_err(|e| format!("更新確認に失敗しました: {e}"))?;

    match update {
        Some(info) => Ok(UpdateCheckInfo {
            available: true,
            current_version,
            version: Some(info.version),
            body: info.body,
            date: info.date.map(|d| d.to_string()),
        }),
        None => Ok(UpdateCheckInfo {
            available: false,
            current_version,
            version: None,
            body: None,
            date: None,
        }),
    }
}

/// 指定したエンドポイントのアップデートをダウンロード・インストールし進捗イベントを送出する Tauri コマンド
#[tauri::command]
pub async fn install_update_with_endpoint(
    app: AppHandle,
    endpoint: String,
) -> Result<UpdateInstallResult, String> {
    let url = parse_allowed_update_url(&endpoint)?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .build()
        .map_err(|e| format!("アップデータの初期化に失敗しました: {e}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("更新情報の再取得に失敗しました: {e}"))?
    else {
        return Err("適用可能な更新が見つかりませんでした".to_string());
    };

    let downloaded = Arc::new(AtomicU64::new(0));
    let total_seen = Arc::new(AtomicU64::new(0));

    let dl_progress = Arc::clone(&downloaded);
    let total_progress = Arc::clone(&total_seen);
    let progress_app = app.clone();

    let dl_finish = Arc::clone(&downloaded);
    let total_finish = Arc::clone(&total_seen);
    let finish_app = app.clone();

    let mut last_percent: Option<u8> = None;

    // アップデート適用前にバックグラウンド配信・マイク割り込み・VR オーバーレイを停止しリソースロックを解放する
    crate::stream::stop_stream_internal();
    crate::mic_inject::stop_internal();
    crate::vr_overlay::stop_internal();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                let current = dl_progress
                    .fetch_add(chunk_len as u64, Ordering::SeqCst)
                    .saturating_add(chunk_len as u64);
                if let Some(total) = content_len.filter(|&t| t > 0) {
                    total_progress.store(total, Ordering::SeqCst);
                }

                let percent = content_len
                    .filter(|&total| total > 0)
                    .map(|total| (current.saturating_mul(100) / total).min(100) as u8)
                    .unwrap_or(0);

                if last_percent != Some(percent) {
                    last_percent = Some(percent);
                    let _ = progress_app.emit(
                        EVENT_UPDATE_PROGRESS,
                        UpdateProgressEvent {
                            downloaded_bytes: current,
                            total_bytes: content_len,
                            percent,
                        },
                    );
                }
            },
            move || {
                let total = total_finish.load(Ordering::SeqCst);
                let final_bytes = dl_finish.load(Ordering::SeqCst).max(total);
                let _ = finish_app.emit(
                    EVENT_UPDATE_PROGRESS,
                    UpdateProgressEvent {
                        downloaded_bytes: final_bytes,
                        total_bytes: (total > 0).then_some(total),
                        percent: 100,
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("アップデートのダウンロードまたは適用に失敗しました: {e}"))?;

    // Windows NSIS (passive) で download_and_install が自動終了せず戻った場合も、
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
mod tests {
    use super::{parse_allowed_update_url, should_relaunch_after_install};

    #[test]
    fn relaunch_policy_matches_target_os() {
        assert_eq!(
            should_relaunch_after_install(),
            !cfg!(target_os = "windows")
        );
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
    fn rejects_path_traversal_and_foreign_hosts() {
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/../../../evil/repo/releases/latest/download/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "http://github.com/Ank-red/machirun-driver/releases/latest/download/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://example.com/Ank-red/machirun-driver/releases/latest/download/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/latest/download/evil.exe"
            )
            .is_err()
        );
    }
}
