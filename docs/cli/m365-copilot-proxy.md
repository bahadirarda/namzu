---
type: Reference
title: Microsoft 365 Copilot through a local proxy
description: How Namzu finds and uses a Microsoft 365 Copilot proxy that you run on your own computer, what it limits, and what each error means.
resource: packages/cli/src/integrations/providers/m365-proxy.ts
tags: [cli, providers, microsoft, local]
status: stable
---

# Microsoft 365 Copilot through a local proxy

Microsoft 365 Copilot has no direct route into Namzu. You can run a separate proxy tool that you set up
and sign in to yourself, with your own work account. Namzu then talks to it on this computer only.

The proxy is your own tool and your own account. Namzu does not make, run, ship or support it. It signs
in to Microsoft the way Microsoft's own web Copilot app does and speaks a chat protocol Microsoft has not
documented; it turns that into an OpenAI-style server on `127.0.0.1`. Microsoft has not approved this
route, it can stop working or limit your account, and your organisation's rules still apply. Check them
first.

Namzu never sees or stores your Microsoft sign-in, never starts the proxy and never reads its files. It
never talks to a Microsoft address itself.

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
| `providers.m365copilot.leanTools` | Offer at most eight tools. Default on. Turn it off only if you accept that long toolsets often make Microsoft end a reply with nothing. |

## What the row does

- Models come from the proxy's `/v1/models`. If that cannot be read, a short built-in list is used.
- The window is set to 200,000 tokens and one reply to 3,000 tokens, below what the proxy advertises,
  because one reply is capped near 11-12 thousand characters and a conversation at 600 messages. These are
  estimates, not measurements.
- Tools are sent as ordinary tools; the proxy converts them. At most eight are offered, with the shell,
  reading, searching and editing tools first, and one call at a time, because only the first call in a
  reply runs.
- Streaming works; token usage is not counted for this row.
- The proxy's own limits are not worked around: replies can lose some words silently, and an account has
  an hourly throttle and a daily allowance.

## Errors

The proxy answers with HTTP 422 and one of four codes. Namzu shows a sentence and never retries on its
own, because retrying a throttle extends it.

| Code | What you read |
| --- | --- |
| `m365_throttled`, `m365_throttle_hold` | Microsoft is slowing this account down. Wait about an hour before sending more. |
| `m365_not_served` | Your account does not include this model, or its Copilot credits are used up. |
| `m365_turn_rejected` | Microsoft refused this message. Try rephrasing it, or start a new conversation. |
| `m365_disengaged` | Microsoft ended the reply without an answer. This often happens when too many tools are offered. |
| 401 `invalid_api_key` | The proxy asked for its key. Paste the key you started it with. |
| 401 `authentication_required` | The proxy needs you to sign in to Microsoft again. Do that in the proxy, not in Namzu. |

No proxy running reads "No Microsoft 365 proxy is running on this computer. Start it, then try again."
