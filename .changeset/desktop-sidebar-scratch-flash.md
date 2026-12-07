---
"@namzu/desktop": patch
---

The sidebar no longer lists the temporary folders of chats without a project (names like `2026-12-06-5b7949`) under Projects for a moment after Desktop starts. They were listed because the first frame is drawn from the saved project list before any folder is looked at; such a folder is now recognised by its place under Namzu's scratch folder and shown only under Recents as "No project", in every list the window reads. Nothing is deleted or moved.
