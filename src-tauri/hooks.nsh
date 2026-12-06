!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

; ============================================================================
; v1.3.1 移行専用フック（v1.3.0 以前の旧 Machirun からの設定移行・旧ファイル掃除）
; ※ 旧版からのアップデートは必ず一度 v1.3.1 を経由するため、v1.3.2 以降は削除可能
; ※ NSIS_HOOK_PREINSTALL 内で旧 uninstall.exe を実行すると、空白を含むパスに対する
;    _?= 解釈不整合等により非同期アンインストールが新バージョン展開後に走り、
;    アプリ本体ディレクトリを丸ごと削除してしまう恐れがあるため実行しない。
;    現行 Machirun Driver の上書き・ショートカット・レジストリ更新は Tauri 本体
;    NSIS インストーラに委ね、ここでは同期的な設定移行と旧残骸の掃除のみ行う。
; ============================================================================
!macro NSIS_HOOK_PREINSTALL
  ; 1. 過去の名称変遷で残ったレガシーディレクトリを掃除
  RMDir /r "$LOCALAPPDATA\machirun"
  RMDir /r "$LOCALAPPDATA\Machirun 車載器"

  ; 2. 旧バイナリ (machirun.exe) が存在する場合のみ v1.3.0 以前からの移行を実行
  ;    （v1.3.1 以降の上書きアップデートでは machirun-driver.exe のみのためスキップ）
  IfFileExists "$LOCALAPPDATA\Machirun Driver\machirun.exe" 0 __machirun_skip_legacy_migration

    ; 旧バイナリ (machirun.exe) が終了しきっていない場合のロック競合を防ぐ
    ExecWait 'cmd /C taskkill /F /IM machirun.exe >nul 2>&1'
    Sleep 500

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

    ; 2-c. 旧バイナリ・旧名称ショートカット・旧アンインストールレジストリキーを同期的に削除
    Delete "$LOCALAPPDATA\Machirun Driver\machirun.exe"
    Delete "$DESKTOP\Machirun.lnk"
    Delete "$DESKTOP\Machirun 車載器.lnk"
    RMDir /r "$SMPROGRAMS\Machirun"
    RMDir /r "$SMPROGRAMS\Machirun 車載器"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Machirun"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Machirun 車載器"

  __machirun_skip_legacy_migration:
!macroend
