---
"@namzu/cli": patch
---

A project thread that was waiting for an approval (or working) when the app closed is no longer recorded as done with no result: the refused approval ended its turn as cancelled, which was read as completed. It now comes back interrupted, says "Stopped when Namzu closed", and Resume carries it on. Thread rows carry a new `interrupted` field. Nothing needs changing on your side.
