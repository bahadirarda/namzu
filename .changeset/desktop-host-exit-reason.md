---
'@namzu/desktop': patch
---

When the engine process ends with an error right after it starts, Desktop now says why: the exit code and the last lines it wrote (with folder paths hidden) appear in the connection error, in the diagnostic log and in the reason shown for a newer engine that was given up. A background engine that keeps exiting at once is no longer restarted without end; after three tries Desktop pauses for five minutes and gives one message that says to open the log folder, update or reinstall.
