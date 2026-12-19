//! デスクトップアプリ実行バイナリのエントリポイント
// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    machirun_driver_lib::run();
}
