---
'@namzu/desktop': patch
'@namzu/cli': minor
---

The file panel can show who last changed each line: "Git blame" in the file menu, or "Enable Git blame" in the search window, adds the author beside each line and the commit of the selected line above the file. It is off until turned on. The CLI's desktop host gains a `namzu/project/blame` method that the app uses for this; with an older CLI the app says it could not load the history.
