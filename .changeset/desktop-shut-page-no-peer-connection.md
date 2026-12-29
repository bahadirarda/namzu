---
'@namzu/desktop': patch
---

A local page without web access that Namzu opens in its own Browser tab can no longer reach a server through a WebRTC connection made from a frame of the page. If such a page tries to make one, its process is ended and the tab shows that the page crashed. The page otherwise loads as before, and whoever is driving the tab stays on it.
