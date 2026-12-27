//! フロントエンドから呼び出す Tauri コマンド（薄い窓口）。
//!
//! 引数を受け取って `services/` の処理へ委譲し、結果を返すだけにとどめる。

pub(crate) mod app;
pub(crate) mod file;
pub(crate) mod lcd;
pub(crate) mod mic_inject;
pub(crate) mod stream;
pub(crate) mod telemetry;
pub(crate) mod updater;
pub(crate) mod voicevox;
pub(crate) mod vr_overlay;
