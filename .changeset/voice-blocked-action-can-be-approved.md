---
'@namzu/desktop': patch
---

When the safety check of live voice blocks an action and says what it was, the
control bar now shows a card with the action and the reason. Approve sends one
typed request that allows that action, and Namzu itself repeats nothing;
Dismiss sends nothing. The card stays until you answer it, you ask for
something else, the work moves on to another task or voice ends. Before, there
was one line that went away and no way to say yes.
