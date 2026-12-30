---
'@namzu/cli': minor
---

You can now leave a terminal conversation running, close the terminal and come back to it (macOS and Linux; on Windows the new commands say it is not available yet).

- `namzu --bg "<task>"` starts a conversation in the background and prints its id. With `--resume`, a conversation that is already running is copied, so that no two programs write it.
- `/background` moves the conversation you are in to the background once nothing is running in it, and gives the terminal back.
- `namzu attach <id>` opens it in the current terminal, `namzu logs <id>` shows its recent output and `namzu stop <id>` ends it, keeping the conversation. An id can be shortened, or replaced by part of the conversation's name.
- The agents screen lists these conversations with their state: `ctrl+x` ends one and a second press takes it off the list. A reply typed there is sent to it as a message.
- `namzu --resume` on one that is still running attaches to it instead of opening it a second time, and a message or piped text given with it is sent as its next turn.

While nobody is looking, nothing is approved on its own and the permission mode never becomes wider: a question waits for your answer, a desktop notification follows your notification settings, and a step that would use your screen waits until you are back. A conversation left idle with nobody looking is ended after a minute; attaching resumes it. Ended ones stay listed as long as conversations are kept (`cleanupPeriodDays`). Set `tui.backgroundSessions: false` in your own config to turn this off.
