---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

The model can choose a file in an Open or Save window by its path, in one step: `computer_use` offers `pick_file {path, window_id}` where the host can (`uiPickFile`, capability `filePanel`; macOS today). It works in a batch, waiting briefly for the window a step before it opens. Through `uiPickFile` the macOS picker takes only a panel it knows by its identifiers, keeps to it, opens a folder's own contents and never a same-named file beside the folder, and presses nothing when a field does not read back the path or the window cannot be read. The result (`UiPickFileResult`) says when there was no panel (`noPanel`), and is otherwise reported as sent, not verified.
