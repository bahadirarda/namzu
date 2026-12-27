---
'@namzu/cli': minor
---

The status line and the terminal title can be set up without writing a script. `/statusline` alone ticks and orders what a line above the footer shows (model, reasoning, folder, branch, pull request, context left, usage limits, tokens, cost, conversation name, activity), and `/title` does the same for the terminal title; both show a preview and are saved as `tui.statusLineItems` and `tui.terminalTitleItems` in your user config. With words (`/statusline show model and branch`) Namzu writes the script and the `statusLine` setting for you, and the line appears when the reply ends. A `statusLine` command still draws the line in place of the ticked items, and the marks for a waiting question and for computer use stay in the title. A status line command is now also sent `vim.mode` in vim mode and `transcript_path`. `/config` has rows for the status line, the title and the keyboard shortcuts. With nothing chosen the footer and the title look as before.
