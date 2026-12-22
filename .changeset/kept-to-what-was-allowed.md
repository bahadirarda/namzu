---
'@namzu/sdk': minor
'@namzu/cli': patch
'@namzu/desktop': patch
---

What the person allowed, refused or removed now holds for the whole reply.

- Computer use never replaces a window it could not capture, or one that was closed, with a picture of the whole display. It says so, and the model asks for the display with `display_reason`, which a host can put to the person. `looksBeyondWindows` also reports an action that would end in a picture of the display.
- An application denied while a batch runs is refused before its next input. A window another application opens during a batch is counted, not named.
- `BrowserWindowAnswer` accepts `allow-once`: a yes for the call that asked only. Full access answers browser questions that way, so it leaves no approval behind. A host that switches over this type should handle the new value.
- `query()` and agent configs accept `outsideRootRefused`, asked at every call, so "Files outside the project: Refuse" chosen mid-reply applies at once. A browser or screen setting tightened during a reply stays tightened until the next message.
- Removing an application or an allowance while an approval card is open, or while an earlier request is still being handled, no longer brings it back or widens what the card says.
