---
'@namzu/sdk': major
'@namzu/cli': patch
'@namzu/desktop': patch
---

**What breaks:** the computer tool (`createComputerUseTool`) no longer answers with a picture of the whole display when the window it works in cannot be captured or was closed. It says so instead, and the display is shown when the model asks for it with `display_reason`, which a host can put to the person. There is no option for the old fallback: a caller that wants the display passes `display_reason`.

What the person allowed, refused or removed now holds for the whole reply.

- `looksBeyondWindows` also reports an action that would end in a picture of the display.
- An application denied while a batch runs is refused before its next input. A window another application opens during a batch is counted, not named.
- `BrowserWindowAnswer` accepts `allow-once`: a yes for the call that asked only. Full access answers browser questions that way, so it leaves no approval behind. A host that switches over this type should handle the new value.
- `query()` and agent configs accept `outsideRootRefused`, asked at every call, so "Files outside the project: Refuse" chosen mid-reply applies at once. A browser or screen setting tightened during a reply stays tightened until the next message.
- Removing an application or an allowance while an approval card is open, or while an earlier request is still being handled, no longer brings it back or widens what the card says.
