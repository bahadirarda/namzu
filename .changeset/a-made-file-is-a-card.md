---
'@namzu/sdk': patch
'@namzu/cli': patch
'@namzu/desktop': patch
---

A file the conversation made is shown as a card at the end of the reply: its mark, its title, what kind it is, and on hover "Open" with "Show in folder" and "Save a copy". A file handed over with `present_file` gets one, and so does a document, page or picture that the reply links to, also when a script made it. A card for a file that is gone stays, muted and not pressable. The former small chips, their size badge and their right-click menu are gone.

A path in a reply that holds spaces (for example one under "Application Support") is now pressable like any other file path.

The `present_file` description and the desktop prompt now ask the model to hand a finished file over and not to write out its internal path. The desktop app keeps `present_file` loaded instead of behind the tool search.
