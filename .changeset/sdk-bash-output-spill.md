---
'@namzu/sdk': minor
---

A foreground `bash` command that prints more than `NAMZU_BASH_MAX_BUFFER_BYTES` (100 MiB per stream) is no longer killed. It keeps running; the stream goes on into a file in the session's tool-output folder, and the model gets the first 16 KiB and last 12 KiB of the stream, one line naming the saved file and its size, and the command's real exit status. Before, the command was killed at the limit and the model lost the end of the output and the exit status. A command that prints more than 256 MiB into one file is still stopped (set `NAMZU_BASH_MAX_OUTPUT_FILE_BYTES` to change that) and the result says so. Additive: `ToolContext.toolOutputDirectory` tells a tool where to keep large output, and `data.outputFiles` lists the files. If you relied on the kill at the in-memory limit, set `NAMZU_BASH_MAX_OUTPUT_FILE_BYTES` to the same number.
