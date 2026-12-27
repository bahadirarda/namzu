---
'@namzu/cli': major
---

The `/add dir` question has a new answer, "Yes, and remember for this project". It saves the folder in the project's `.namzu/settings.local.json`, so later conversations in the project can reach it without asking. That widens what the file tools can reach beyond the conversation you asked in. `/permissions dirs` is now a list: Enter on an added folder removes it, after a question, from the running conversation and from that file.

Changed default: folders listed in `.namzu/settings.local.json` under `additionalDirectories` now add to the folders from your other config files and from a selected profile, instead of replacing them. If you listed folders there to narrow what a project file or your own file grants, remove the unwanted folder from the file that lists it, or set the local list to `[]`, which still replaces the others; a folder is not remembered into an empty list.
