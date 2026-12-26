---
'@namzu/desktop': patch
---

Replies now show formulas and diagrams.

- A formula written between `$…$`, `$$…$$`, `\(…\)`, `\[…\]` or in a `math` code block is typeset. Prices, shell variables and code stay as written. A formula that is still being written, or that cannot be read, is shown as its source.
- A `mermaid` code block is drawn as a diagram, with buttons to see its source and to enlarge it. A diagram that cannot be drawn is shown as its source with a short note.
- Copying a selection gives a formula's source and a diagram's words. Copying a whole reply keeps the formulas and diagram code as they were written.
- Nothing is loaded from the network, and a formula or diagram cannot add a link or a script. The code for each is loaded only when a reply first needs it. The installer grows by about 1 MB.
