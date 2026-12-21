---
"@namzu/desktop": patch
"@namzu/cli": patch
---

A live voice session no longer carries held keys into later input. Before this, a Command or Shift the model held stayed held after the person interrupted, or after a command failed, so the next key of a new request could go out as a shortcut (Return as Command+Return, which sends a message in many apps). Held keys are now let go on an interruption, on any command that does not succeed, and when the session closes; the rest of a reply after a failed pointer, key or timing command does not run; a release always succeeds; and every native result lists what is still held, an empty list included. A sleep or wait of an interrupted reply now ends at once instead of holding back the next reply, so the 30 second limit on them is raised to 2 minutes. A click with a button other than left is now answered with its reason instead of left unanswered.
