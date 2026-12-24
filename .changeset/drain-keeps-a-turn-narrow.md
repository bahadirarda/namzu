---
'@namzu/cli': patch
---

`namzu drain` no longer continues a reply wider than it was:

- When the reply's permission mode is now turned off (`permissions.disableAutoMode`, `disableBypassMode`, or bypass as root), only preapproved calls run. It used to continue in the unattended mode, which approves calls nobody was asked about.
- When the conversation's log cannot be read at the start, or another turn becomes active while the pass starts, the pass stops with exit code 1 and does not continue without the reply's tool list.
