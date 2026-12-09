---
'@namzu/desktop': patch
---

The Pal computer sets up after several updates in a row. An app started by an update inherited the first version's image folder and asked for a download the release had since removed ("The server answered 404"). Desktop now starts the update helper, the launcher and the installer without the settings it derived for itself, and ignores an inherited image folder that belongs to another version of the same install. A download that is gone says to restart Namzu to use the current one.
