; Machirun Driver NSIS インストーラーの追加設定（Tauri の installerHooks から読み込まれる）
;
; Tauri v2 (tauri-cli 2.13.0) テンプレート検証結果:
; - installer.nsi で `!insertmacro MUI_PAGE_FINISH` の直前に `NSIS_HOOK_PREFINISHPAGE` が呼び出される。
; - includes/shortcuts.nsh では `$UpdateMode = 1`（自動アップデート）時にショートカット生成自体をスキップする。
; - そのため完了画面の「デスクトップにショートカットを作成」は通常インストール時のみ表示され、
;   本フックの `MUI_FINISHPAGE_SHOWREADME_NOTCHECKED` により既定オフとして正常に機能する。
; （「起動する」は既定でオンのまま）
!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!macroend
