---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

When Namzu reaches for a file outside a project's folders, the approval card now offers the folder:
**Allow once** allows that one request, and **Allow for this project…** shows the usual consent, gives the
project the folder and allows the request. Work already running reaches the folder at once, so it
stops asking. A drive, the home folder, a system folder or a hidden folder of your home folder is
never offered, and no card appears in Full access, where outside folders are refused, or in a sandbox.

SDK: a turn reads its `additionalDirectories` array as it is at each call, also when it started
empty, so a caller can add or take out a folder while the turn runs.
