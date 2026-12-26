---
'@namzu/cli': major
---

**Changed rule:** in `.namzu/settings.local.json`, a deny or ask rule for `bash` or `web_fetch` now wins over every allow of that tool in the same file, however long the allow's pattern is.

- That file holds the saved "don't ask again" answers beside the rules you or `/permissions` wrote there. A saved answer used to outrank them: after saving `git push origin *`, adding a deny for `git push *`, or for the whole tool, changed nothing for `git push origin main`.
- This also applies to what you wrote by hand in that one file, a `*` rule included. To keep a narrow allow under a broader deny or ask, write both in your user or project settings, where the more specific pattern still wins within a file.
- Pal conversations apply the permission tables file by file, as other runs do, so a deny in one file is no longer outranked by a narrower allow in another.
