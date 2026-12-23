---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The branch under the message box is now a menu: switch to another local branch, or create one and switch to it. Uncommitted files are counted before a switch and are never stashed or discarded; git does the switch without force, its refusal is shown in its own words, it is refused while a reply is running in that folder, here or in a terminal, and when files changed after the menu listed them. Your checkout hooks run. A folder with no branch checked out now says "Detached HEAD" there instead of showing nothing.

New engine methods: `namzu/project/branches` and `namzu/project/switch-branch`. `namzu/project/pr` may answer `detached`.
