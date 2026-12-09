---
type: Reference
title: Microsoft 365 Copilot through a local proxy
description: How Namzu finds and uses a Microsoft 365 Copilot proxy that you run on your own computer, what it limits, and what each error means.
resource: packages/cli/src/integrations/providers/m365-proxy.ts
tags: [cli, providers, microsoft, local]
status: stable
---

# Microsoft 365 Copilot through a local proxy

The provider row is called "Microsoft 365 Copilot". Namzu can also [sign in itself](m365-copilot.md); this
page is the other way in, and it is unchanged. You can run a separate proxy tool that you set up
and sign in to yourself, with your own work account. Namzu then talks to it on this computer only.
An address you name (`NAMZU_M365_PROXY_URL` or `providers.m365copilot.baseUrl`) always means the proxy. A proxy that was only found on the usual ports gives way to Namzu's own sign-in once you have signed in.

The proxy is your own tool and your own account. Namzu does not make, run, ship or support it. It signs
in to Microsoft the way Microsoft 365 Copilot's own web app does and speaks a chat protocol Microsoft has not
documented; it turns that into an OpenAI-style server on `127.0.0.1`. Microsoft has not approved this
route, it can stop working or limit your account, and your organisation's rules still apply. Check them
first.

Through the proxy, Namzu never sees or stores your Microsoft sign-in, never starts the proxy and never reads its
files, and never talks to a Microsoft address itself. (Its own sign-in, on the other page, is separate.)

## How Namzu finds the proxy

First hit wins:

1. `NAMZU_M365_PROXY_URL`.
2. `providers.m365copilot.baseUrl` in your own settings file.
3. A check of `http://127.0.0.1:4141/health` and `http://127.0.0.1:4143/health`, the two ports the proxy
   documents. The check sends no key and never leaves this computer.

Only `127.0.0.1`, `::1` and `localhost` are accepted. Any other host is refused with "Namzu only talks to
a Microsoft 365 proxy on this computer." Project settings cannot set this address. Finding a proxy means
something answered; it does not mean you are signed in. If you need another host, add the proxy as a
[named custom endpoint](model-profiles.md#named-custom-endpoints) instead.

If you started the proxy with a key (`M365_PROXY_KEY`), put the same value in `NAMZU_M365_PROXY_KEY`. It
is sent as `Authorization: Bearer`. A key on its own does not make the row appear.

A custom endpoint that already points at the proxy keeps working unchanged.

## Settings

| Setting | Meaning |
| --- | --- |
| `providers.m365copilot.baseUrl` | Address of the proxy, on this computer only. Default: look for it. |
| `providers.m365copilot.leanTools` | Offer a short toolset: at most eight tools through a proxy, six over Namzu's own sign-in. Default on. Turn it off only if you accept that long toolsets often make Microsoft end a reply with nothing. |
| `providers.m365copilot.nudge` | Over Namzu's own sign-in only: one gentle follow-up when a reply says it cannot use the tools. Default on. See [Microsoft 365 Copilot](m365-copilot.md#tools). |

## What the row does

- Models come from the proxy's `/v1/models`, asked with the proxy key when one is set. If that cannot be
  read, a short built-in list is used; a 401 there says to paste the key (or to sign in again in the
  proxy). Neither proxy says which models can use tools, so Namzu does not mark any model as chat only.
- The window is set to 200,000 tokens and one reply to 3,000 tokens, below what the proxy advertises,
  because one reply is capped near 11-12 thousand characters and a conversation at 600 messages. These are
  estimates, not measurements.
- Tools are emulated by the proxy: Namzu sends ordinary tools and the proxy converts them to and from
  text. The proxy handles about eight well, so Namzu offers at most eight, with the shell, reading,
  searching and editing tools first, and one call at a time, because only the first call in a reply runs.
- Before a conversation reaches 550 messages, Namzu starts a fresh conversation upstream from a recent
  user message, so the service's own limit of 600 is never hit. Your Namzu session keeps every message.
- A reply the service cuts at its length cap is continued once with a short request; a second cut is left
  to the usual continue path.
- Streaming works; token usage is not counted for this row.
- The proxy's own limits are not worked around: replies can lose some words silently, and an account has
  an hourly throttle and a daily allowance.

## Errors

Namzu shows a sentence and never retries on its own, because retrying a throttle extends it.

| Code (status) | What you read |
| --- | --- |
| `m365_throttled`, `m365_throttle_hold` (429) | Microsoft is slowing this account down. Wait about an hour before sending more. |
| `m365_turn_budget` (429) | The proxy did not send this message, to keep Microsoft from slowing this account down. |
| `m365_not_served` (422) | Your account does not include this model, or its Microsoft 365 Copilot credits are used up. |
| `m365_turn_rejected` (422) | Microsoft refused this message. Try rephrasing it, or start a new conversation. |
| `m365_disengaged` (422) | Microsoft ended the reply without an answer. This often happens when too many tools are offered. |
| `m365_invalid_request` (400) | Microsoft refused this request as not valid. Try rephrasing it, or start a new conversation. |
| `context_length_exceeded` (400) | This conversation is too long. Compact it or start a new conversation. |
| `model_not_found` (400) | Microsoft 365 Copilot does not offer this model now. Pick another model from the list. |
| `invalid_api_key` (401) | The proxy did not accept its key. Paste the key you started it with. |
| `authentication_required` (401) | The proxy needs you to sign in to Microsoft again. Do that in the proxy, not in Namzu. |

No proxy running reads "No Microsoft 365 proxy is running on this computer. Start it, then try again."
In Desktop, Settings > Models shows the row as Found, Not found or Needs its key, with Check again.
