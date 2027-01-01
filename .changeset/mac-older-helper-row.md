---
'@namzu/computer-use': minor
---

On macOS, `readMacHelperPermissions` says `olderHelper: true` when a permission is missing and a screen control helper compiled on this Mac is there beside the one named in `NAMZU_MAC_HELPER`: its row in System Settings can be on and does not count for the carried one, so it has to be removed first. A carried helper that is still running from another copy of the app is no longer taken for this one, which ended in "the running macOS helper is not the prepared app".
