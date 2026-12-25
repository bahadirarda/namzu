---
'@namzu/desktop': patch
'@namzu/cli': patch
---

A pane no longer opens with panes left over from other work: opening a file, a page or a task while no
pane is showing shows that one pane. With "Auto-open files Namzu writes" on, a page, picture or PDF
opens when the reply ends, once, and a file handed over opens as it arrives. A Markdown file is no
longer opened by itself, and neither is a generated picture. Nothing opens by itself in a narrow
window, after you closed a pane during the reply, over text you have not saved, or while you are typing
in the pane it would cover. The engine tells the model that Desktop may open such a file.
