---
"@namzu/sdk": patch
---

`grep` no longer answers "No matches found" for a file it did not read. A file over the size limit is named as not searched, a binary file given as the path is said to be one, and neither makes the result suggest `include_ignored`. A named file is now read up to 64 MB, as a folder search already did with the bundled ripgrep, and the description states both limits. An `include` that starts with `!` now leaves those files out, as in ripgrep; before, it matched nothing. Files that `include` or `type` leave out no longer count toward the 50,000 a search reads or the number it says it searched.

Tool texts now say what the code does: `glob` and `read` say that folders and links are listed with a shell `ls`; `write` takes an absolute or a relative path; `edit` and `write` no longer say a shell read does not count; a saved Office download that `read` opens is said to be read with `read`, and a saved `.doc` or `.ppt` is still sent to the shell; the hint for a missing program names `type`, which needs no approval where `command -v` did; `bash` says that git in a `workdir` asks, names `git -C <absolute path>`, and says that bypass mode leaves the sandbox unasked. The note on a search from the top of a disk now covers recursive `grep` and `rg`, and a command moved to the background.

In the coding-agent doctrine the rule to prefer the dedicated tools and the rule on where to search moved from `CODING_AGENT_WORKING_SECTIONS.changingCode` to `.evidence`, so they apply to a question too. A host that dropped `changingCode` and added `CODING_AGENT_DEDICATED_TOOLS_RULE` back itself should stop adding it.
