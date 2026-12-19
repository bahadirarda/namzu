---
"@namzu/cli": patch
"@namzu/desktop": patch
---

On macOS with Full access, a complete spoken request to open one app can start while audio continues. Namzu checks the same recent microphone input at command start and completion and verifies the app through the Dock. Unresolved launches stay local. Clicks, typing and compound requests still require a pause.
