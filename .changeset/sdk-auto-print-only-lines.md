---
'@namzu/sdk': minor
---

In auto mode, a shell line that only prints (`echo` or `printf` of literals and plain variables such as `printf '%s\n' "$NAMZU_SCRATCH"`) is read-only and runs without a review, and the judge is no longer asked about an `edit` or `write` inside the working folder or the session's scratch folder. A substitution, a redirection to a file, `printf -v` and a variable outside a short list of harmless ones (`NAMZU_SCRATCH`, `HOME`, `USER`, `PATH` and the like) and a variable in the format of `printf` still go to review. When the safety check could not run twice in a row, a read or skill call in between no longer starts the count over, so the person is asked instead of every call being held back. New optional `ToolReviewRequest.reason` says why the person is asked. Nothing for a caller to change; to keep reviewing such calls, ask for `strict` or a rule with `ask`.
