---
"@namzu/desktop": patch
---

Changing the model while a reply runs no longer stops you from adding messages to it.

- What you add to the running reply keeps its model. A note above the box says the new one starts after it.
- A waiting message keeps the model it was written for and starts on it. Its row names the model when that differs from the running reply's.
- A message you release with "Resume" or "Send now" after a stop uses the model chosen in the box then.
- A waiting message that cannot start, and whose words cannot go back into the box, stays in the list instead of being dropped.
