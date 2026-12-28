---
'@namzu/cli': patch
'@namzu/desktop': patch
---

When a port is taken, the built-in `run` skill now has Namzu look who holds it and stop it only if Namzu started it in that conversation; otherwise it uses another port or asks you. The command that ended whatever listened on a port is gone, and the way to look is given for macOS, Linux and Windows.
