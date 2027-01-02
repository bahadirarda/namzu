---
"@namzu/desktop": patch
---

On Windows, running the installer of a newer version over Namzu now keeps the version you had beside the new one, as updating from inside the app does, and Namzu goes back to it when the new version does not start. Before, the installer removed the installed version first, so an installation stopped part-way could leave no Namzu to open. The installer of the same or an older version replaces what is installed as before, and so does a newer one when the drive has no room for two versions.
