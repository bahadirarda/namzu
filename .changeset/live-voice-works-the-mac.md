---
'@namzu/desktop': patch
---

New on macOS (the app has to be built from source; the published installer is for Windows): a live voice session that shares your screen can work the Mac for you and draw on it.

**With Full access (on by default)** the voice model clicks (also right, middle, double and with keys held), drags inside one window, scrolls, types, presses keys and shortcuts, opens apps and links, and reaches the menu bar, the Dock, menus, system panels and notifications. Your pointer does not move. What it cannot do this way, such as dragging between apps, it starts as a task on your selected model.

**What asks first.** The model is told to mark a press that would send, post, share, delete, pay, sign, install, grant access, sign out or change credentials, and a marked press waits for your yes on a card. That is the model's judgment, not a guarantee. Keys, Return and Delete among them, and typed text get no card.

**What it does not do.** No typing or keys into terminals or remote desktop apps, or while a password field has the keyboard. Nothing in denied apps, Namzu's own windows, macOS sign-in and consent windows, or on a locked screen. In code editors it types only where their built-in terminal does not have the keyboard, and in some editors never. The browser setting "Only look" keeps typed text and other keys out of browsers; page keys (Space, the arrows, Home, End, Page Up and Page Down), clicks, drags and scrolling still go through.

**Stopping.** Press Escape once to interrupt, twice within a second to end the session, or use Stop. When you press a key, click or scroll, what was planned is not sent; it goes on from a new picture once you stop. Moving the mouse alone does not interrupt. Words already being typed are not cut when you speak again, which drops what was planned after them, or by a new task, which starts once they are out. An action is reported as interrupted by you only when you stopped it, by your keyboard or mouse, Escape, Stop or by saying so; anything else that cuts one short is told to the model as failed or out of date, with a note to look before doing it again. The diagnostics log says what stopped an input.

**With Full access off** it does not work the screen by itself: each task it proposes waits for your approval.

**Drawing.** It can put labels, shapes, freehand ink and panels on the screen. They stay until you ask to clear them, press Stop, or the voice session ends. With your pointer over a panel, a button on its top left corner closes it; near a drawing, a button just up and left of it erases it. At an edge of the screen these buttons stay inside it. One Escape leaves them on screen, and so does a muted voice that ends by itself.

**Permissions.** Allow the microphone and Screen Recording for the desktop app, and Accessibility and Screen Recording for "Namzu Computer Use". During a session that helper watches key presses only to tell your keys from its own; it reads no characters.
