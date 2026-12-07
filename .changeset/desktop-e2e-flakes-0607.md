---
'@namzu/desktop': patch
---

Two small timing slips in the Desktop window are fixed. A message waiting for a Pal that sat in the Pal's page could vanish ("1 unread message" and its Start button) when the earlier check of the Pal's inbox, made before the message was delivered, answered after the later one, because the Pal's computer was slow to report; the page now keeps the answer to the newest check. And opening the app again from the tray right after its window closed could fail to open a window when the closed window had not yet let go of its place; the new window now opens as soon as it has. Nothing to change on your side.
