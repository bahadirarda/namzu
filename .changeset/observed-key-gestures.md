---
"@namzu/sdk": minor
"@namzu/computer-use": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Visual computer operators can use supported shortcuts as a single reviewed keystroke. Hosts can advertise `windowKeyChords`. The tool lists supported combinations under `commandProfile.commandChords`. Interrupted shortcuts leave no modifier held.

The voice bar separates resumed speech from an earlier command, ignores late fragments from expired commands, and checks screen locations again after a change. On macOS, appending dictated text checks that the existing draft stayed intact.
