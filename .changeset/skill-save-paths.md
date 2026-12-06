---
"@namzu/cli": patch
"@namzu/desktop": patch
---

The skill save screen now shows full paths and labels the two places by meaning (All projects, This project). In a conversation with no project of its own, such as one run from the home folder or a Desktop chat folder, it offers only the user place, and `save_skill` refuses a project answer there instead of writing the same file twice.
