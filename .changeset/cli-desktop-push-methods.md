---
"@namzu/cli": minor
---

The host a desktop app talks to can push a branch and open a pull request, only when asked:
`namzu/project/push`, `namzu/project/pr-preview` and `namzu/project/pr-create` are new.
`namzu/project/commit-preview` also reports where a push would go (`push`), and
`namzu/project/commit` accepts `instructions` for a message that is written for you. Committing
still never pushes.
