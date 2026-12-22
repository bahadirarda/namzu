---
'@namzu/desktop': patch
---

Live voice: when a command is refused or fails, the keys, clicks and typing that were planned on it no longer run, also when they arrive in a later message than the command they follow. A typing command that names an app, a modifier or a position is refused instead of typed where the keyboard happens to be; words that had already gone out before the service sent that part are reported as partly typed. A spoken stop is heard after an earlier reply in the same message and takes a label still arriving off the screen. A safety check now ends drawing that is still animating, and pen, marker and eraser strokes shown while they arrived are undone when their command is refused. Drawing as it arrives works again after the shared picture was recovered. Without Full access, pointer moves and clicks that never run are now answered. Pressing Escape while the pointer travels to a click is reported as a stop, not as a changed screen.
