!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_RUN_NOTCHECKED

; ============================================================================
; v1.3.1 移行専用フック（v1.3.0 以前の旧 Machirun からの自動アンインストール＆設定移行）
; ※ 旧版からのアップデートは必ず一度 v1.3.1 を経由するため、v1.3.2 以降は削除可能
; ============================================================================
!macro NSIS_HOOK_PREINSTALL
  ; 1. 過去の名称変遷で残ったレガシーディレクトリを掃除
  RMDir /r "$LOCALAPPDATA\machirun"
  RMDir /r "$LOCALAPPDATA\Machirun 車載器"

  ; 2. 旧バイナリ (machirun.exe) が存在する場合のみ v1.3.0 以前からの移行を実行
  ;    （v1.3.1 以降の上書きアップデートでは machirun-driver.exe のみのためスキップ）
  IfFileExists "$LOCALAPPDATA\Machirun Driver\machirun.exe" 0 __machirun_skip_legacy_migration

    ; 2-a. LocalAppData（WebView2 / localStorage 等）を新 identifier へ無損失コピー
    IfFileExists "$LOCALAPPDATA\city.machibayashi.machirun\*.*" 0 __machirun_skip_local_copy
      IfFileExists "$LOCALAPPDATA\city.machibayashi.machirun-driver\*.*" __machirun_skip_local_copy 0
        ClearErrors
        CreateDirectory "$LOCALAPPDATA\city.machibayashi.machirun-driver"
        CopyFiles /SILENT "$LOCALAPPDATA\city.machibayashi.machirun\*.*" "$LOCALAPPDATA\city.machibayashi.machirun-driver"
        IfErrors __machirun_skip_local_copy 0
          RMDir /r "$LOCALAPPDATA\city.machibayashi.machirun"
    __machirun_skip_local_copy:

    ; 2-b. Roaming AppData が存在する場合も同様に新 identifier へコピー
    IfFileExists "$APPDATA\city.machibayashi.machirun\*.*" 0 __machirun_skip_roaming_copy
      IfFileExists "$APPDATA\city.machibayashi.machirun-driver\*.*" __machirun_skip_roaming_copy 0
        ClearErrors
        CreateDirectory "$APPDATA\city.machibayashi.machirun-driver"
        CopyFiles /SILENT "$APPDATA\city.machibayashi.machirun\*.*" "$APPDATA\city.machibayashi.machirun-driver"
        IfErrors __machirun_skip_roaming_copy 0
          RMDir /r "$APPDATA\city.machibayashi.machirun"
    __machirun_skip_roaming_copy:

    ; 2-c. 旧アンインストーラを同期待機 (_?=) でサイレント実行し、旧レジストリ・ショートカットを除去
    IfFileExists "$LOCALAPPDATA\Machirun Driver\uninstall.exe" 0 __machirun_skip_legacy_uninstall
      ExecWait '"$LOCALAPPDATA\Machirun Driver\uninstall.exe" /S _?=$LOCALAPPDATA\Machirun Driver'
      Delete "$LOCALAPPDATA\Machirun Driver\uninstall.exe"
    __machirun_skip_legacy_uninstall:

    ; 2-d. アンインストーラ実行後に残った旧バイナリを確実に削除
    Delete "$LOCALAPPDATA\Machirun Driver\machirun.exe"

  __machirun_skip_legacy_migration:
!macroend
