//! ループバック限定 OSC `/usercamera/Pose` 受信（`OSCQuery` 動的ポート・共有リレー）および
//! プロセス間テレメトリ単一送信オーナー調停アダプタ（`toolkit-machirun` 接続層）。

use serde::Serialize;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use toolkit_machirun::{
    OscPosePacket, OscRelayHandle, OscRuntimeInfo, SharedPoseState, TelemetryCoordinator,
    TelemetryPeerIdentity,
};

pub use toolkit_machirun::{
    OscBindMode, OscConfig, OscRelayRole as OscRelayMode, TelemetryOwnerRole,
    TelemetryOwnershipStatus,
};

/// フロントエンドへ座標更新を通知する Tauri イベント名
pub const EVENT_OSC_POSE: &str = "machirun://osc-pose";

/// フロントエンドへリレー稼働状態の変化を通知する Tauri イベント名
pub const EVENT_OSC_POSE_STATUS: &str = "machirun://osc-pose-status";

/// Machirun 制御プロトコル・テレメトリ調停上の自アプリ識別子
pub const DEFAULT_APP_ID: &str = "machirun-driver";

/// テレメトリ調停で他アプリへ通知する自アプリ表示名
pub const DEFAULT_APP_DISPLAY_NAME: &str = "Machirun Driver";

/// 座標通知の最小送信間隔（25ms — 30Hz 入力の揺らぎによるビート落ちを防止し高密度収集と 6DoF 運動学検知を保全）
const MIN_EMIT_INTERVAL: Duration = toolkit_machirun::DEFAULT_UI_EMIT_INTERVAL;

static GLOBAL_STATE: OnceLock<Arc<OscPoseState>> = OnceLock::new();
static OSC_LIFECYCLE: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn osc_lifecycle_lock() -> &'static tokio::sync::Mutex<()> {
    OSC_LIFECYCLE.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// フロントエンドへ返す OSC 受信・リレー状態
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscPoseStatus {
    /// 現在 OSC 受信タスクが稼働中か
    pub listening: bool,
    /// 実効ポート割当方式（`auto` / `manual`）
    pub bind_mode: OscBindMode,
    /// 現在の受信・リレー動作モード
    pub mode: OscRelayMode,
    /// バインド対象ホスト（ループバック限定）
    pub host: String,
    /// 設定上の固定／フォールバック受信ポート番号（1〜65535）
    pub port: u16,
    /// 実際に待ち受けているローカル UDP ポート番号（`oscquery` 時は動的ポート、停止・競合時は `None`）
    pub bound_port: Option<u16>,
    /// 共有元または自身が保持中の Leader ポート番号（`leader` / `follower` 時のみ）
    pub leader_port: Option<u16>,
    /// 互換用購読者数フィールド（共通基盤統合後は `0`）
    pub subscriber_count: usize,
    /// エラーメッセージ（正常時は `None`）
    pub error: Option<String>,
}

impl OscPoseStatus {
    /// 指定設定に対する停止状態の初期値を生成する
    pub fn stopped_from_config(config: &OscConfig) -> Self {
        Self {
            listening: false,
            bind_mode: config.mode,
            mode: OscRelayMode::Stopped,
            host: config.host.clone(),
            port: config.recv_port,
            bound_port: None,
            leader_port: None,
            subscriber_count: 0,
            error: None,
        }
    }
}

/// フロントエンドへ送出する座標ペイロード
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OscPosePayload {
    /// ワールド X 座標（メートル）
    pub x: f32,
    /// ワールド Y 座標（メートル）
    pub y: f32,
    /// ワールド Z 座標（メートル）
    pub z: f32,
    /// ピッチ角（度、X 軸回転）
    pub pitch_deg: f32,
    /// ヨー角（度、0〜360）
    pub yaw_deg: f32,
    /// ロール角（度、Z 軸回転）
    pub roll_deg: f32,
    /// 受信時刻（単調非減少 Unix ミリ秒）
    pub timestamp_ms: u64,
}

/// `toolkit-machirun` の受信ポーズパケットを Driver 用座標ペイロードへ変換する
pub fn to_pose_payload(packet: OscPosePacket) -> OscPosePayload {
    let timestamp_ms = u64::try_from(packet.received_at_ms.max(0)).unwrap_or(0);
    OscPosePayload {
        x: packet.pose.x,
        y: packet.pose.y,
        z: packet.pose.z,
        pitch_deg: packet.pose.rx,
        yaw_deg: packet.pose.ry.rem_euclid(360.0),
        roll_deg: packet.pose.rz,
        timestamp_ms,
    }
}

struct OscPoseInner {
    config: OscConfig,
    effective_mode: OscBindMode,
    bound_port: Option<u16>,
    mode: OscRelayMode,
    last_error: Option<String>,
    session_id: u64,
    running: Option<OscRelayHandle>,
}

impl OscPoseInner {
    fn new(config: OscConfig) -> Self {
        let effective_mode = config.mode;
        Self {
            config,
            effective_mode,
            bound_port: None,
            mode: OscRelayMode::Stopped,
            last_error: None,
            session_id: 0,
            running: None,
        }
    }

    fn is_listening(&self) -> bool {
        self.running.as_ref().is_some_and(|h| !h.is_finished())
    }

    fn next_session_id(&mut self) -> u64 {
        self.session_id = self.session_id.wrapping_add(1);
        self.session_id
    }

    fn take_running(&mut self) -> Option<OscRelayHandle> {
        self.mode = OscRelayMode::Stopped;
        self.bound_port = None;
        self.effective_mode = self.config.mode;
        self.last_error = None;
        self.running.take()
    }

    fn set_running(
        &mut self,
        config: OscConfig,
        handle: OscRelayHandle,
        role: OscRelayMode,
        runtime: OscRuntimeInfo,
        session_id: u64,
    ) {
        self.config = config;
        self.effective_mode = runtime.effective_mode;
        self.bound_port = Some(runtime.bound_port);
        self.mode = role;
        self.last_error = None;
        self.session_id = session_id;
        self.running = Some(handle);
    }

    fn set_conflict(&mut self, config: OscConfig, error: String) {
        self.effective_mode = config.mode;
        self.config = config;
        self.bound_port = None;
        self.mode = OscRelayMode::Conflict;
        self.last_error = Some(error);
        self.running = None;
    }

    fn status(&self) -> OscPoseStatus {
        let listening = self.is_listening();
        let mode = if listening {
            self.mode
        } else if self.mode == OscRelayMode::Conflict {
            OscRelayMode::Conflict
        } else {
            OscRelayMode::Stopped
        };
        let bound_port = if listening { self.bound_port } else { None };
        let leader_port =
            if listening && matches!(self.mode, OscRelayMode::Leader | OscRelayMode::Follower) {
                bound_port.or(Some(self.config.recv_port))
            } else {
                None
            };
        let error = if mode == OscRelayMode::Conflict {
            self.last_error.clone()
        } else {
            None
        };
        OscPoseStatus {
            listening,
            bind_mode: if listening {
                self.effective_mode
            } else {
                self.config.mode
            },
            mode,
            host: self.config.host.clone(),
            port: self.config.recv_port,
            bound_port,
            leader_port,
            subscriber_count: 0,
            error,
        }
    }
}

/// 共有 OSC・テレメトリ単一送信調停の状態コンテナ
pub struct OscPoseState {
    inner: Mutex<OscPoseInner>,
    shared: SharedPoseState,
    telemetry: Mutex<Option<TelemetryCoordinator>>,
}

impl OscPoseState {
    /// 共有 OSC 設定ファイルを初期読込した状態で生成する
    pub fn new() -> Self {
        let initial = toolkit_machirun::load_shared_osc_config(None);
        Self::with_config(initial)
    }

    /// 指定した初期設定で状態コンテナを生成する
    pub fn with_config(config: OscConfig) -> Self {
        Self {
            inner: Mutex::new(OscPoseInner::new(config)),
            shared: SharedPoseState::default(),
            telemetry: Mutex::new(None),
        }
    }

    /// リレーワーカーと共有する最新座標状態ハンドルを返す
    pub fn shared_pose_state(&self) -> SharedPoseState {
        self.shared.clone()
    }

    /// 現在 OSC 受信タスクが稼働中か返す
    pub fn is_listening(&self) -> bool {
        self.inner.lock().is_ok_and(|g| g.is_listening())
    }

    /// 現在保持している設定スナップショットを返す
    pub fn current_config(&self) -> OscConfig {
        self.inner
            .lock()
            .map_or_else(|_| OscConfig::default(), |g| g.config.clone())
    }

    /// 現在の OSC 受信・リレー状態スナップショットを取得する
    pub fn status(&self) -> OscPoseStatus {
        self.inner.lock().map_or_else(
            |_| OscPoseStatus::stopped_from_config(&OscConfig::default()),
            |g| g.status(),
        )
    }

    /// 共有 OSC 設定ファイルを再読込し、非稼働中であれば内部設定へも反映して返す
    pub fn load_shared_config(&self) -> OscConfig {
        let loaded = toolkit_machirun::load_shared_osc_config(None);
        if let Ok(mut guard) = self.inner.lock()
            && !guard.is_listening()
        {
            guard.effective_mode = loaded.mode;
            guard.config = loaded.clone();
        }
        loaded
    }

    /// OSC 設定を検証して共有ファイルへ保存し、非稼働中であれば内部設定へも反映する
    pub fn save_shared_config(&self, config: OscConfig) -> Result<OscConfig, String> {
        let validated =
            toolkit_machirun::validate_osc_config(config).map_err(|err| err.to_string())?;
        let saved = toolkit_machirun::save_shared_osc_config(&validated, None)
            .map_err(|err| err.to_string())?;
        if let Ok(mut guard) = self.inner.lock()
            && !guard.is_listening()
        {
            guard.effective_mode = saved.mode;
            guard.config = saved.clone();
        }
        Ok(saved)
    }

    /// 指定されたセッション番号が現在も最新かどうかを判定する
    pub fn is_current_session(&self, session_id: u64) -> bool {
        self.inner.lock().is_ok_and(|g| g.session_id == session_id)
    }

    /// 新しいリスナー起動用にセッション番号を採番すると同時に旧ハンドルを取り出す
    pub fn begin_new_session(&self) -> (u64, Option<OscRelayHandle>) {
        if let Ok(mut guard) = self.inner.lock() {
            let sid = guard.next_session_id();
            let prev = guard.take_running();
            (sid, prev)
        } else {
            (1, None)
        }
    }

    /// 世代番号を進めて進行中起動タスクを無効化しつつ稼働中のリレーハンドルを取り出す
    pub fn take_running(&self) -> Option<OscRelayHandle> {
        let mut guard = self.inner.lock().ok()?;
        let _ = guard.next_session_id();
        guard.take_running()
    }

    /// 起動完了したリレーハンドルと初期ロール・実効ポートを登録し、最新状態を返す
    pub fn set_running(
        &self,
        config: OscConfig,
        handle: OscRelayHandle,
        role: OscRelayMode,
        runtime: OscRuntimeInfo,
        session_id: u64,
    ) -> OscPoseStatus {
        if let Ok(mut guard) = self.inner.lock() {
            guard.set_running(config, handle, role, runtime, session_id);
            guard.status()
        } else {
            OscPoseStatus::stopped_from_config(&OscConfig::default())
        }
    }

    /// 同一セッション稼働中のみロール変化を反映し、更新後の状態を返す
    pub fn update_role_for_session(
        &self,
        session_id: u64,
        role: OscRelayMode,
    ) -> Option<OscPoseStatus> {
        let mut guard = self.inner.lock().ok()?;
        if guard.session_id != session_id || !guard.is_listening() {
            return None;
        }
        guard.mode = role;
        Some(guard.status())
    }

    /// 競合・起動エラー状態を記録し、最新状態を返す
    pub fn set_conflict(&self, config: OscConfig, error: String) -> OscPoseStatus {
        if let Ok(mut guard) = self.inner.lock() {
            guard.set_conflict(config, error);
            guard.status()
        } else {
            OscPoseStatus::stopped_from_config(&OscConfig::default())
        }
    }

    /// プロセス間のテレメトリ単一送信オーナー権を同期する（OSC 受信稼働中かつオプトイン時のみ参加）
    pub fn sync_telemetry_ownership(&self, opted_in: bool) -> TelemetryOwnershipStatus {
        let eligible = opted_in && self.is_listening();
        let Ok(mut guard) = self.telemetry.lock() else {
            return TelemetryOwnershipStatus::default();
        };
        if guard.is_none() {
            if !eligible {
                return TelemetryOwnershipStatus {
                    role: TelemetryOwnerRole::Disabled,
                    ..TelemetryOwnershipStatus::default()
                };
            }
            *guard = TelemetryCoordinator::new(
                TelemetryPeerIdentity {
                    app_id: DEFAULT_APP_ID.to_string(),
                    display_name: DEFAULT_APP_DISPLAY_NAME.to_string(),
                },
                None,
            )
            .ok();
        }
        if let Some(coordinator) = guard.as_mut() {
            coordinator.sync(eligible)
        } else if eligible {
            TelemetryOwnershipStatus {
                role: TelemetryOwnerRole::Owner,
                owner_app_id: Some(DEFAULT_APP_ID.to_string()),
                owner_display_name: Some(DEFAULT_APP_DISPLAY_NAME.to_string()),
                active_peer_count: 1,
            }
        } else {
            TelemetryOwnershipStatus::default()
        }
    }

    /// 自プロセスのテレメトリ送信オーナー登録を即時解放する
    pub fn leave_telemetry(&self) {
        if let Ok(mut guard) = self.telemetry.lock()
            && let Some(coordinator) = guard.as_mut()
        {
            coordinator.leave();
        }
    }
}

impl Default for OscPoseState {
    fn default() -> Self {
        Self::new()
    }
}

/// プロセス全体で共有する `OscPoseState` シングルトンを返す
pub fn global_osc_pose_state() -> Arc<OscPoseState> {
    Arc::clone(GLOBAL_STATE.get_or_init(|| Arc::new(OscPoseState::new())))
}

/// 現在の OSC 受信・リレー状態を取得する
pub fn get_status() -> OscPoseStatus {
    global_osc_pose_state().status()
}

/// 共有 OSC 設定ファイルを読み込む
pub fn get_shared_osc_config() -> OscConfig {
    global_osc_pose_state().load_shared_config()
}

/// 共有 OSC 設定を検証・保存する
pub fn save_shared_osc_config(config: OscConfig) -> Result<OscConfig, String> {
    global_osc_pose_state().save_shared_config(config)
}

/// プロセス間のテレメトリ単一送信オーナー権を同期する
pub fn sync_telemetry_ownership(opted_in: bool) -> TelemetryOwnershipStatus {
    global_osc_pose_state().sync_telemetry_ownership(opted_in)
}

/// ループバック限定の OSC 受信（`OSCQuery` 自動割当または共有リレー）を開始する
pub async fn start_listener(
    app: AppHandle,
    port: Option<u16>,
    bind_mode: Option<OscBindMode>,
    host: Option<String>,
) -> Result<OscPoseStatus, String> {
    let _lifecycle = osc_lifecycle_lock().lock().await;
    let state = global_osc_pose_state();
    let base = state.current_config();
    let candidate = OscConfig {
        mode: bind_mode.unwrap_or(base.mode),
        host: host
            .map(|h| h.trim().to_string())
            .filter(|h| !h.is_empty())
            .unwrap_or(base.host),
        recv_port: port.unwrap_or(base.recv_port),
    };

    let validated = match toolkit_machirun::validate_osc_config(candidate.clone()) {
        Ok(cfg) => cfg,
        Err(err) => {
            let msg = err.to_string();
            let conflict = state.set_conflict(candidate, msg.clone());
            let _ = app.emit(EVENT_OSC_POSE_STATUS, conflict);
            return Err(msg);
        }
    };

    let validated = toolkit_machirun::save_shared_osc_config(&validated, None)
        .map_err(|err| err.to_string())?;

    let (session_id, prev_handle) = state.begin_new_session();
    if let Some(prev) = prev_handle {
        prev.stop().await;
    }

    let pose_app = app.clone();
    let pose_state = Arc::clone(&state);
    let role_app = app.clone();
    let role_state = Arc::clone(&state);

    match toolkit_machirun::spawn_osc_listener_with_interval(
        &validated,
        DEFAULT_APP_ID,
        state.shared_pose_state(),
        MIN_EMIT_INTERVAL,
        move |packet| {
            if pose_state.is_current_session(session_id) {
                let _ = pose_app.emit(EVENT_OSC_POSE, to_pose_payload(packet));
            }
        },
        move |role| {
            if let Some(updated) = role_state.update_role_for_session(session_id, role) {
                let _ = role_app.emit(EVENT_OSC_POSE_STATUS, updated);
            }
        },
    )
    .await
    {
        Ok(spawned) => {
            if !state.is_current_session(session_id) {
                spawned.handle.stop().await;
                return Ok(state.status());
            }
            let status = state.set_running(
                validated,
                spawned.handle,
                spawned.initial_role,
                spawned.runtime,
                session_id,
            );
            let _ = app.emit(EVENT_OSC_POSE_STATUS, status.clone());
            Ok(status)
        }
        Err(err) => {
            let msg = err.to_string();
            if state.is_current_session(session_id) {
                state.leave_telemetry();
                let conflict = state.set_conflict(validated, msg.clone());
                let _ = app.emit(EVENT_OSC_POSE_STATUS, conflict);
            }
            Err(msg)
        }
    }
}

/// 非同期コンテキストで OSC 受信を停止し、テレメトリオーナー権を解放して `Stopped` 状態を通知する
pub async fn stop_listener_async(app: Option<&AppHandle>) -> OscPoseStatus {
    let _lifecycle = osc_lifecycle_lock().lock().await;
    let state = global_osc_pose_state();
    state.leave_telemetry();
    if let Some(handle) = state.take_running() {
        handle.stop().await;
    }
    let stopped = state.status();
    if let Some(app_handle) = app {
        let _ = app_handle.emit(EVENT_OSC_POSE_STATUS, stopped.clone());
    }
    stopped
}

/// アプリ終了・リロード・自動更新直前（同期コンテキスト）に停止シグナルを送出しテレメトリオーナー権を解放する
pub fn stop_internal() {
    if let Some(state) = GLOBAL_STATE.get() {
        state.leave_telemetry();
        if let Some(handle) = state.take_running() {
            handle.signal_stop();
        }
    }
}

#[cfg(test)]
mod tests;
