<!-- okf
type: Reference
title: "@namzu/zen"
description: Zen and Zen Go model drivers for the Namzu kernel, with native protocol routing and conversation attribution.
tags: [readme, package, provider, opencode]
status: stable
-->

# @namzu/zen

Zen and Zen Go model drivers for [Namzu](https://github.com/bahadirarda/namzu),
connecting to OpenCode's Zen and Go services.
Both implement the SDK's existing `LLMProvider` interface. Namzu continues to
own the agent loop, tools, permissions, budgets, retries, persistence and
delegation.

Both services need an API key from [opencode.ai/zen](https://opencode.ai/zen).
The keyless free path was removed: a missing, blank or `public` `apiKey` now
throws when the provider is constructed. A few models in the catalogue are priced
at zero; they are listed like any other model and are called with your key.

```bash
pnpm add @namzu/sdk @namzu/zen zod@^4
```

Requires Node.js 20+ and `@namzu/sdk >=36.0.0`; the example below uses the
`turn` field `runAgent` returns from `@namzu/sdk` 44 on (earlier versions call
it `run`). The optional package uses the
official AI SDK provider adapters directly through `LanguageModelV3.doStream`;
it does not depend on the `ai` orchestration package or another Namzu provider.

```ts
import { generateSessionId, runAgent } from '@namzu/sdk'
import { ZenProvider } from '@namzu/zen'

const sessionId = generateSessionId()
const provider = new ZenProvider({ apiKey: process.env.OPENCODE_API_KEY, sessionId })
const { output, turn, identity } = await runAgent({
  provider,
  model: 'glm-5.3-flash',
  sessionId,
  prompt: 'Explain what an agent kernel does.',
  maxIterations: 4,
})

console.log(output)
console.log(turn.stopReason)
console.log(identity)
```

For Go, use `ZenGoProvider` with its own API key.
SDK constructors do not read environment variables or credential files;
that lookup belongs to the application or CLI.
Keep one provider instance per conversation, and reuse its `sessionId`
after restart. The CLI passes the actual Namzu conversation ID, including
across resume and compaction.

## Service and protocol selection

| Service | Registry type | Default base URL | CLI environment |
| --- | --- | --- | --- |
| Zen | `zen` | `https://opencode.ai/zen/v1` | `OPENCODE_API_KEY`, then `OPENCODE_ZEN_API_KEY` |
| Zen Go (Go service) | `zen-go` | `https://opencode.ai/zen/go/v1` | `OPENCODE_GO_API_KEY` |

Both services default to `glm-5.3-flash`. Routes are selected from the exact service
and model ID: `chat` uses Chat Completions, `responses` uses Responses,
`messages` uses Anthropic Messages, and `google` uses streaming
`generateContent`. The same model family can use different wires on Zen
and Go. Unknown IDs require an explicit `protocol` configuration; model
names are never used to guess a wire format. A protocol override does not grant access to paid or unknown models.

A missing, blank or `public` `apiKey` is refused. The CLI
uses the environment variables above first, then reads OpenCode API-key
entries from `OPENCODE_AUTH_CONTENT` when set, otherwise from
`$XDG_DATA_HOME/opencode/auth.json` for an absolute XDG path or
`~/.local/share/opencode/auth.json`. Without an absolute XDG override, WSL
can also reuse the paired Windows home's file. It maps `opencode` to Zen and
`opencode-go` to Go separately, ignores OAuth entries, and never changes the
owner's file.

`ZenConfig` accepts `apiKey`, `sessionId`, `model`, `baseURL`, `timeout`
and `protocol`. `apiKey` is required at run time for both services.
Timeout defaults to 120,000 milliseconds. A missing
`sessionId` generates an ID once per instance. Every request carries
`x-opencode-session` plus Namzu's current attribution headers.

Registry-based applications call `registerZen()` and/or
`registerZenGo()` once, then use `ProviderRegistry.create()` with the
corresponding discriminated config. The package also exports
`getZenModels(service)`, `findZenModel(service, id)`,
`ZEN_BASE_URL`, `ZEN_GO_BASE_URL`, and `ZEN_CAPABILITIES`.
The `@namzu/zen/models` subpath exposes the catalogue functions and model
types without loading the native transport adapters.

## History, controls and limits

Text, ordinary tools, inline images and documents use the SDK message
contract. Signed reasoning, encrypted Responses items and Gemini thought
signatures retain native ordering in versioned replay state, except that Muse
Spark Responses requests do not ask for encrypted reasoning and do not replay
its native reasoning items: the gateway cannot round-trip that ciphertext.
Replay requires
the original configured route, service, protocol, model, history prefix,
and unchanged durable assistant text, calls and reasoning. A changed route
or compacted history uses portable text/tool history without foreign native
reasoning.

Unsupported controls and histories are refused. In particular, unresolved
stored attachments must be materialized first, document citation requests
are unsupported, Chat Completions cannot carry rich tool results, and a
failed rich tool result cannot preserve both visual content and failure
status through this adapter API. Messages tool documents must be PDFs.
Images explicitly marked with a valid durable `modelOmission` are omitted.
Failed text results retain a native error flag on Messages and an explicit
failure marker on the other wires.
Provider-executed tools and generated-file output are unsupported.

Reasoning effort levels come from the selected model's catalogue entry;
an empty list means no selectable effort control. Thinking and sampling
controls also depend on the wire. See the [SDK guide](../../../docs/sdk/zen.md)
for configuration and refusal details.

`listModels(signal?)` intersects the live service catalogue with supported
models. A model the page
routes and prices but models.dev has not described yet is listed with
conservative limits and `limitsVerified: false`; the field is absent otherwise.
Static limits and USD-per-million-token prices are derived from the
services' own documentation pages, models.dev and the services' `/models`
answers, and are estimates rather than invoices: context tiers, caches, Go
peak/off-peak rates, subscription allowances and promotions can change the
effective charge.

The package ships a bundled snapshot of that catalogue and never reaches the
network for it on its own. A host that wants a fresher roster opts in:

```ts
import { ZenProvider } from '@namzu/zen'
import { fetchZenCatalogue } from '@namzu/zen/catalogue'

const { catalogue, report } = await fetchZenCatalogue({ timeoutMs: 10_000 })
const provider = new ZenProvider({ apiKey: process.env.OPENCODE_API_KEY, catalogue })
console.log(report.servedUndocumented)
```

`fetchZenCatalogue` reads the five sources with per-source deadlines and byte
limits, applies the same rules the snapshot is generated with, and either
returns a whole catalogue or rejects — never a partial list. A runtime
catalogue takes precedence over the bundled snapshot; an id the service serves
with no known wire is listed as `<id> (no known wire format)` and is callable
only with an explicit `protocol`. `parseZenCatalogue` re-admits a stored copy
with the same strictness. The Namzu CLI refreshes it this way in the
background on every launch. The bundled snapshot is regenerated by hand with
`scripts/generate-zen-models.mjs`.

Tests use the real provider adapters with local HTTP/SSE fixtures, including
tool continuations, signatures, cancellation and error classification.
An SDK kernel test executes a registered tool and feeds its result into the
next model request before completing the turn.
Live checks of the free path were retired with it; the historical notes are in the
package changelog.

FSL-1.1-MIT, converting to MIT two years after each release.
