; Extra steps for the installer's update path (referenced by `nsis.include` in electron-builder.yml).
;
; The silent installer replaces every file under the install folder. A helper of the old copy that
; is still running (the engine, a terminal tab's shell, the Pal computer helper, or a scanner that
; has a file open) makes the removal of the old files fail with exit code -1 and the old version
; stays installed.

; Ends every program that runs from the folder the previous copy was installed to. The installer
; itself runs from the temp folder, so it is never matched.
!macro namzuEndLeftovers
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 != ""
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith('$0\', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { taskkill.exe /F /T /PID $$_.ProcessId | Out-Null }"`
    Pop $1
    Sleep 500
  ${EndIf}
!macroend

; Before anything is replaced: nothing of the old copy may still be running.
!macro customInit
  !insertmacro namzuEndLeftovers
!macroend

; After the old copy's uninstaller ran: a non-zero exit code is said plainly and the installer
; stops, instead of an error number. Running it again closes whatever was left.
!macro namzuUninstallCheck
  IfErrors 0 +3
  DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  Return

  ${If} $R0 != 0
    !insertmacro namzuEndLeftovers
    MessageBox MB_OK|MB_ICONEXCLAMATION "Namzu could not replace its old files. Close other Namzu windows and run the installer again. Your conversations and settings were not changed."
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheck
  !insertmacro namzuUninstallCheck
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro namzuUninstallCheck
!macroend
