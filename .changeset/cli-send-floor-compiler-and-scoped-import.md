---
'@namzu/cli': patch
---

A command that writes a file and then type-checks it with `tsc` (bare, through `npx` or `pnpm exec`), or that unpacks a package, copies it under `node_modules/@scope/name` and imports it by that scoped name, is no longer asked about by the send floor's unread-text rule. A written file that is run, a written script given to an interpreter, and code built from a variable, a decoder or an escape are still refused. Nothing to change on your side.
