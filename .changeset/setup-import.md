---
'@namzu/cli': minor
'@namzu/desktop': patch
---

You can take over a Claude Code or Codex setup by ticking what you want.

Desktop offers it on the first run, when you add a project that has a `CLAUDE.md` and no `AGENTS.md`, and in Settings under General, Import. Everything is listed before anything is written, and nothing you already have is replaced. It can bring over:

- instructions, as a line in an `AGENTS.md` that reads the other file (in a project, `AGENTS.md` containing `@CLAUDE.md`);
- skills, connectors (MCP servers), hooks and saved prompts.

Sign-ins and conversations are never read. A value written into a connector or hook setting is not copied: the setting is named and left out, and only references to environment variables are kept. Hooks brought into a project do not run until you approve them.

The terminal now says when a folder has a `CLAUDE.md` that is not being read because there is no `AGENTS.md`, and what to add.

For hosts that embed the CLI engine: two new methods, `namzu/import/detect` and `namzu/import/apply`.
