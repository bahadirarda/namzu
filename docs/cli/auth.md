---
type: Reference
title: namzu auth
description: Sign in to a provider subscription, sign out, and list which credentials this machine has, whether each is usable or expired, without printing any secret.
resource: packages/cli/src/commands/auth.ts
tags: [cli, credentials, auth]
status: stable
generated: { by: process:agent, at: 2026-11-23T00:00:00Z }
---

# namzu auth

```text
namzu auth login <claude|codex|m365> [--no-browser] [--code <value>] [--timeout <seconds>]
namzu auth logout [claude|codex|gemini|<provider>|all]
namzu auth status [--json]
```

`namzu auth login` and `namzu auth logout` are what `namzu login` and `namzu logout`
were; the options are the same. How a sign-in is kept, and how to finish one from a
shell that cannot paste, are on [Provider credentials and private state](credentials.md).
Typing the old names prints one line naming the new form and exits 64.

`namzu auth login m365` signs in to Microsoft 365 Copilot with a work or school account by pasting
back the address Microsoft's sign-in ends on; `namzu auth logout m365` removes it. The steps are on
[Microsoft 365 Copilot sign-in](m365-copilot.md).

## namzu auth status

Lists each credential Namzu stores or detects, one row each:

```text
Credentials:
  anthropic    subscription sign-in   signed in with Namzu                   usable
  openai       environment variable   OPENAI_API_KEY                         usable
```

- **provider** is the provider id (`anthropic`, `codex`, `openai`, ...).
- **kind** is `subscription sign-in`, `API key` or `environment variable`.
- The third column says where the credential comes from in words: the name of the
  environment variable, `signed in with Namzu`, `saved by Namzu`, or a session another
  program keeps on this machine. It is never a token, a key, any part of one, or an
  account id the provider issued.
- **state** is `usable` or `expired` based on local credential information.
  For a borrowed Google session whose access token needs renewal, `usable` requires
  a refresh token and both `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`.
  If renewal settings are missing, refresh the session in the CLI that owns it.
  For an expired Namzu sign-in, run `namzu auth login <provider>` again.
  A `usable` row does not verify that the provider will accept the credential.

A sign-in or key Namzu stores itself also has a `stored in:` line under its row, naming where it lives
and how it is protected, for example:

```text
  anthropic    subscription sign-in   signed in with Namzu                   usable
    stored in: plain file, owner-only (/home/ada/.namzu/credentials.json)
```

An environment variable, or a session another program keeps, has no such line, since Namzu does not store
it. When any row is a plain file, the report ends with a note that this build keeps sign-ins in a plain file only your
account can open and that they are not encrypted. With `NAMZU_CREDENTIAL_STORE=os` the line names the store (`stored in: Windows credential protection (DPAPI), file <path>`, `stored in: macOS Keychain` or `stored in: Secret Service`), the plain-file note is dropped and a note says the store was your choice, and a store that cannot be reached is named in plain words. With `NAMZU_CREDENTIAL_STORE=none` it ends with a note that
credential storage is off and credentials are read from environment variables only. Where the sign-ins are kept,
and how to turn storage off, are on [Provider credentials and private state](credentials.md#where-sign-ins-are-stored).

Local model servers and the anonymous free option are not credentials and are not listed.

The exit status is 0 when at least one credential is usable and 1 when none is, so a
script can ask `namzu auth status >/dev/null`. With `--json` the same rows are printed as
one JSON array of `{ provider, label, account, kind, state, storedIn? }` (`storedIn` is present only for a sign-in
or key Namzu stores, and holds the same words as the `stored in:` line), with `kind` one of
`subscription`, `api-key`, `environment` and `state` one of `usable`, `expired`.
