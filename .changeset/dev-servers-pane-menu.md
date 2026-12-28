---
'@namzu/sdk': minor
'@namzu/cli': minor
'@namzu/desktop': patch
---

The Browser pane lists the development servers of the project's `.namzu/launch.json`: run one, stop one, open its page, or ask in the conversation for the file to be written. Running one from the pane goes through the same rules, hooks and permission mode as a command the agent runs, and asks where they say so. A server you run this way starts no reply of the agent's when it ends; the agent hears of it with your next message. In Background tasks a server carries its name and address and opens its page.

`@namzu/sdk` adds `shellLineToolEscalation`, and an `outsideTurn` field on an ACP permission request for a question that belongs to no reply. `@namzu/cli` serves `namzu/dev-servers/list`, `run`, `stop` and `log` to the desktop application.
