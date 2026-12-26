---
'@namzu/cli': patch
---

"Commit changes" now keeps files that may hold a secret, and Namzu's own settings for this computer, out of the list, the message request and the commit when the project folder is itself one of the folders that protects them (such as `.aws` or `.namzu` inside a repository, or a repository of that name). Before, such files were listed and their changes could reach the small model that writes the commit message.

A commit message written for a changed submodule now sees only the submodule's short line, whatever your `diff.submodule` setting says.

What is staged is now read in full whatever `diff.relative`, `diff.ignoreSubmodules` or a submodule's `ignore` setting says, so nothing is committed that was not checked. With `status.renames=false`, a renamed settings or secret file is no longer offered under its new name. Staged files outside the folder are listed as `../…` instead of with their names cut short.
