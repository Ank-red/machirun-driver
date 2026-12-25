//! ソフトウェア自動更新（`tauri-plugin-updater`）モジュール。
//!
//! 公式 GitHub Releases 配下の `latest.json` エンドポイントのみをパーセントデコード込みで厳格検証し、
//! 新共通鍵・旧専用鍵のデュアルキー署名検証、`expected_version` 照合、二重実行防止ロック、
//! および `download()` 完了後のバックグラウンド出力停止順序による安全な更新適用を提供する。

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{AppHandle, Emitter, Url};
use tauri_plugin_updater::UpdaterExt;

/// アップデートダウンロード進捗をフロントエンドへ通知するイベント名
pub const EVENT_UPDATE_PROGRESS: &str = "machirun://update-progress";

/// 更新取得先として許可するホスト名
const ALLOWED_GITHUB_HOST: &str = "github.com";

/// 更新取得先として許可するパス接頭辞（小文字比較）
const ALLOWED_RELEASES_PATH_PREFIX: &str = "/ank-red/machirun-driver/releases/";

/// 全体サイズ不明時に進捗イベントを送出する最小バイト間隔（256 KiB）
const UNKNOWN_TOTAL_PROGRESS_INTERVAL_BYTES: u64 = 256 * 1024;

/// 新共通署名鍵（`ankred-tauri-updater.key.pub` / Key ID `FA5C594C87CC6045`）
const PRIMARY_COMMON_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEZBNUM1OTRDODdDQzYwNDUKUldSRllNeUhURmxjK3RFbHlRN1N6aitPZE5nR3YrQkpNZkptNjh4QnpDYmRjS291TTJvNzJkbnQK";

/// 旧専用署名鍵（`machirun-driver.key.pub` / Key ID `5A5B97A3BFD0324C`）
const LEGACY_DRIVER_PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDVBNUI5N0EzQkZEMDMyNEMKUldSTU10Qy9vNWRiV3YzKzVyUjh2aTEwZFhSYmVKVWdycTFhWTlrUW11SkhDWHVVZG9zcHdjNk0K";

/// 更新検証で信頼する公開鍵一覧（新共通鍵・旧専用鍵）
const TRUSTED_UPDATER_PUBKEYS: [&str; 2] = [PRIMARY_COMMON_PUBKEY, LEGACY_DRIVER_PUBKEY];

static INSTALL_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct InstallLockGuard;

impl InstallLockGuard {
    fn acquire() -> Result<Self, String> {
        if INSTALL_IN_PROGRESS
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("現在アップデートのダウンロード・適用を実行中です".to_string());
        }
        Ok(Self)
    }
}

impl Drop for InstallLockGuard {
    fn drop(&mut self) {
        INSTALL_IN_PROGRESS.store(false, Ordering::SeqCst);
    }
}

/// 自動更新チェックの結果情報
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckInfo {
    /// 更新が利用可能かどうか
    pub available: bool,
    /// 現在のアプリバージョン
    pub current_version: String,
    /// 検出された新バージョン文字列
    pub version: Option<String>,
    /// リリースノート本文
    pub body: Option<String>,
    /// リリース公開日時
    pub date: Option<String>,
}

/// 自動更新ダウンロード進捗イベントのペイロード
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    /// ダウンロード済みバイト数
    pub downloaded_bytes: u64,
    /// 全体バイト数（不明時は `None`）
    pub total_bytes: Option<u64>,
    /// 進捗率（0〜100）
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

/// バージョン比較用に前後の空白および先頭 `v` / `V` を除去する
pub fn normalize_version_str(raw: &str) -> &str {
    let trimmed = raw.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
}

/// 承認済みバージョンと取得した更新バージョンが一致するか照合する
pub fn verify_expected_version(expected: &str, actual: &str) -> Result<(), String> {
    let norm_expected = normalize_version_str(expected);
    let norm_actual = normalize_version_str(actual);
    if norm_expected.is_empty() {
        return Err("適用対象バージョンの指定が空です".to_string());
    }
    if norm_expected != norm_actual {
        return Err(format!(
            "確認済みのバージョン (v{norm_expected}) と取得した更新バージョン (v{norm_actual}) が一致しません。再度更新を確認してください"
        ));
    }
    Ok(())
}

/// 不正な `%` エスケープを拒否しながら 1 パスのパーセントデコードを行う
fn decode_percent_strict(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("更新エンドポイント URL のエスケープが不正です".to_string());
            }
            let hi = (bytes[i + 1] as char)
                .to_digit(16)
                .ok_or_else(|| "更新エンドポイント URL のエスケープが不正です".to_string())?;
            let lo = (bytes[i + 2] as char)
                .to_digit(16)
                .ok_or_else(|| "更新エンドポイント URL のエスケープが不正です".to_string())?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out)
        .map_err(|_| "更新エンドポイント URL に不正な文字エンコーディングが含まれます".to_string())
}

fn contains_forbidden_path_tokens(raw: &str) -> bool {
    raw.contains("..") || raw.contains('\\') || raw.bytes().any(|b| b < 0x20 || b == 0x7f)
}

/// 指定エンドポイント URL をパース前に厳格検査し、公式リポジトリの `latest.json` であることを検証する
pub fn parse_allowed_update_url(endpoint: &str) -> Result<Url, String> {
    let trimmed = endpoint.trim();
    if contains_forbidden_path_tokens(trimmed) {
        return Err(
            "更新エンドポイント URL に禁止された文字または相対参照が含まれています".to_string(),
        );
    }
    let decoded = decode_percent_strict(trimmed)?;
    if contains_forbidden_path_tokens(&decoded) {
        return Err(
            "更新エンドポイント URL に禁止されたエスケープ参照が含まれています".to_string(),
        );
    }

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

    let lower_path = url.path().to_ascii_lowercase();
    if !lower_path.starts_with(ALLOWED_RELEASES_PATH_PREFIX)
        || !lower_path.ends_with("/latest.json")
    {
        return Err(
            "公式リポジトリの latest.json 以外のエンドポイントは許可されていません".to_string(),
        );
    }

    Ok(url)
}

/// Base64 エンコードされた minisign 公開鍵または署名ボックスから 8 バイトの Key ID を抽出する
pub fn extract_minisign_key_id(encoded_box: &str) -> Result<[u8; 8], String> {
    let decoded_outer = STANDARD
        .decode(encoded_box.trim())
        .map_err(|_| "minisign データの Base64 デコードに失敗しました".to_string())?;
    let text = String::from_utf8(decoded_outer)
        .map_err(|_| "minisign データが有効な UTF-8 ではありません".to_string())?;
    let key_line = text
        .lines()
        .nth(1)
        .map(str::trim)
        .ok_or_else(|| "minisign データに署名・公開鍵本体行が存在しません".to_string())?;
    let decoded_body = STANDARD
        .decode(key_line)
        .map_err(|_| "minisign 本体行の Base64 デコードに失敗しました".to_string())?;

    if decoded_body.len() < 10 {
        return Err("minisign 本体データの長さが不足しています".to_string());
    }

    let algo = &decoded_body[0..2];
    if algo != b"Ed" && algo != b"ED" {
        return Err("未対応の minisign 署名アルゴリズムです".to_string());
    }

    let mut key_id = [0u8; 8];
    key_id.copy_from_slice(&decoded_body[2..10]);
    Ok(key_id)
}

/// 更新署名の Key ID に対応する信頼済み公開鍵を返す（未知の鍵は Fail-Closed で遮断）
pub fn select_trusted_pubkey_for_signature(
    release_signature: &str,
) -> Result<&'static str, String> {
    let sig_key_id = extract_minisign_key_id(release_signature)?;

    for pubkey in TRUSTED_UPDATER_PUBKEYS {
        if let Ok(pub_key_id) = extract_minisign_key_id(pubkey)
            && pub_key_id == sig_key_id
        {
            return Ok(pubkey);
        }
    }

    Err("信頼されていない署名鍵で署名された更新パッケージのため遮断しました".to_string())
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
        .pubkey(PRIMARY_COMMON_PUBKEY)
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
    let _guard = InstallLockGuard::acquire()?;
    let url = parse_allowed_update_url(&endpoint)?;
    let initial_updater = app
        .updater_builder()
        .endpoints(vec![url.clone()])
        .map_err(|e| format!("アップデータ設定の構築に失敗しました: {e}"))?
        .pubkey(PRIMARY_COMMON_PUBKEY)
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

    let downloaded = Arc::new(AtomicU64::new(0));
    let total_seen = Arc::new(AtomicU64::new(0));
    let last_emitted_bytes = Arc::new(AtomicU64::new(0));

    let dl_progress = Arc::clone(&downloaded);
    let total_progress = Arc::clone(&total_seen);
    let emitted_progress = Arc::clone(&last_emitted_bytes);
    let progress_app = app.clone();

    let dl_finish = Arc::clone(&downloaded);
    let total_finish = Arc::clone(&total_seen);
    let finish_app = app.clone();

    let mut last_percent: Option<u8> = None;

    // ダウンロード失敗時に配信・マイク割り込み・VR・OSC 出力が停止したままにならないよう、先に全バイトを取得する
    let bytes = update
        .download(
            move |chunk_len, content_len| {
                let current = dl_progress
                    .fetch_add(chunk_len as u64, Ordering::SeqCst)
                    .saturating_add(chunk_len as u64);
                let valid_total = content_len.filter(|&t| t > 0);
                if let Some(total) = valid_total {
                    total_progress.store(total, Ordering::SeqCst);
                }

                let should_emit = if let Some(total) = valid_total {
                    let percent = (current.saturating_mul(100) / total).min(100) as u8;
                    if last_percent != Some(percent) {
                        last_percent = Some(percent);
                        Some(percent)
                    } else {
                        None
                    }
                } else {
                    let prev = emitted_progress.load(Ordering::SeqCst);
                    if prev == 0
                        || current.saturating_sub(prev) >= UNKNOWN_TOTAL_PROGRESS_INTERVAL_BYTES
                    {
                        emitted_progress.store(current, Ordering::SeqCst);
                        Some(0)
                    } else {
                        None
                    }
                };

                if let Some(percent) = should_emit {
                    let _ = progress_app.emit(
                        EVENT_UPDATE_PROGRESS,
                        UpdateProgressEvent {
                            downloaded_bytes: current,
                            total_bytes: valid_total,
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
        .map_err(|e| format!("アップデートのダウンロードに失敗しました: {e}"))?;

    // ダウンロード完了後にバックグラウンド出力を停止し、デバイス・プロセスのロックを解放する
    let _ = tauri::async_runtime::spawn_blocking(super::stop_background_outputs).await;

    update
        .install(bytes)
        .map_err(|e| format!("アップデートの適用に失敗しました: {e}"))?;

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
mod tests {
    use super::{
        InstallLockGuard, LEGACY_DRIVER_PUBKEY, PRIMARY_COMMON_PUBKEY, extract_minisign_key_id,
        parse_allowed_update_url, select_trusted_pubkey_for_signature,
        should_relaunch_after_install, verify_expected_version,
    };
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;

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
    fn rejects_path_traversal_encoded_chars_and_foreign_hosts() {
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/../../../evil/repo/releases/latest/download/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/%2e%2e/evil/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/download/v1.0.0%5cfoo/latest.json"
            )
            .is_err()
        );
        assert!(
            parse_allowed_update_url(
                "https://github.com/Ank-red/machirun-driver/releases/download/v1%ZZ/latest.json"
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
                "https://github.com/Ank-red/machirun-navigator/releases/latest/download/latest.json"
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

    #[test]
    fn verifies_expected_version_and_prevents_concurrent_install() {
        assert!(verify_expected_version("v2.0.6", "2.0.6").is_ok());
        assert!(verify_expected_version("2.0.6-pre.1", "v2.0.6-pre.1").is_ok());
        assert!(verify_expected_version("2.0.6", "3.0.0").is_err());
        assert!(verify_expected_version("", "2.0.6").is_err());

        let guard = InstallLockGuard::acquire().expect("初回のロック取得は成功すること");
        assert!(InstallLockGuard::acquire().is_err());
        drop(guard);
        assert!(InstallLockGuard::acquire().is_ok());
    }

    #[test]
    fn extracts_distinct_key_ids_for_primary_and_legacy_pubkeys() {
        let primary_id = extract_minisign_key_id(PRIMARY_COMMON_PUBKEY)
            .expect("新共通公開鍵から Key ID を抽出できること");
        let legacy_id = extract_minisign_key_id(LEGACY_DRIVER_PUBKEY)
            .expect("旧専用公開鍵から Key ID を抽出できること");

        assert_ne!(primary_id, legacy_id);
        assert_eq!(primary_id, [0x45, 0x60, 0xCC, 0x87, 0x4C, 0x59, 0x5C, 0xFA]);
        assert_eq!(legacy_id, [0x4C, 0x32, 0xD0, 0xBF, 0xA3, 0x97, 0x5B, 0x5A]);
    }

    #[test]
    fn selects_trusted_pubkey_matching_signature_key_id() {
        let primary_id = extract_minisign_key_id(PRIMARY_COMMON_PUBKEY).unwrap();
        let legacy_id = extract_minisign_key_id(LEGACY_DRIVER_PUBKEY).unwrap();

        let primary_sig = build_encoded_signature(b"ED", primary_id);
        let legacy_sig = build_encoded_signature(b"Ed", legacy_id);

        assert_eq!(
            select_trusted_pubkey_for_signature(&primary_sig).unwrap(),
            PRIMARY_COMMON_PUBKEY
        );
        assert_eq!(
            select_trusted_pubkey_for_signature(&legacy_sig).unwrap(),
            LEGACY_DRIVER_PUBKEY
        );
    }

    #[test]
    fn rejects_unknown_key_id_and_malformed_signatures() {
        let unknown_sig =
            build_encoded_signature(b"ED", [0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88]);
        assert!(select_trusted_pubkey_for_signature(&unknown_sig).is_err());

        assert!(extract_minisign_key_id("!!!not-base64!!!").is_err());

        let single_line = STANDARD.encode(b"only-one-line");
        assert!(extract_minisign_key_id(&single_line).is_err());

        let bad_algo =
            build_encoded_signature(b"XX", [0x45, 0x60, 0xCC, 0x87, 0x4C, 0x59, 0x5C, 0xFA]);
        assert!(extract_minisign_key_id(&bad_algo).is_err());

        let short_body = format!("untrusted comment: short\n{}\n", STANDARD.encode(b"Ed1234"));
        assert!(extract_minisign_key_id(&STANDARD.encode(short_body.as_bytes())).is_err());
    }
}
