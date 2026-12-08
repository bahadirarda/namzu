---
'@namzu/sdk': patch
'@namzu/cli': patch
---

A file-tool path that starts with `$NAMZU_SCRATCH` or `${NAMZU_SCRATCH}` now names the session's scratch folder instead of creating a folder called `$NAMZU_SCRATCH` in the project; any other path starting with a variable is refused with the absolute path to use. The document skill now says to use Namzu's own Python and its libraries and not to look for packages. Nothing a caller does needs to change.
