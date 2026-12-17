---
"@namzu/cli": patch
"@namzu/desktop": patch
---

For a spoken click on a visible control, the Mac live bar checks the pointer location against the outgoing video dimensions and the control’s name. Movement, click and name updates can arrive in separate packets. The bar waits for one complete match before submitting an action. If the picture has changed or the target is ambiguous, repeat the request with the control visible.
