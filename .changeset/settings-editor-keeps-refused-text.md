---
"@namzu/desktop": patch
---

A settings editor no longer closes over text that was not saved. The output style and the commit and pull request text editors closed the moment Save was pressed, and the instructions editor closed where the file had changed in the meantime; each now stays open with what you typed and says why. A changed instructions file is never written over from the editor: cancel and edit again to start from the newer text.
