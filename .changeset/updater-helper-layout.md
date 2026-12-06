---
'@namzu/desktop': patch
---

The update helper that ships with Desktop learns to prepare a new version in its own folder in the background: unpack, verify every file against a manifest, run the new app's self-check and clean up older versions, without renaming anything that is in use. Nothing changes for a person yet; the app does not call these commands until the new updater lands, and the existing swap update works as before.
