---
'@namzu/desktop': patch
---

New version, read this first: **what changes when you update the desktop app.** Each point is described in full further on.

- A Claude or ChatGPT sign-in made in Namzu now comes before one borrowed from Claude Code or Codex, so the account in use can change. Sign out of Namzu's own in Settings, Models to keep the borrowed one.
- A hook or tool server that a folder's own files add or change waits for your approval. In a project that declares tool servers, your own now start too.
- Stopping a reply also ends the command it was running.
- A scheduled run that waits for your approval now declines the step after 2 hours without activity, not 7 days, also for tasks you already have. In a terminal, `namzu schedule edit <task> --approval-ttl 7d` keeps the longer wait.
- The computer is kept from idle sleep while a scheduled run works, on battery too. The switch is "Keep computer awake while Namzu works" in Settings.
- Starting a thread no longer asks for its own approval in the Ask and accept-edits modes. `start_thread: ask` under `permissions` in your settings keeps it.
- Cards no longer offer "Allow for this conversation".
- Pressing a microphone listens at once: Namzu's own "Turn on voice input?" question and its switch are gone, and what your system allows is what counts.
- With computer use on: some input allowed before is now refused, a decision model may pick the model for a screen task, and the new Computer Use bar **starts with Full access on**. If you build the app for macOS yourself, also allow "Namzu Computer Use" in Accessibility, or typing and keys do not work.
- **Before you go back to 0.8.105**, read "If you go back to the version before (Desktop app 0.8.105)": some things do not show or are not used there, and hooks or tool servers you turned off can run again.
