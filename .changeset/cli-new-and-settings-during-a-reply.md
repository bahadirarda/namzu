---
'@namzu/cli': minor
---

`/new`, `/resume`, `/config` and `/settings` no longer wait for a running reply. `/new` and
`/resume` open another session beside it, and the reply goes on where the left arrow reaches it.
`/config` and `/settings` open over it. On Windows, `/new` and `/resume` still wait for the reply to
end.
