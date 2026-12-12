; Machirun Driver NSIS インストーラーの追加設定（Tauri の installerHooks から読み込まれる）

; 完了画面の「デスクトップにショートカットを作成」を既定でオフにする
; （「起動する」は既定でオンのまま。自動アップデート時はショートカットを作らない）
!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!macroend
