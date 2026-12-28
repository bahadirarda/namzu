---
'@namzu/sdk': minor
---

`ToolFacts` has a new kind, `findings`, with the exported `ReviewFindingFact` entry type: what a review reported, one record per finding with its file and line. It reaches a host live and with a saved conversation like every other fact. A host that switches over every `ToolFacts` kind needs a case for it.
