---
"@namzu/sdk": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

Computer Use can now open an app and select a named control in one spoken request on macOS with Subscription and Full Access. The bar checks the newly focused window before selecting a unique visible match. It drops older screen locations after a verified change and suppresses duplicate answers within one speech turn.

SDK clients can read the optional `panelAppName` on verified foreground app receipts.
