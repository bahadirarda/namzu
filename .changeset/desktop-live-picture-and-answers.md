---
'@namzu/desktop': patch
---

Live voice sees the screen as it changes: up to 60 pictures a second at a long edge near 1024, with a sharper picture for a few seconds when the model looks closely. The rate drops by itself when the Mac or the network cannot keep up.

Every command of the live model now gets an answer, also after a lost picture, an interruption or a short mute. A command Namzu does not know is answered as invalid instead of ending the session, a long session no longer ends after 1024 commands, and a picture no longer stops counting after five seconds.
