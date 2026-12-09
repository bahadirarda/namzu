---
type: Reference
title: Microsoft 365 Copilot sign-in
description: Sign in to Microsoft 365 Copilot from Namzu with a work or school account, how the sign-in is kept and renewed, how to sign out, and what each refusal means.
resource: packages/cli/src/integrations/providers/m365/index.ts
tags: [cli, desktop, providers, microsoft, credentials]
status: draft
generated: { by: process:agent, at: 2026-12-09T00:00:00Z }
---

# Microsoft 365 Copilot sign-in

Namzu can sign in to Microsoft 365 Copilot itself, beside its other subscription sign-ins. It is
one provider row, `m365copilot`, "Microsoft 365 Copilot", with two ways in: Namzu's own sign-in
(this page) and a [proxy you run on this computer](m365-copilot-proxy.md). Nothing a proxy user
set stops working.

**What is built so far.** The sign-in itself: Desktop's sign-in window, the terminal sign-in,
the private file, renewal, sign-out and the plain error sentences. Messages are not yet sent over
this sign-in; the row says so, and a Microsoft 365 proxy still answers them until the chat part
ships.

## What this route is, and is not

Microsoft documents no way for an agent to use Microsoft 365 Copilot. Namzu signs in the way
Microsoft 365 Copilot's own web app does: it presents that web app's public client identifier
(Namzu did not register it, and Microsoft offers no registration for it), redirects to the one
address registered for that client, and receives the tokens on this computer. No Namzu service sees
them.

- Microsoft has not approved this route. It can stop working without notice, and your organisation
  can forbid it. Your organisation's rules still apply; check them first.
- Work or school accounts only. A personal Microsoft account is turned away, by Microsoft's page
  or, failing that, by Namzu: "That is a personal Microsoft account. Microsoft 365 Copilot needs a
  work or school account."
- Namzu never stores a password, never reads your browser's profile or history on its own, never
  drives a hidden browser and never creates anything in your organisation.

## Sign in on Desktop

**Settings ▸ Models**, row **Microsoft 365 Copilot**, **Sign in with Microsoft**. Namzu opens a
sign-in window of its own, on Microsoft's page. When you finish, the window closes by itself:
Namzu sees where Microsoft ends the sign-in and takes the code without any paste. The window
lives in a throwaway session, so no Microsoft cookie stays in Namzu, and it grants no permission,
opens no pop-up and stays on https. Its title shows the address it is on, because a company
sign-in may send it to your organisation's own identity page. Close it, or **Cancel**, to stop.

Signed in, the row reads "Signed in as Ada Lovelace (ada@contoso.com)" with **Sign out**.
An attempt that is not finished in five minutes ends.

## Sign in from a terminal

```text
namzu auth login m365 [--no-browser] [--code <address>] [--timeout <seconds>]
namzu auth logout m365
```

The words `m365`, `microsoft` and `copilot` all mean this provider. On a computer that has Namzu
Desktop, sign in there: the terminal on the same account uses the same file.

A terminal cannot own a window, and Microsoft registered no local address for this client, so the
terminal route is a paste-back. Namzu prints the sign-in address and opens your browser. When
Microsoft shows "This is not the right page", that is expected: the address you need is the newest
one in your browser's history that starts with
`https://login.microsoftonline.com/common/oauth2/nativeclient?code=`. Copy it and paste it into
the terminal. Namzu does not read your history. A pasted address from any other page is refused
before anything is sent. Which browsers keep that history entry is not established; Edge does.

Where the shell cannot take a paste (standard input closed), the attempt is kept for ten minutes
in an owner-only file and the command exits 0; finish it with
`namzu auth login m365 --code <address or code>`. The kept attempt is separate from the one the other browser sign-in keeps.
In the terminal interface, `/logout m365` signs out.

## How it is kept

One private file, `m365-credential.json`, in Namzu's home (`~/.namzu`, or `NAMZU_HOME`). It is apart
from `credentials.json` on purpose: an older Namzu rewrites that file from a fixed list of keys and
would erase one it does not know. It is written the way the other sign-ins are: proved private
before a byte goes in, published by a rename, under the store lock, never followed through a link.
It holds the tokens, the tenant, the account name and the scopes. `namzu auth logout all` removes
it too.

The access token is renewed when it has five minutes left. The new refresh token replaces the old
one; two callers in one process share one renewal; and when another process already renewed,
Namzu takes what that process stored instead of spending the old refresh token twice. A sign-in that
Microsoft will no longer renew is kept, so the row can say "Your Microsoft sign-in ran out. Sign in
again." with the account still shown. A lost connection or an outage is never reported as a
withdrawn sign-in.

## Plain sentences

Microsoft answers a refusal with a code and a long description. Namzu maps the code to one sentence
and shows nothing else, because the description can carry account names.

| Cause | What you read |
| --- | --- |
| A personal account | That is a personal Microsoft account. Microsoft 365 Copilot needs a work or school account. |
| You closed or declined the sign-in | Sign-in was cancelled. Nothing was stored. |
| The token has no chat permission, or the tenant lacks the service | This account does not have Microsoft 365 Copilot. Ask your administrator for a licence, or sign in with another work or school account. / Your organisation does not have the web app for Microsoft 365 Copilot available. Ask your administrator. |
| Consent needed from an administrator | Your organisation has not allowed this app yet. Ask your administrator to approve it. |
| Conditional access, device or app policy | Your organisation's rules do not allow this sign-in from this app or this device. Ask your administrator. |
| Multi-factor setup unfinished | Microsoft needs you to finish setting up multi-factor sign-in first. |
| A stored sign-in that will not renew | Your Microsoft sign-in ran out. Sign in again. |
| Microsoft is down or unreachable | A sentence naming the connection; nothing stored. |

No refusal repeats a token, a code, an address or a response body, and a failed sign-in leaves no
file behind.

## Tests

Everything runs against a stand-in for Microsoft's sign-in on a loopback port (`m365-fake-login-server.ts`),
which checks the client, the S256 challenge, the state, the redirect, the scopes and the PKCE
verifier like the real authority, and hands out tokens shaped like the real ones. The authority
address is a constant a test can swap, but only for `127.0.0.1`, `localhost` or `::1`; any other
host throws. No test contacts Microsoft.
