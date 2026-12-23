---
'@namzu/cli': major
---

**What changes which shell runs your `!` lines:** on macOS and Linux a `!` line now runs in your own shell (`$SHELL`, when it is zsh or bash), with the aliases, functions and options your rc files define. A zsh user's `!` lines follow zsh's rules, where they used to follow bash's.

**To keep the old way:** set `NAMZU_BASH_SHELL=/bin/bash`.

The rc files are read once, on the first `!` line, and get five seconds; if that fails, lines run as before. The model's own commands are unchanged and never see your aliases.

Also, `Ctrl+Z` now puts Namzu aside and returns your prompt; `fg` brings the screen back. It works while the workspaces screen is up too, `namzu workspaces` and `namzu agents` included. Windows has no job control, so nothing changes there.
