---
"@namzu/desktop": patch
---

An update that cannot replace the old files no longer fails silently. Before it hands over to the installer the app ends helpers still running from its install folder, and if the old version is still running after the restart it offers the update again with a plain message and a retry. The installer ends leftover programs and says in words when the old files could not be removed. Your conversations and settings are never changed by the updater; the app now compares how many conversations it saw before and after.
