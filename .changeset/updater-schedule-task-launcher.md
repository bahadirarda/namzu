---
'@namzu/cli': patch
---

On Windows, the scheduled-task service now registers the Desktop launcher (`Namzu.exe --schedule-daemon --home <folder>`) instead of a path inside one version's folder, so the task keeps starting after Desktop updates and removes the old version. A task registered earlier with a version folder's path is registered again in the new form when Namzu starts. Nothing to do on your side.
