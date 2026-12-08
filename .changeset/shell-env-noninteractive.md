---
"@namzu/sdk": minor
---

Commands the bash tool runs no longer wait for a password prompt, and they find the tools your shell sets up. Every host command now gets `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `SSH_ASKPASS_REQUIRE=never` and `GH_PROMPT_DISABLED=1` unless your environment already sets them, so a `git push` that needs a login fails at once with git's own message instead of hanging until the timeout; a `GIT_ASKPASS` you set is left alone. On macOS and Linux, when Namzu was started from a launcher or the Desktop app, the tool also reads your login shell's PATH once per process (about a second at most on the first command, never longer than 3 seconds) and adds the folders a command lacks after the ones it has, so nvm, pyenv, asdf and Homebrew tools resolve. Nothing else is taken from your shell. To turn the PATH read off, set `NAMZU_DISABLE_LOGIN_PATH=1` in the environment Namzu starts in.
