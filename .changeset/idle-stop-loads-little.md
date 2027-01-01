---
'@namzu/sandbox': patch
---

`@namzu/sandbox/local-virtual-computer/setup` loads `@namzu/sdk` only when it writes a restart marker or an image record. Checking a PC and stopping an idle machine (`namzu computer status`, `namzu computer stop idle`) now read about a thousand files fewer.
