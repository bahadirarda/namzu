---
'@namzu/cli': patch
---

A command that copies, links, installs or hashes a file next to a second command is no longer refused by the send floor only because a word holds `$NAMZU_SCRATCH/...` or a path into another `@namzu/<package>` such as `node_modules/@namzu/files`. Copies and links of the CLI itself, then run, are still refused. Nothing to change on your side.
