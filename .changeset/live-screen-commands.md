---
"@namzu/desktop": patch
"@namzu/cli": patch
"@namzu/computer-use": minor
"@namzu/sdk": minor
---

Ask about the current screen from the Computer Use bar on supported Macs without turning on the microphone. The question button shares the selected display for one answer. Sending an ordinary message does not start that stream.

Subscription voice can point out a control or request a single click by its visible label. Named windows may be in the background if the control is visible. Ambiguous targets stop before input. Acknowledging a click alone cannot start a queued step. The bar needs a verified selection or a matching new view. User intervention discards pending work.

The Mac helper can verify a control at a point before invoking it through Accessibility without moving the system cursor. The new native checks require the updated helper.
