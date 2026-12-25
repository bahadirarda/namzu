---
'@namzu/cli': major
'@namzu/sdk': patch
---

**Changed default:** the interactive terminal now sends what is piped into it to the model. Before, a launch passed on only its own message, so a script or launcher that pipes something into `namzu` now sends those contents off this computer. To keep them back, do not pipe into the interactive terminal, or redirect its input from `/dev/null`.

`git diff | namzu "review this"` opens the session and sends the message with the piped text after it, marked as pasted text; with no message, the piped text is the first message. Input over 10 MB or with a zero byte in it is refused with a line saying so (other bytes that are not valid UTF-8 arrive as replacement characters), as is a launch with no terminal to read keys from. When the launch opens the conversation list (`--resume`), the message waits for your choice; if you choose none it is left in the box, unsent. On Windows, input that sends nothing for five seconds is given up on, and a launch message is then left in the box, unsent; a pipe that carries nothing no longer stops `--worktree` or the conversation list.

A launch message left in the box is still words: Enter sends it and runs no `!` or `/` command in it. What was pasted or piped stays pasted when you set the draft aside, clear it, or open a picker over it, so an `@` inside it still attaches nothing.

`@`-mentioning a picture or a PDF now attaches it to the message instead of inlining its bytes as text. A provider or model that cannot read it says so in the transcript. PDFs can add up to 20 MB in one message, permission rules that deny reading a file apply, and a message naming such a file while a reply is running waits for the reply to end. Other binary files are named to the model and not inlined, with a line saying why. UTF-16 files with a byte order mark are now read as text.

SDK: the warning that a model cannot read a PDF or picture, and the refusal of a picture on a text-only model, now look at the person's message even when the host added its own context after it.
