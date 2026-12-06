---
"@namzu/sdk": patch
"@namzu/computer-use": patch
---

Computer use: pressing a control that only offers toggle, select or expand now runs that action in one step instead of failing with "offers toggle, not invoke", and a toggle is confirmed from the control's own reported state, a changed name or the window's change, so "sent, not confirmed" shows only when nothing can be judged. Nothing for a caller to change; a `select` on a button is still refused.
