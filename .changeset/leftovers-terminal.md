---
'@namzu/cli': patch
---

Fixes in the terminal and for folder approvals:

- After `/fork`, the output of a `!` command stays with the conversation it ran in, as does one that finishes while another conversation is being opened.
- A message sent during a reply gets the `!` output that had finished when you sent it. A loop or a timer no longer takes that output, and a turn you take back does not keep it twice.
- A pasted block stays a paste when your message comes back to the box, so an `@name` quoted in it does not attach a file.
- A tool server declared differently by a profile and by the default configuration is approved once for each, and `namzu hooks` can name each of two hooks or servers that share a name.
- An edit to a skill's hooks is noticed when the skill's folder name ends in `.md`.
