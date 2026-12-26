---
"@namzu/desktop": patch
---

One look across the app, and two fixes.

- The main button of a view is now the same green everywhere (New project, New task, Add, Try in a conversation, Take over). Buttons that repeat in a list or sit beside it are soft.
- One switch and one field height. Drop-downs open the app's own list instead of the system's.
- Approval cards and notices use the reading size of the rest of the app, and the Settings window has the surface and corners of the other dialogs.
- Several notices are shorter, and pinning a conversation no longer shows one.
- A waiting message you are editing is no longer sent with its old text when the reply ends. The queue waits until the editor closes. If the editor goes away with words you have not saved (another conversation, a moved or reloaded window), the queue pauses; switching back keeps what you typed.
- After Pin, Unpin or Archive from a conversation's menu, keyboard focus stays on the row or moves to the next one.
