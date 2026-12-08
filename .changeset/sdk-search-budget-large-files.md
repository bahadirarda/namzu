---
'@namzu/sdk': major
---

Changed default: the search budget of `grep` and `glob` goes from 12 to 20 seconds (60 under WSL), and `grep` no longer skips ripgrep files over 5 MiB. They now search for up to 20 seconds (60 under WSL) before they stop and return what they found with the "Search stopped early" note; the default was 12 seconds. `NAMZU_SEARCH_TIMEOUT_SECONDS` still sets it, and the tools' execution deadline stays 3 seconds past it. With the bundled ripgrep, `grep` no longer skips files over 5 MiB: a match in a large log or a bundled script is found and shown (long lines clipped as before; the reader takes up to 64 MiB of such a file); the in-process search used when ripgrep is unavailable keeps its 5 MiB limit. A ripgrep that is stopped is asked to exit first and killed after 5 seconds. To keep the old budget, set `NAMZU_SEARCH_TIMEOUT_SECONDS=12`.
