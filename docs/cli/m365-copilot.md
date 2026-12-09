---
type: Reference
title: Microsoft 365 Copilot
description: Use Microsoft 365 Copilot in Namzu with a work or school account - what the route is and is not, the sign-in, the models and which of them run tools, the limits, and what each refusal means.
resource: packages/cli/src/integrations/providers/m365/index.ts
tags: [cli, desktop, providers, microsoft, credentials]
status: draft
generated: { by: process:agent, at: 2026-12-09T00:00:00Z }
---

# Microsoft 365 Copilot

Namzu can sign in to Microsoft 365 Copilot itself, beside its other subscription sign-ins. It is
one provider row, `m365copilot`, "Microsoft 365 Copilot", with two ways in: Namzu's own sign-in
(this page) and a [proxy you run on this computer](m365-copilot-proxy.md). Nothing a proxy user
set stops working.

Once you are signed in, messages go straight to Microsoft 365 Copilot over that sign-in. You need
a work or school account with a Microsoft 365 Copilot licence; which models you can use depends on
the licence (see [Models](#models)). Which way in is used, first hit wins: a proxy address you named
(`NAMZU_M365_PROXY_URL`, `providers.m365copilot.baseUrl`), then Namzu's own sign-in, then a proxy
found on the usual ports. Signing in never takes over from a proxy you set up on purpose.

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

The window is Desktop's own, so the engine offers this sign-in only to a Desktop that names `namzu/microsoft-sign-in` at `initialize` (Desktop 0.8.94 and later). An older Desktop would open the system browser, which ends on a blank Microsoft page the app cannot read, so it is never sent there: the row stays without a sign-in button and says "Update Namzu Desktop to sign in to Microsoft 365 Copilot", and the proxy route and `namzu auth login m365` in a terminal stay open.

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

One private file, `m365-credential.json`, in the `secrets` folder of Namzu's home (`~/.namzu/secrets`,
or under `NAMZU_HOME`). The folder holds only this file, so on Windows the proof that it is private
(an access-list change that Windows pushes through everything below the folder) covers a handful of
files, never the home with its sessions and caches. A sign-in that an earlier release (68.14) left at
`m365-credential.json` in the home is read once (that file proved private on its own), written into the
folder and removed; when the folder cannot be proved private at that moment the old file keeps working
and stays for the next try. Signing out removes both. The file is apart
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

When the sign-in comes back from Microsoft but cannot be stored, the sentence names the class of
cause and says nothing was kept: Windows did not finish securing the folder in time, Windows would not
confirm the folder is private, another account can open the folder, a sign-in is already being saved,
or the folder is not a plain folder. The engine writes one warning to its log with a fixed reason code
(`acl-timeout`, `acl-failed`, `acl-unreadable`, `account-unknown`, `foreign-grant`, `inherits`,
`no-access`, `lock-held`, `lock-failed`, `not-a-directory`, `write-failed`, `other`) and the store's
message, never a token; the Desktop app keeps it in its log as the engine's warning.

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

## Chat

Namzu speaks to Microsoft 365 Copilot's chat service the way Microsoft's own web app does: one
connection per message, in the same chat protocol, presenting the web app's origin and a browser
`User-Agent`. That is a disguise the service requires, and it is as unapproved as the sign-in.
Every message is a temporary chat: it does not appear in your Microsoft 365 Copilot history. Namzu sends no
search plugin and no code interpreter, and never reaches your mail or files on purpose.

The service keeps the conversation, so Namzu sends only what is new. A request whose earlier
history matches what was already sent continues the same conversation; a compacted or edited
history, or a restart, starts a new one and sends the history once (a very long one in several
messages of at most 400,000 bytes each, which the model acknowledges). Before a conversation
reaches 550 of the service's 600 messages, Namzu starts a new one from the newest part of the
history. Your Namzu session keeps every message.

### Models

The menu is a fixed list kept in `m365/models.ts`; Microsoft changes names often and the service's
answers correct the list (a model it no longer offers is hidden for the rest of the session).
There is no live check of your licence: the first message tells.

| Group | Examples | Seat | Tools |
| --- | --- | --- | --- |
| Auto and the GPT-5 chat models | Auto, GPT-5.5 Quick, GPT-5.5 and 5.6 Think Deeper | any | chat only |
| `Claude` models | `Claude Sonnet`, `Sonnet 5`, `Opus` | premium | yes |
| GPT-6 | GPT-6 Sol, Think Deeper, Astra | premium | yes |

Some premium models are metered (a daily or weekly allowance of their own) or charged to credits of your
Microsoft 365 Copilot plan; the menu says "Limited" and "Credits". "Chat only" means Namzu offers no
tools to that model: it answers, but cannot read or change your project.

### Tools

Microsoft 365 Copilot has no tool calls. For a model that runs tools, Namzu asks for a call as a
fenced block named after the tool and reads the first such block back as the call. Only the first
block in a reply runs (the rest were written against results the model had only guessed), so one
tool runs at a time. Namzu offers at most six tools (four after an empty reply); the shell, reading,
searching and editing tools come first, because longer toolsets often make the service end a reply
with nothing. `providers.m365copilot.leanTools: false` lifts the cap. A reply that is a document
with several code samples is shown, not run. If a reply says the model cannot reach your files, Namzu
sends one gentle follow-up in the same conversation; that costs one message of your allowance, and
`providers.m365copilot.nudge: false` turns it off.

Namzu also shortens its own instructions for this model: the system text is cut at 12,000
characters and tool descriptions to their first sentence. Images and documents are not sent.

### Limits

Microsoft limits an account: roughly 100 messages with a refill of about two a minute, then about
an hour of refusal; a daily allowance (50 on some accounts, far more on others); and a budget for
each premium model. A conversation holds 600 messages. Namzu never retries a refused message, because
a retry is another counted message, and while a lull lasts it sends nothing at all: an hour after a
throttle, until midnight UTC after a daily allowance, and five minutes after two empty replies in a
row. Settings shows the conversation count and the daily messages left once a reply has reported them.

| Cause | What you read |
| --- | --- |
| Throttle | Microsoft is slowing this account down. Wait about an hour before sending more. Namzu will not retry on its own. |
| Daily allowance | You have used today's chat allowance on this Microsoft account. It resets at midnight UTC. |
| A model's own allowance | The daily (weekly) allowance for this model is used up. It resets at midnight UTC (Monday for weekly). Pick another model until then. |
| No licence for the model | This model needs a premium Microsoft 365 Copilot licence, which this account does not have. A refused model family is named, with a model that works on a basic seat. |
| An empty reply | Microsoft ended the reply without an answer. This often happens when too many tools are offered. Namzu will use fewer in a new conversation. |
| A model the service cannot serve | Microsoft could not serve this model for this account. Pick another model. |
| A model that is gone | Microsoft does not offer this model any more. Pick another model from the list. |
| A conversation too long | This conversation is too long for this model. Namzu will start a new one; compact it if this repeats. |
| No connection | Could not reach Microsoft 365 Copilot. The service is not reachable from here, or it went quiet. |

Only the last one is ever retried, and only before the connection finished its handshake, when
no message was sent. A message never carries an address, a token, a code or a response body.

## What only you can check

Namzu was built and tested against stand-ins for Microsoft's services. Never against Microsoft's own.
These need a real work account with a Microsoft 365 Copilot licence: that your organisation allows this app;
that the sign-in window is accepted on your device (some conditional access policies refuse an
embedded window); that the connection headers are accepted by the service; which models run tools
reliably on a basic seat; and how many messages your account allows. Your organisation's acceptable
use rules decide whether using it is allowed at all.

## Tests

Everything runs against two stand-ins on loopback ports. The first is Microsoft's sign-in (`m365-fake-login-server.ts`),
which checks the client, the S256 challenge, the state, the redirect, the scopes and the PKCE
verifier like the real authority, and hands out tokens shaped like the real ones. The second is the chat service (`m365-fake-hub.ts`), a WebSocket
server that plays scripted turns: a streamed reply, a tool block, a throttle, a licence refusal, an empty
reply, a dropped connection. The addresses of both are constants a test can swap, but only for
`127.0.0.1`, `localhost` or `::1`; any other host throws. No test contacts Microsoft.
