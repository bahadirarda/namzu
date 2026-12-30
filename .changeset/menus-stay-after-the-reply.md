---
'@namzu/cli': patch
---

A menu you open while a reply is running (`/effort`, `/model`, `/permissions`, `/config`, `/skills` and the others) stays open when the reply ends, with what you had already changed in it. It used to close by itself and drop the choice. Messages and commands that are waiting start once you close the menu, in the order you queued them.
