; Extra steps for the installer's update path (referenced by `nsis.include` in electron-builder.yml).
;
; The silent installer replaces every file under the install folder. Two things go wrong with that,
; and this file answers both:
;
;  1. A helper of the old copy that is still running (the engine, a terminal tab's shell, the Pal
;     computer helper, or a scanner that has a file open) makes the removal of the old files fail
;     with exit code -1 and the old version stays installed. Every program that runs from the old
;     folder is ended first.
;  2. The old copy's own uninstaller deletes the install folder before the new files exist, and
;     nothing could undo that. An installer that stopped half way (killed, a full disk, a scanner
;     holding a new file) left a folder with no Namzu.exe while the shortcuts and the registry still
;     pointed at it. Now the old folder is renamed to "<folder>.old" before anything else, the new
;     files are written next to it, the new copy is checked, and only then is ".old" deleted. If
;     the new copy does not pass, the old one is put back and started again. A run that was killed
;     outright is recovered by the next run of any Namzu installer.
;
; Every step is appended to %LOCALAPPDATA%\namzu-updater\installer.log (a silent installer shows
; nothing, so this is the only record). The running app reads the end of it at its next start.

!ifndef BUILD_UNINSTALLER
!include LogicLib.nsh
!include FileFunc.nsh
!insertmacro DriveSpace

; The smallest Namzu.exe a finished copy can have (the real one is several times larger).
!define NAMZU_MIN_EXE_BYTES 52428800
; Free space needed on the install drive: the old copy stays on disk next to the new one.
!define NAMZU_MIN_FREE_MB 600
!endif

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

; One line in the installer log: `!insertmacro namzuLog "text"` (the text may hold $variables).
!macro namzuLog TEXT
  Push `${TEXT}`
  Call NamzuLog
!macroend

; Functions are declared here, at the top level of the installer, because the template has no other
; place for them. Not part of the uninstaller's own build.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Var /GLOBAL namzuMoved
    Var /GLOBAL namzuVerdict
    Var /GLOBAL namzuStashUninstall
    Var /GLOBAL namzuTry

    ; Appends the text on the stack to %LOCALAPPDATA%\namzu-updater\installer.log.
    Function NamzuLog
      Exch $0
      Push $1
      CreateDirectory "$LOCALAPPDATA\namzu-updater"
      ClearErrors
      FileOpen $1 "$LOCALAPPDATA\namzu-updater\installer.log" a
      ${IfNot} ${Errors}
        FileSeek $1 0 END
        FileWrite $1 "installer ${VERSION}: $0$\r$\n"
        FileClose $1
      ${EndIf}
      Pop $1
      Pop $0
    FunctionEnd

    ; Sets $namzuVerdict to "" when the copy under $INSTDIR is complete, else to what is missing.
    Function NamzuVerify
      Push $0
      Push $1
      StrCpy $namzuVerdict "Namzu.exe is missing"
      ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        Goto verifyDone
      ${EndIf}
      ClearErrors
      FileOpen $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" r
      ${If} ${Errors}
        StrCpy $namzuVerdict "Namzu.exe cannot be read"
        Goto verifyDone
      ${EndIf}
      FileSeek $0 0 END $1
      FileClose $0
      ${If} $1 < ${NAMZU_MIN_EXE_BYTES}
        StrCpy $namzuVerdict "Namzu.exe is too small ($1 bytes)"
        Goto verifyDone
      ${EndIf}
      ${IfNot} ${FileExists} "$INSTDIR\resources\app.asar"
        StrCpy $namzuVerdict "resources\app.asar is missing"
        Goto verifyDone
      ${EndIf}
      ${IfNot} ${FileExists} "$INSTDIR\resources\app-update.yml"
        StrCpy $namzuVerdict "resources\app-update.yml is missing"
        Goto verifyDone
      ${EndIf}
      ${IfNot} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
        StrCpy $namzuVerdict "${UNINSTALL_FILENAME} is missing"
        Goto verifyDone
      ${EndIf}
      StrCpy $namzuVerdict ""
      verifyDone:
      Pop $1
      Pop $0
    FunctionEnd

    ; Gives the uninstall entry its UninstallString back (it is taken away while the old copy is
    ; aside, so that the old uninstaller, which would delete the folder, is never started).
    Function NamzuRestoreRegistry
      ${If} $namzuStashUninstall != ""
        WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$namzuStashUninstall"
      ${Else}
        Push $0
        ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
        ${If} $0 == ""
        ${AndIf} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString '"$INSTDIR\${UNINSTALL_FILENAME}" /currentuser'
        ${EndIf}
        Pop $0
      ${EndIf}
    FunctionEnd

    ; Puts the old copy back when this run moved it aside and did not finish. Safe to call twice.
    Function NamzuRollback
      ${If} $namzuMoved != "1"
        Return
      ${EndIf}
      StrCpy $namzuMoved "0"
      !insertmacro namzuLog "the update did not finish: putting the previous copy back"
      SetOutPath $TEMP
      RMDir /r "$INSTDIR"
      ${If} ${FileExists} "$INSTDIR"
        ClearErrors
        Rename "$INSTDIR" "$INSTDIR.failed"
        ${If} ${Errors}
          !insertmacro namzuLog "could not clear the half-written copy; the previous copy stays in $INSTDIR.old and the next installer run puts it back"
          Return
        ${EndIf}
      ${EndIf}
      ClearErrors
      Rename "$INSTDIR.old" "$INSTDIR"
      ${If} ${Errors}
        !insertmacro namzuLog "could not move $INSTDIR.old back; the next installer run puts it back"
        Return
      ${EndIf}
      Call NamzuRestoreRegistry
      !insertmacro namzuLog "rolled back: the previous copy is in place again"
      ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
      ${EndIf}
    FunctionEnd

    ; The step before the old uninstaller would run: the old folder is renamed to "<folder>.old".
    ; Nothing is changed unless that worked, and the person is told plainly when it did not.
    Function NamzuMoveAside
      StrCpy $namzuMoved "0"
      ${If} $INSTDIR == ""
        Return
      ${EndIf}
      ; The folder must not be this installer's own working directory.
      SetOutPath $TEMP

      ; An earlier run that was cut short. A finished new copy only needs ".old" removed; a broken
      ; one is replaced by the whole old copy that is still in ".old".
      ${If} ${FileExists} "$INSTDIR.old\*.*"
        Call NamzuVerify
        ${If} $namzuVerdict == ""
          !insertmacro namzuLog "an earlier run left $INSTDIR.old behind; removing it"
          RMDir /r "$INSTDIR.old"
        ${ElseIf} ${FileExists} "$INSTDIR.old\${APP_EXECUTABLE_FILENAME}"
          !insertmacro namzuLog "an earlier run was cut short ($namzuVerdict); putting $INSTDIR.old back"
          RMDir /r "$INSTDIR"
          ClearErrors
          Rename "$INSTDIR.old" "$INSTDIR"
          ${IfNot} ${Errors}
            Call NamzuRestoreRegistry
          ${EndIf}
        ${EndIf}
      ${EndIf}

      ; Nothing installed: a first install, nothing to protect.
      ${IfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        Return
      ${EndIf}

      ; The old copy stays on disk next to the new one for a moment.
      StrCpy $0 "$INSTDIR" 3
      StrCpy $1 "$INSTDIR" 1 1
      ${If} $1 == ":"
        ClearErrors
        ${DriveSpace} "$0" "/D=F /S=M" $2
        ${IfNot} ${Errors}
        ${AndIf} $2 < ${NAMZU_MIN_FREE_MB}
          !insertmacro namzuLog "not enough free space on $0 ($2 MB, needs ${NAMZU_MIN_FREE_MB} MB); nothing was changed"
          MessageBox MB_OK|MB_ICONEXCLAMATION "Namzu needs about ${NAMZU_MIN_FREE_MB} MB of free space to update. Free some space and run the installer again. Your copy of Namzu was not changed." /SD IDOK
          Call NamzuStartOld
          SetErrorLevel 2
          Quit
        ${EndIf}
      ${EndIf}

      StrCpy $namzuTry 0
      moveRetry:
        IntOp $namzuTry $namzuTry + 1
        ClearErrors
        Rename "$INSTDIR" "$INSTDIR.old"
        ${IfNot} ${Errors}
          Goto moved
        ${EndIf}
        !insertmacro namzuLog "could not move $INSTDIR aside (try $namzuTry of 5)"
        ${If} $namzuTry < 5
          Sleep 1000
          !insertmacro namzuEndLeftovers
          Goto moveRetry
        ${EndIf}
      !insertmacro namzuLog "gave up: a file in $INSTDIR is in use; nothing was changed"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Namzu could not be updated because one of its files is in use. Close other Namzu windows and run the installer again. Your copy of Namzu, your conversations and your settings were not changed." /SD IDOK
      Call NamzuStartOld
      SetErrorLevel 2
      Quit

      moved:
      StrCpy $namzuMoved "1"
      !insertmacro namzuLog "moved $INSTDIR to $INSTDIR.old"
      ; The old uninstaller would delete the folder, and there is nothing left for it to find.
      ReadRegStr $namzuStashUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
    FunctionEnd

    ; An update that stops before anything was changed leaves the person with the working app.
    Function NamzuStartOld
      ${If} ${isUpdated}
      ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
      ${EndIf}
    FunctionEnd

    ; Called when the installation stopped on an error, and when the installer window ends.
    Function .onInstFailed
      Call NamzuRollback
    FunctionEnd

    Function .onGUIEnd
      Call NamzuRollback
    FunctionEnd
  !endif
!macroend

; Before anything is replaced: nothing of the old copy may still be running, and the old copy is
; moved aside so that it can be put back.
!macro customInit
  !insertmacro namzuEndLeftovers
  Call NamzuMoveAside
!macroend

; After the files, the registry entries and the shortcuts are written: the new copy must be whole
; before the old one is deleted. A copy that is not whole is replaced by the old one.
!macro customInstall
  Call NamzuVerify
  ${If} $namzuVerdict != ""
    !insertmacro namzuLog "the new copy is not complete: $namzuVerdict"
    Call NamzuRollback
    MessageBox MB_OK|MB_ICONEXCLAMATION "Namzu could not finish updating. Your previous copy was put back. Your conversations and settings were not changed." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  !insertmacro namzuLog "the new copy is complete"
  ${If} $namzuMoved == "1"
    StrCpy $namzuMoved "0"
    RMDir /r "$INSTDIR.old"
    ${If} ${FileExists} "$INSTDIR.old"
      !insertmacro namzuLog "could not remove $INSTDIR.old; Namzu removes it when it starts"
    ${Else}
      !insertmacro namzuLog "removed $INSTDIR.old"
    ${EndIf}
  ${EndIf}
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
    Call NamzuRollback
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
