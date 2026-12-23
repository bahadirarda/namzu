---
'@namzu/cli': minor
'@namzu/desktop': patch
---

The Changes view can stage, unstage and revert a single file or a single block of it. "Unstaged changes" and "Staged changes" are two new views beside "Uncommitted changes". A revert can be undone from the same view, and a new file that Git does not track yet goes to the system trash instead of being deleted. A write is refused when the file changed since it was shown, or while a reply is running in that folder.

"Commit changes" can now commit what is staged, so a block you left unstaged stays in your file; it still commits whole files when you choose that, and says so when a ticked file is only partly staged. Committing a rename that only changes the case of a name (`Button.tsx` to `button.tsx`) no longer fails with "will not add file alias".

The host gains `namzu/project/index-changes`, `namzu/project/index-diff` and `namzu/project/change`, and `namzu/project/commit` takes an optional `staged` value.
