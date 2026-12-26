---
'@namzu/desktop': patch
---

The Python row in Settings, for a copy of the app that does not carry its own Python, now shows a download's progress or why it failed, and no longer says Python comes with the app or advises reinstalling. It also finds a Python the engine would use: one whose program is a link inside its folder, or one in an installed copy of the app. A copy that carries its own Python reads as before. The result of a Check is shown only for the files it ran on, in every copy.
