---
'@namzu/cli': minor
---

Settings and searches in conversations served to the desktop app now do what they say.

- A removed permission rule stops authorizing calls at once, instead of up to a second later.
- "Files outside the project: Refuse" and newly denied applications apply to conversations already open. Browser-window and take-the-screen settings only tighten during a reply; loosening waits for the next one.
- When a changed setting cannot apply because background work is running, the app is told.
- A conversation in Full access marks its screen and browser questions so the app can answer them without a card.
- Conversation search ignores case, accents and Turkish dotless i, searches whole long messages, leaves out withdrawn messages, and says whether a match is in a message (`findable`).
