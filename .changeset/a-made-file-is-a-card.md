---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A file the conversation made is shown as a card at the end of the reply: its mark, its title, what kind
it is, and on hover "Open" with "Show in folder" and "Save a copy". A file handed over with
`present_file` gets one, and so does a document, page or picture that the reply links to, also when a
script made it. Where two or more cards can be saved, "Save all" saves them one after another. A card
for a file that is gone stays, with a muted title, and cannot be pressed. A card shows the file the
reply named by its own path, not another with the same ending, and a file made later does not change
an earlier reply's cards. The former small chips, their size badge and their right-click menu are gone.

A path in a reply that holds spaces (for example one under "Application Support") is now pressable like
any other file path, also when it is written as inline code, and it wraps with the line. A path with
spaces that a command prints is now found. A command line in inline code is no longer taken for a path,
and a link or path inside a code block or a picture no longer makes a card.

The `present_file` description and the desktop prompt now ask the model to hand a finished file over and
not to write out its internal path. The desktop app keeps `present_file` loaded instead of behind the
tool search.
