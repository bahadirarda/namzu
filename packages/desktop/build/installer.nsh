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
;  3. The slow part of an update is unpacking the new copy, and it used to start only after the
;     person pressed Restart. The app now runs the downloaded installer as "--stage" while it keeps
;     working: that unpacks the new copy into "<folder>.staging" and renames it to
;     "<folder>.update-<version>" (the rename is what marks it complete; a folder with any other
;     name is never used). Restart then only renames that folder into place, after the same
;     move-aside and the same verification as above. If the staged copy is missing or fails the
;     check, the installer unpacks the new copy itself, exactly as before. Stage mode touches
;     nothing but the two sibling folders: not the install folder, the registry, the shortcuts or
;     any running program.
;
;  4. On Windows the app hands the swap of a staged copy to namzu-updater.exe (crates/namzu-updater),
;     which renames the staged folder into place itself, shows a small progress window and rolls
;     back when the new copy does not start. This installer stays the way in and the fallback: it
;     does the swap above whenever the helper is not packed, cannot be started or was not given a
;     staged copy. The helper names the folder it sets aside "<folder>.old-<version>" (a name this
;     file never uses), and the new app removes it a minute after it starts.
;
;  5. The install folder is a versioned layout (docs/cli/desktop-launcher.md): Namzu.exe is the small
;     launcher, current.json names the running version, and the app lives in "app-<version>\" as
;     Namzu-app.exe. This installer carries that whole tree. Over a layout install it only writes the
;     new "app-<version>" beside the others and replaces the launcher and the pointer; nothing is moved
;     aside. Over the older flat layout it is the converter: the old folder is moved aside as above
;     and, once the new copy is whole, becomes "app-<old version>" (its Namzu.exe renamed to
;     Namzu-app.exe) and current.json names it as the previous version, so a rollback goes back to
;     the app the person had. It never asks anything: a one-click installer shows no wizard.
;
; Every step is appended to %LOCALAPPDATA%\namzu-updater\installer.log (a silent installer shows
; nothing, so this is the only record). The running app reads the end of it at its next start.

!ifndef BUILD_UNINSTALLER
!include LogicLib.nsh
!include FileFunc.nsh
!insertmacro DriveSpace
!insertmacro GetParameters

; The smallest Namzu-app.exe a finished copy can have (the real one is several times larger).
!define NAMZU_MIN_EXE_BYTES 52428800
; The smallest launcher (Namzu.exe) a finished layout can have; the real one is a few hundred KB.
!define NAMZU_MIN_LAUNCHER_BYTES 20000
; Free space needed on the install drive: the old copy stays on disk next to the new one.
!define NAMZU_MIN_FREE_MB 600
; Free space needed to stage: the whole unpacked copy next to the running one.
!define NAMZU_STAGE_MIN_FREE_MB 1200
!endif

; Ends every program that runs from the folder the previous copy was installed to. The installer
; itself runs from the temp folder, so it is never matched.
!macro namzuEndLeftovers
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ; A stage run never ends a program: it is the one mode that runs beside the live app.
  ${If} $namzuStageRun == "1"
    !insertmacro namzuLog "end leftovers: skipped, this is a stage run"
  ${ElseIf} $0 != ""
    !insertmacro namzuLog "end leftovers: ending every program that runs from $0"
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

;  `!insertmacro namzuParent <var> "<path>"` puts the folder that holds <path> into <var>
; (no trailing backslash). Uses $R8 and $R9.
!macro namzuParent OUT PATH
  StrLen $R8 `${PATH}`
  ; LogicLib loop: no label of our own, so every expansion (installer or uninstaller) is unique.
  ${Do}
    IntOp $R8 $R8 - 1
    ${If} $R8 <= 0
      ${ExitDo}
    ${EndIf}
    StrCpy $R9 `${PATH}` 1 $R8
    ${If} $R9 == "\"
      ${ExitDo}
    ${EndIf}
  ${Loop}
  StrCpy ${OUT} `${PATH}` $R8
!macroend

; Functions are declared here, at the top level of the installer, because the template has no other
; place for them. Not part of the uninstaller's own build.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    Var /GLOBAL namzuMoved
    Var /GLOBAL namzuVerdict
    Var /GLOBAL namzuStashUninstall
    Var /GLOBAL namzuTry
    Var /GLOBAL namzuStageDir
    ; The version the flat layout reported (DisplayVersion) before it was moved aside; "" when unknown or unsafe.
    Var /GLOBAL namzuOldVersion
    Var /GLOBAL namzuSwapped
    ; "1" once this run was started as "--stage"; nothing in the run may end a running program.
    Var /GLOBAL namzuStageRun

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

    ; Sets $namzuVerdict to "" when the layout under the folder on the stack is whole, else to what
    ; is missing: the launcher, current.json and, for this installer's own version, app-<version>\
    ; with its program, its archive, its feed file and the .ready marker.
    Function NamzuVerifyRoot
      Exch $2
      Push $0
      Push $1
      StrCpy $namzuVerdict "Namzu.exe is missing"
      ${IfNot} ${FileExists} "$2\${APP_EXECUTABLE_FILENAME}"
        Goto rootDone
      ${EndIf}
      ClearErrors
      FileOpen $0 "$2\${APP_EXECUTABLE_FILENAME}" r
      ${If} ${Errors}
        StrCpy $namzuVerdict "Namzu.exe cannot be read"
        Goto rootDone
      ${EndIf}
      FileSeek $0 0 END $1
      FileClose $0
      ${If} $1 < ${NAMZU_MIN_LAUNCHER_BYTES}
        StrCpy $namzuVerdict "Namzu.exe is too small ($1 bytes)"
        Goto rootDone
      ${EndIf}
      ${IfNot} ${FileExists} "$2\current.json"
        StrCpy $namzuVerdict "current.json is missing"
        Goto rootDone
      ${EndIf}
      StrCpy $namzuVerdict "app-${VERSION}\Namzu-app.exe is missing"
      ${IfNot} ${FileExists} "$2\app-${VERSION}\Namzu-app.exe"
        Goto rootDone
      ${EndIf}
      ClearErrors
      FileOpen $0 "$2\app-${VERSION}\Namzu-app.exe" r
      ${If} ${Errors}
        StrCpy $namzuVerdict "app-${VERSION}\Namzu-app.exe cannot be read"
        Goto rootDone
      ${EndIf}
      FileSeek $0 0 END $1
      FileClose $0
      ${If} $1 < ${NAMZU_MIN_EXE_BYTES}
        StrCpy $namzuVerdict "app-${VERSION}\Namzu-app.exe is too small ($1 bytes)"
        Goto rootDone
      ${EndIf}
      ${IfNot} ${FileExists} "$2\app-${VERSION}\resources\app.asar"
        StrCpy $namzuVerdict "app-${VERSION}\resources\app.asar is missing"
        Goto rootDone
      ${EndIf}
      ${IfNot} ${FileExists} "$2\app-${VERSION}\resources\app-update.yml"
        StrCpy $namzuVerdict "app-${VERSION}\resources\app-update.yml is missing"
        Goto rootDone
      ${EndIf}
      ${IfNot} ${FileExists} "$2\app-${VERSION}\.ready"
        StrCpy $namzuVerdict "app-${VERSION}\.ready is missing"
        Goto rootDone
      ${EndIf}
      StrCpy $namzuVerdict ""
      rootDone:
      Pop $1
      Pop $0
      Pop $2
    FunctionEnd

    ; Sets $namzuVerdict to "" when the copy under $INSTDIR is complete, else to what is missing.
    Function NamzuVerify
      Push "$INSTDIR"
      Call NamzuVerifyRoot
      ${If} $namzuVerdict == ""
        ${IfNot} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
          StrCpy $namzuVerdict "${UNINSTALL_FILENAME} is missing"
        ${EndIf}
      ${EndIf}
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

    ; Sets $namzuOldVersion from the uninstall entry, but only when it is plain digits, letters and
    ; . - + _ (it becomes a folder name); anything else leaves it empty.
    Function NamzuReadOldVersion
      Push $0
      Push $1
      Push $2
      Push $3
      ReadRegStr $0 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
      StrCpy $namzuOldVersion ""
      StrCpy $3 ""
      StrCpy $1 0
      ${If} $0 == ""
        Goto versionDone
      ${EndIf}
      versionLoop:
        StrCpy $2 $0 1 $1
        ${If} $2 == ""
          Goto versionOk
        ${EndIf}
        ${If} $2 == "\"
        ${OrIf} $2 == "/"
        ${OrIf} $2 == ":"
        ${OrIf} $2 == "*"
        ${OrIf} $2 == "?"
        ${OrIf} $2 == "$\""
        ${OrIf} $2 == "<"
        ${OrIf} $2 == ">"
        ${OrIf} $2 == "|"
        ${OrIf} $2 == " "
          Goto versionDone
        ${EndIf}
        ; Two dots in a row could name the parent folder.
        ${If} $2 == "."
        ${AndIf} $3 == "."
          Goto versionDone
        ${EndIf}
        StrCpy $3 $2
        IntOp $1 $1 + 1
        Goto versionLoop
      versionOk:
      StrCpy $namzuOldVersion $0
      versionDone:
      Pop $3
      Pop $2
      Pop $1
      Pop $0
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

      ; A layout install is already here: nothing is moved aside. The new app-<version> is written
      ; beside the others and the launcher and the pointer are replaced; the version that runs now
      ; is never touched, so there is nothing to put back.
      ${If} ${FileExists} "$INSTDIR\current.json"
        !insertmacro namzuLog "a layout install is here; installing beside its versions, nothing is moved aside"
        Return
      ${EndIf}
      Call NamzuReadOldVersion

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

    ; Sets $namzuVerdict to "" when the copy under $namzuStageDir is complete, else to what is
    ; missing. The uninstaller is not checked: the real install writes it after the swap.
    Function NamzuVerifyStaged
      Push "$namzuStageDir"
      Call NamzuVerifyRoot
    FunctionEnd

    ; Stage mode ("--stage"): unpacks the new copy beside the installed one while the app runs.
    ; Writes only "<folder>.staging" and "<folder>.update-<version>"; ends the installer with
    ; error level 0 when the staged copy is complete and 2 in every other case. Never returns.
    Function NamzuStage
      SetRegView 64
      ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == ""
        !insertmacro namzuLog "stage: Namzu is not installed here; nothing to stage"
        SetErrorLevel 2
        Quit
      ${EndIf}
      ${IfNot} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
        !insertmacro namzuLog "stage: $0 holds no Namzu.exe; nothing to stage"
        SetErrorLevel 2
        Quit
      ${EndIf}
      StrCpy $namzuStageDir "$0.update-${VERSION}"

      ; Already staged and whole: the app asks again at every start until it installs.
      ${If} ${FileExists} "$namzuStageDir\*.*"
        Call NamzuVerifyStaged
        ${If} $namzuVerdict == ""
          !insertmacro namzuLog "stage: $namzuStageDir is already complete"
          SetErrorLevel 0
          Quit
        ${EndIf}
        !insertmacro namzuLog "stage: removing $namzuStageDir ($namzuVerdict)"
        RMDir /r "$namzuStageDir"
      ${EndIf}

      ; Leftovers of an earlier run, and staged copies of other versions.
      RMDir /r "$0.staging"
      !insertmacro namzuParent $2 "$0"
      FindFirst $3 $4 "$0.update-*"
      stageSweep:
        StrCmp $4 "" stageSweepDone
        StrCpy $5 "$2\$4"
        ${If} "$5" != "$namzuStageDir"
          !insertmacro namzuLog "stage: removing the older staged copy $5"
          RMDir /r "$5"
        ${EndIf}
        FindNext $3 $4
        Goto stageSweep
      stageSweepDone:
      FindClose $3

      ; Space: the unpacked copy is written next to the running one.
      StrCpy $1 "$0" 3
      ClearErrors
      ${DriveSpace} "$1" "/D=F /S=M" $6
      ${IfNot} ${Errors}
      ${AndIf} $6 < ${NAMZU_STAGE_MIN_FREE_MB}
        !insertmacro namzuLog "stage: not enough free space on $1 ($6 MB, needs ${NAMZU_STAGE_MIN_FREE_MB} MB); Restart will install in the usual way"
        SetErrorLevel 2
        Quit
      ${EndIf}

      !ifdef ZIP_COMPRESSION
        !insertmacro namzuLog "stage: this installer is built as a zip; nothing is staged"
        SetErrorLevel 2
        Quit
      !else
        !ifdef APP_64
          InitPluginsDir
          !ifdef COMPRESS
            SetCompress off
          !endif
          File /oname=$PLUGINSDIR\namzu-stage.${COMPRESSION_METHOD} "${APP_64}"
          !ifdef COMPRESS
            SetCompress "${COMPRESS}"
          !endif
          !insertmacro namzuLog "stage: unpacking into $0.staging"
          ClearErrors
          SetOutPath "$0.staging"
          ${If} ${Errors}
            !insertmacro namzuLog "stage: could not create $0.staging"
            SetErrorLevel 2
            Quit
          ${EndIf}
          Nsis7z::Extract "$PLUGINSDIR\namzu-stage.${COMPRESSION_METHOD}"
          SetOutPath $TEMP
          ; The unpacked copy is checked under its working name; only a whole one is renamed.
          StrCpy $namzuStageDir "$0.staging"
          Call NamzuVerifyStaged
          ${If} $namzuVerdict != ""
            !insertmacro namzuLog "stage: failed: $namzuVerdict"
            RMDir /r "$0.staging"
            SetErrorLevel 2
            Quit
          ${EndIf}
          ClearErrors
          Rename "$0.staging" "$0.update-${VERSION}"
          ${If} ${Errors}
            !insertmacro namzuLog "stage: failed: could not rename $0.staging"
            RMDir /r "$0.staging"
            SetErrorLevel 2
            Quit
          ${EndIf}
          !insertmacro namzuLog "stage: staged $0.update-${VERSION}"
          SetErrorLevel 0
          Quit
        !else
          !insertmacro namzuLog "stage: this installer carries no x64 package; nothing is staged"
          SetErrorLevel 2
          Quit
        !endif
      !endif
    FunctionEnd

    ; Called from the install section in place of unpacking: renames the staged copy into the
    ; install folder, which is empty because the old copy was moved aside. Sets $namzuSwapped to
    ; "1" on success; on any doubt it changes nothing and the normal unpacking follows.
    Function NamzuSwapStaged
      StrCpy $namzuSwapped "0"
      ${If} $namzuMoved != "1"
        Return
      ${EndIf}
      StrCpy $namzuStageDir "$INSTDIR.update-${VERSION}"
      ${IfNot} ${FileExists} "$namzuStageDir\*.*"
        !insertmacro namzuLog "no staged copy of ${VERSION}; unpacking now"
        Return
      ${EndIf}
      Call NamzuVerifyStaged
      ${If} $namzuVerdict != ""
        !insertmacro namzuLog "the staged copy is not usable ($namzuVerdict); unpacking now"
        RMDir /r "$namzuStageDir"
        Return
      ${EndIf}
      ; The install folder was recreated by the section and is not empty: the template has already
      ; written uninstallerIcon.ico into it (the rename below cannot land on a folder that exists).
      ; Only loose files are removed here, never a folder, and the folder must not be the working
      ; directory.
      SetOutPath $TEMP
      Delete "$INSTDIR\*.*"
      RMDir "$INSTDIR"
      StrCpy $namzuTry 0
      swapRetry:
        IntOp $namzuTry $namzuTry + 1
        ClearErrors
        Rename "$namzuStageDir" "$INSTDIR"
        ${IfNot} ${Errors}
          Goto swapRenamed
        ${EndIf}
        !insertmacro namzuLog "could not move the staged copy into $INSTDIR (try $namzuTry of 5)"
        ${If} $namzuTry < 5
          Sleep 1000
          Goto swapRetry
        ${EndIf}
      !insertmacro namzuLog "could not move the staged copy into $INSTDIR; unpacking now"
      CreateDirectory "$INSTDIR"
      SetOutPath "$INSTDIR"
      Return
      swapRenamed:
      SetOutPath "$INSTDIR"
      StrCpy $namzuSwapped "1"
      !insertmacro namzuLog "swapped in the staged copy of ${VERSION}"
    FunctionEnd

    ; An update that stops before anything was changed leaves the person with the working app.
    Function NamzuStartOld
      ${If} ${isUpdated}
      ${AndIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        !insertmacro namzuLog "starting the previous copy again"
        Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
      ${Else}
        !insertmacro namzuLog "not starting the previous copy (not an update run, or no Namzu.exe)"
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
!macro preInit
  !ifndef BUILD_UNINSTALLER
    ; The first line of every run says which mode it is, so a log that follows an app that
    ; vanished shows whether any installer run that could end it ever started.
    ${GetParameters} $R1
    ${StdUtils.TestParameter} $R0 "stage"
    ${If} $R0 == "true"
      StrCpy $namzuStageRun "1"
      !insertmacro namzuLog "run: stage mode, command line: $R1"
      Call NamzuStage
    ${Else}
      StrCpy $namzuStageRun "0"
      !insertmacro namzuLog "run: install mode, command line: $R1"
    ${EndIf}
  !endif
!macroend

; Replaces unpacking in the install section (called by the patched template, see
; patches/app-builder-lib@26.17.0.patch): when the new copy was staged, it is renamed into place
; and the section continues after the unpacking.
!macro customInstallStagedApp
  !ifndef BUILD_UNINSTALLER
    Call NamzuSwapStaged
    ${If} $namzuSwapped == "1"
      Goto namzuStagedDone
    ${EndIf}
  !endif
!macroend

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
  ${AndIf} $namzuOldVersion != ""
  ${AndIf} $namzuOldVersion != "${VERSION}"
    ; The flat copy becomes the previous version of the layout: a rollback goes back to it.
    ClearErrors
    Rename "$INSTDIR.old" "$INSTDIR\app-$namzuOldVersion"
    ${IfNot} ${Errors}
      ClearErrors
      Rename "$INSTDIR\app-$namzuOldVersion\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\app-$namzuOldVersion\Namzu-app.exe"
      ${IfNot} ${Errors}
        FileOpen $0 "$INSTDIR\current.json.tmp" w
        ${IfNot} ${Errors}
          FileWrite $0 '{"current":"${VERSION}","previous":"$namzuOldVersion","state":"trial","launcherVersion":"${VERSION}"}$\r$\n'
          FileClose $0
          Delete "$INSTDIR\current.json"
          Rename "$INSTDIR\current.json.tmp" "$INSTDIR\current.json"
          !insertmacro namzuLog "the flat copy $namzuOldVersion is kept as app-$namzuOldVersion, the previous version"
        ${EndIf}
      ${Else}
        !insertmacro namzuLog "could not rename the old program inside app-$namzuOldVersion"
      ${EndIf}
    ${Else}
      !insertmacro namzuLog "could not move $INSTDIR.old into the layout"
    ${EndIf}
  ${EndIf}
  ${If} $namzuMoved == "1"
    StrCpy $namzuMoved "0"
    RMDir /r "$INSTDIR.old"
    ${If} ${FileExists} "$INSTDIR.old"
      !insertmacro namzuLog "could not remove $INSTDIR.old; Namzu removes it when it starts"
    ${Else}
      !insertmacro namzuLog "removed $INSTDIR.old"
    ${EndIf}
  ${EndIf}
  ; A staged copy of this version that was not renamed in (the swap fell back to unpacking) is
  ; now a second copy of what is installed: a finished install leaves none behind.
  ${If} ${FileExists} "$INSTDIR.update-${VERSION}\*.*"
    RMDir /r "$INSTDIR.update-${VERSION}"
    !insertmacro namzuLog "removed the unused staged copy $INSTDIR.update-${VERSION}"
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

; The uninstaller also removes what an update leaves beside the install folder.
!macro customUnInstall
  RMDir /r "$INSTDIR.staging"
  RMDir /r "$INSTDIR.old"
  RMDir /r "$INSTDIR.failed"
  !insertmacro namzuParent $2 "$INSTDIR"
  FindFirst $3 $4 "$INSTDIR.update-*"
  unSweepStaged:
    StrCmp $4 "" unSweepStagedDone
    RMDir /r "$2\$4"
    FindNext $3 $4
    Goto unSweepStaged
  unSweepStagedDone:
  FindClose $3
!macroend
