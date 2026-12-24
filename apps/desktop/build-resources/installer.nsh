; What usee's installer does beyond electron-builder's own steps
; (scripts/package-desktop.mjs, docs/release.md "Packaging").

; electron-builder's installer keeps a copy of itself under LOCALAPPDATA, more
; than 100 MB that only electron-updater reads and no uninstaller removes. usee
; has no updater, so the copy goes, and with it one an earlier version left.
!macro customInstall
  ; The copy is the installing user's, also when usee is installed for everyone.
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ${StdUtils.GetParentPath} $R5 "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$R5"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend
