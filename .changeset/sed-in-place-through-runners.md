---
'@namzu/sdk': patch
---

An in-place edit handed its files by `xargs`, `parallel` or `find -exec` (`sed -i`, `perl -i`, `awk -i inplace`) is now read as a write to files the line does not name, so it is asked about instead of passing as a read. `awk -i inplace` is read as a write of its file operands. Nothing is loosened; a call that was allowed before may now ask.
