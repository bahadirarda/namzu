---
type: Guide
title: Zen and Zen Go
description: Use OpenCode services through Namzu's provider contract with native wire routing, stable conversation attribution, and validated reasoning replay.
resource: packages/providers/zen/src/index.ts
tags: [sdk, provider, opencode, reasoning, streaming]
status: stable
---

# Zen and Zen Go

`@namzu/zen` is an optional model driver. Its `ZenProvider` and
`ZenGoProvider` implement the same `LLMProvider.chatStream` contract as
other Namzu providers, connecting to OpenCode's Zen and Go services.
Install it alongside `@namzu/sdk >=36.0.0` and the
SDK's Zod v4 peer in a Node.js 20+ application.

Both services need an API key from [opencode.ai/zen](https://opencode.ai/zen). The
keyless free path was removed: a missing, blank or `public` `apiKey` throws when the
provider is constructed, `space-bunny-free` is no longer a default, and nothing in Namzu
picks a Zen model on its own. A few catalogue models are priced at zero; they are listed
like any other model and are called with your key. Zen Go is a separate service with its
own key.

```bash
pnpm add @namzu/sdk @namzu/zen zod@^4
```

The driver calls the official AI SDK provider adapters' low-level
`LanguageModelV3.doStream` method. It does not import `ai` or run an AI SDK
agent loop. Namzu owns tool execution, permissions, review, retries,
fallback, compaction, budgets and checkpoints. Transport dependencies are
pinned to `@ai-sdk/provider 3.0.15`, `@ai-sdk/openai 3.0.109`,
`@ai-sdk/openai-compatible 2.0.74`, `@ai-sdk/anthropic 3.0.116` and
`@ai-sdk/google 3.0.121`; these share the V3 contract and retain support for
Namzu's Node.js 20 floor. The installed [provider contract](https://www.npmjs.com/package/@ai-sdk/provider/v/3.0.15)
defines a single generation stream, not tool execution or a kernel.

## Run and continue a conversation

```ts
import { generateSessionId, runAgent } from '@namzu/sdk'
import { ZenProvider } from '@namzu/zen'

const sessionId = generateSessionId()
const provider = new ZenProvider({ apiKey: process.env.OPENCODE_API_KEY, sessionId })
const first = await runAgent({
  provider,
  model: 'glm-5.3-flash',
  sessionId,
  prompt: 'Describe an agent kernel in one paragraph.',
})

const second = await runAgent({
  ...first.identity,
  provider,
  model: 'glm-5.3-flash',
  prompt: [...first.turn.messages, { role: 'user', content: 'Give one example.' }],
})

console.log(second.output)
```

`runAgent` generates
the other missing native identity fields; a host with stored sessions
supplies their actual identities instead. Reusing an ID does not reload
history. Pass the durable messages, as above, or restore them through the
SDK's normal persistence APIs.

`sessionId` is a stable conversation label sent in `x-opencode-session` on every
request. If omitted, the provider generates one once in its constructor. Preserve
it when rebuilding the provider after restart, and create separate provider
instances for independent conversations. This is especially relevant to
Go's conversation-based accounting. The CLI uses the actual Namzu session
across turns, resume, compaction and auxiliary model calls; delegated work
is attributed to its invoking conversation.

## Select a service and model

| Setting | Zen | Zen Go (Go service) |
| --- | --- | --- |
| Constructor | `ZenProvider` | `ZenGoProvider` |
| Registry type | `zen` | `zen-go` |
| Registration | `registerZen()` | `registerZenGo()` |
| Base URL | `https://opencode.ai/zen/v1` | `https://opencode.ai/zen/go/v1` |
| CLI key lookup | `OPENCODE_API_KEY`, then `OPENCODE_ZEN_API_KEY` | `OPENCODE_GO_API_KEY` |
| Default model | `glm-5.3-flash` | `glm-5.3-flash` |

For both constructors an omitted, blank or `public` `apiKey` throws
(`Zen requires an API key.`); a real API key is required. SDK constructors do not read
environment variables or another application's credential store. Registry configs use
`ZenProviderConfig` and `ZenGoProviderConfig` respectively.

The CLI checks the direct key environment variables above first, then
resolves OpenCode's credential store in this order:

1. If `OPENCODE_AUTH_CONTENT` is set, it supplies the complete JSON store.
   An invalid override supplies no credentials and does not fall back to disk.
2. Otherwise, an absolute `XDG_DATA_HOME` selects
   `$XDG_DATA_HOME/opencode/auth.json` exclusively.
3. With no absolute XDG override, Namzu reads
   `~/.local/share/opencode/auth.json` and, on WSL, the paired Windows home's
   corresponding file when available.

`OPENCODE_API_KEY=public` no longer selects anything: `public` is not a key, so the CLI
treats the variable as unset. The first applicable Zen key variable wins.

Only
`type: "api"` entries with usable keys are admitted: `opencode` supplies Zen
and `opencode-go` supplies Go. OAuth entries are not treated as API keys,
and a Zen key is never reused for Go. The credential file is read only;
Namzu does not rewrite or refresh it. An installed OpenCode executable is
not used by the direct provider requests. Installing OpenCode is recommended
for comparing results in its own client; its presence does not grant Namzu
access.

With no usable key, Zen is not offered. The CLI supports `--provider zen` and `--provider zen-go`; its
model picker uses live discovery.

The bundled catalogue still lists the models the pages price at zero (for example
`big-pickle` and the `-free` ids). They carry no special status: each is called with your
key like any other model, and the gateway decides what a key may use.

### Models whose limits are not published yet

models.dev is where context windows and output caps come from, and it lags the
pages: `mimo-v2.6-flash-free` was routed and priced for weeks before it had an
entry. A model that the page routes on a stated wire and prices (or names as
free), that the service serves, and for which models.dev has no entry is
carried with conservative limits (65,536 context, 8,192 output, text input, tool
use on because every routed model is called with tools, no effort
levels) and `limitsVerified: false`. The field is absent on every other model,
so no existing entry changes shape. When models.dev states the limits the entry
uses them and the flag disappears. A model whose price cannot be read is never
carried, and is never priced zero by default; a model the service does not
serve is not carried either. An entry that exists but lacks a limit or modality is treated as models.dev changing shape and stops the run, not as an unpublished model. Tool use is an assumption: a carried model that cannot call tools fails at run time. CLI and Desktop pickers note such a model with
"Limits not published yet". At the time of writing models.dev has caught up for
every routed model, so the bundled snapshot carries no flagged entry; the
runtime refresh produces them when a new model appears first on the page.

The service serves more than the pages document, and the difference is
recorded rather than ignored. Its own `/models` answer advertises a further
free id on Zen, `muse-spark-1.2-contributor-free`, which appears on no page, so
no wire is stated for it and it cannot be routed (`deepseek-v4-flash-free`, named
here before 2026-10-08, is no longer served or documented). It is not bundled, `src/models.review.json` records that decision by
name, and the snapshot generator refuses to report agreement while a served id is
neither carried nor omitted, so this stays a decision rather than a gap nobody
noticed.

An id can also leave the catalogue while the services still serve it, and
`union-alpha` did that on 2026-09-18 in two steps worth telling apart. First
models.dev deleted its entry: the catalogue derives limits, tool support and
modalities from there rather than inventing them, so the id was omitted with
that reason and a note that it returns when the entry does. Hours later the
service stopped serving it and both pages stopped routing it, and the
**omission itself expired** — the stale rule drops an omission once upstream
neither documents nor serves the id, so a record made for a temporary absence
does not outlive the model. That is the other half of the discipline the
`served-but-undocumented` case above shows: a decision recorded here is
re-examined on every turn rather than left standing.

While the absence was temporary the escape hatch was the ordinary one — state
the wire, `new ZenProvider({ apiKey, model: 'union-alpha', protocol:
'messages' })`, as for any id whose protocol the host supplies.

Credential entry types are defined in OpenCode's
[auth module](https://github.com/anomalyco/opencode/blob/16747470f976aca3d362ad730bcd3fe82ecc2c9a/packages/opencode/src/auth/index.ts#L12).

`ZenConfig` accepts `apiKey` (required at run time), `sessionId`, `model`,
`baseURL`, `timeout`, `protocol` and `catalogue` (see
[A catalogue refreshed at run time](#a-catalogue-refreshed-at-run-time)). `timeout` is a positive request timeout
in milliseconds, defaulting to 120,000. `baseURL` permits an HTTP(S)
host-owned proxy and rejects embedded credentials, query strings and
fragments. Model calls receive the SDK's current attribution headers; catalogue
reads do too, and redirects are refused.

| `ZenProtocol` | Native request |
| --- | --- |
| `chat` | `/chat/completions` |
| `responses` | `/responses` |
| `messages` | `/messages` |
| `google` | `/models/{model}:streamGenerateContent?alt=sse` |

The catalogue maps exact service/model pairs to these protocols. Names and
prefixes are not routing heuristics: for example, a family served through
Chat Completions on Zen may use Messages on Go. Pass the wire model ID
without an OpenCode CLI provider prefix. An unknown ID is refused unless
the host supplies `protocol` explicitly; that override does not invent
context limits, pricing or effort support.

`getZenModels('zen' | 'go')` returns supported bundled metadata;
`findZenModel(service, id)` performs exact lookup. `listModels(signal?)`
requests the selected service's `/models` endpoint and intersects its IDs
with that metadata. A live model without a supported entry is not
advertised as ready to use; the live `/models` answer can make the actual selectable
list smaller.

The service's `/models` answer identifies which models are currently served.
The catalogue also needs a validated route for each model it carries. Zen reads
routes from its documentation table. When Go's Endpoints section links to the
console, Namzu reads each model's native protocol and base URL from the Go
`/models` response. Go mirrors that still publish a route table can use that
table. The refresh reports a source error if it cannot read usable Go routes.

Namzu uses the documentation's base-tier token prices where available.
For Go routes from `/models`, the response also provides the display name and
base text rates when the page links to the console for prices. Limits, tool
support, modalities and effort options still come from `models.dev`. The rules
in `src/catalogue/derive.ts` serve both the runtime refresh and the bundled
snapshot generator.

For older Go tables, the client's route override sends `minimax-m3` through Chat
Completions when the page row states the Messages protocol. The page used for
the bundled snapshot omitted route and price rows for `glm-5.1`, `qwen3.6-plus`, `qwen3.7-max`,
`kimi-k2.6`, `minimax-m2.7` and `grok-4.6` although `/models` still serves them,
and omitted the route for `deepseek-v4-flash`. The bundled snapshot records
these IDs as reviewed omissions. A host that has separately verified a wire can still supply
`ZenGoProvider({ apiKey, model, protocol })` for one of them; the CLI does not
offer these IDs.

### A catalogue refreshed at run time

Nothing in this package goes to the network for the catalogue unless a caller
asks: importing it, constructing a provider, `getZenModels` and `findZenModel`
read the bundled snapshot and fetch nothing. A host that wants the roster as
upstream states it today opts in through the `@namzu/zen/catalogue` subpath:

```ts
import { ZenProvider } from '@namzu/zen'
import { fetchZenCatalogue } from '@namzu/zen/catalogue'

const { catalogue, report } = await fetchZenCatalogue({ timeoutMs: 10_000 })
const provider = new ZenProvider({ apiKey: process.env.OPENCODE_API_KEY, catalogue })

// Served by a service, documented on no page: listed, never guessed.
console.log(catalogue.unrouted.zen, report.servedUndocumented)
```

`fetchZenCatalogue` reads the five sources with a deadline per read
(`timeoutMs`, default 15,000), a byte limit per source (`limits`: 1 MiB for each
page and each `/models` answer, 32 MiB for models.dev), redirects refused and an
optional `signal`. It either returns a whole catalogue or rejects with
`ZenCatalogueSourceError`, or with the signal's reason. A source it cannot
read, a page whose route table no longer parses, a hostile endpoint cell, a
model name carrying a control, format or line-separator character (an escape
sequence would reach every terminal that lists the model), a models.dev entry that lost its fields, an effort level the SDK has no
`ReasoningEffort` for, or a roster that fell below 80% of the bundled one on
either service all reject the whole result, so there is no partial list. One
class of oddness degrades row by row: a page row whose package and endpoint
pair names a wire the driver does not speak — a new endpoint family on the
service's own host, an AI SDK package not implemented yet — is split off into
`report.undecided` with the reason, and the rest of the roster is derived as
before, so one new upstream wire does not hold every other model back. A row
whose endpoint names a host other than the service's is still a whole-result
refusal: that shape is tampering, not growth. It
applies the review decisions the snapshot was generated under
(`ZEN_OMITTED_MODELS`, exported from `@namzu/zen/models`) unless given
`omissions`. `buildZenCatalogue(sources)` does the same derivation from texts a
host fetched itself.

The result is plain data. `JSON.stringify` stores it, and `parseZenCatalogue`
re-admits a stored copy with the same strictness, refusing a torn, edited or
other-version document as a whole with `ZenCatalogueFormatError`; a stored name
carrying such a character is refused the same way. A fresh derivation passes
through those same checks before it is returned, so nothing `buildZenCatalogue`
or `fetchZenCatalogue` yields is a catalogue its own stored copy would fail: a
page that routes one id on two rows, or a name longer than 200 characters,
rejects the whole result with `ZenCatalogueSourceError`, and a price cell that
is not a single figure (`$1.2.3`) is read as no price rather than as `NaN`.

`ZenConfig.catalogue` takes the catalogue, or a function returning it (or
`undefined` for the bundled snapshot alone) that is called at every lookup, so a
host can swap in a fresher one for providers it has already built. Every lookup
checks the runtime catalogue first and the bundled snapshot second, for routing,
listing, context windows and effort levels.
`findZenCatalogueModel(catalogue, service, id)` is that lookup on its own.

A runtime catalogue also names, in `unrouted`, each served id it neither
carries nor omits by review. `listModels()` lists such an id as
`<id> (no known wire format)`, with no price, limits or effort levels, and
Calling it without `protocol` fails with
`bad_request` ("no source states its wire format"); with `protocol` set it is
sent on that wire. An id in `unrouted` is not looked up in the bundled
snapshot either, even when the snapshot carries it: the newer sources say the
service still serves it and state no wire, and the snapshot's older entry does
not get to answer for them. The bundled
snapshot alone lists no such ids, as before.

The Namzu CLI refreshes the catalogue this way in the background on every
launch and keeps a last-good copy. See
[The model catalogue refresh](../cli/model-catalogue.md).

### The bundled snapshot

`src/models.ts` is generated and refreshed by hand:

```bash
pnpm --filter @namzu/zen build && node scripts/generate-zen-models.mjs
```

A model the pages document must be either carried in the snapshot or omitted
with a reason in `src/models.review.json`, so a new upstream model in the
snapshot is a decision somebody makes rather than a row that arrives by itself.
An id the service serves and no page documents is in the same position for a
different reason: there is no wire to derive, so it cannot be carried, and it
is reported rather than dropped in silence. `--check` compares instead of
writing. Exit 1 means the snapshot disagrees with upstream or a curation
decision is outstanding; exit 2 means a source was unreachable, no longer has
the shape the rules parse, or the formatter the module is rendered through is
not installed. No CI gate runs it: a gate that read upstream turned `main` red
whenever upstream moved, which is exactly what the runtime refresh now absorbs.
The generator's own tests are hermetic and run in CI as **Zen snapshot
generator tests**.

A route row can also state no wire. The Zen page routes `jev-1.13` and
`jev-1.13-free` on an endpoint whose AI SDK package column carries the dash
that page gives a cell with no value, and a row shaped like that is read rather
than refused — it names a model, an id and an endpoint, which is the page
saying something rather than a row the rules lost. Such a model reaches the
same decision list, because the package column is one of the two halves a route
is made of and no source states the other: `models.dev` carries an entry for
both ids and no package either. Neither is carried, both are omitted by name in
`src/models.review.json`, and the second is also named on the page's free-model
list, which only states a price and does not make a model carried.

The guard is unchanged around that shape, which is what makes reading it
safe: a row that has LOST that column, or carries a marker the page does not
use, is still a page that moved and still stops the derivation. What separates
the two is that one is a statement the page makes and the other is a row the
rules no longer read. The same split covers a row the page states on a wire
this driver does not implement: the pair is named and repeated in
`report.undecided` rather than guessed, the row is not carried, and the
derivation finishes for the rest of the page — a new wire arriving upstream is
a to-do for the next release, not a catalog-wide outage until then.

A snapshot refresh carries the changeset that releases it, its bump read from
the generator's added, removed and changed report: a removal is `major`,
because a carried id stops resolving, and an addition or a repricing is `minor`.

Catalogue-only consumers can import `getZenModels`, `findZenModel`,
`ZEN_OMITTED_MODELS` and the model types from `@namzu/zen/models`, and the
runtime catalogue API from `@namzu/zen/catalogue`. Neither subpath loads the
four native transport adapters; the CLI uses both for provider selection.

The snapshot's `inputPrice` and `outputPrice` are documented USD per million
tokens at the base tier. They are estimates for SDK accounting, not exact
billing. Cache discounts, long-context tiers, subscription allowances,
Go peak/off-peak pricing and promotions can change actual charges. See
the service's current [Zen](https://opencode.ai/docs/zen/) and
[Go](https://opencode.ai/docs/go/) documentation when evaluating cost.

## Controls and message fidelity

The common SDK fields map to the selected wire: text and tools, tool choice,
output token limit, supported sampling controls, JSON output requests and
per-call cancellation. When `maxTokens` is omitted, the driver requests the
known model's advertised output ceiling; for example, the bundled Space Bunny
ceiling is 524,288 tokens. Omitting this wire field can select a smaller service
default, so known ceilings are sent explicitly. For unknown Chat, Responses
and Google models without catalogue metadata, the output field is omitted.
Namzu does not add a 4096-token ceiling. The service still enforces its model
and account limits. Set `maxTokens: 4096` explicitly to keep the earlier
per-call ceiling. SDK turns pass this setting through `maxResponseTokens`.

Messages requires `max_tokens`. With no caller limit, the driver uses the
known catalogue or native model ceiling, respecting both when available.
An unknown Messages model with no known output ceiling requires an explicit
`maxTokens`; configure its catalogue metadata or supply the setting rather than
relying on the native adapter's conservative fallback. On Messages, this is
the total output limit, including manual thinking tokens; a thinking budget
must leave room for an answer within that limit. Reasoning controls are explicit:

| Protocol | Thinking and effort behavior |
| --- | --- |
| `chat` | Sends compatible thinking mode and reasoning effort; refuses thinking token budgets and display selection |
| `responses` | Uses adaptive effort and requests encrypted reasoning for stateless continuation except on Muse Spark, whose gateway cannot round-trip it; refuses manual thinking budgets |
| `messages` | Maps manual/adaptive thinking, effort and parallel tool settings; display selection requires adaptive thinking |
| `google` | Maps thinking budget/level and thought display; refuses a parallel-tool switch |

Known models reject effort values outside their advertised `effortLevels`.
An empty list means no effort selector. The provider can still reject
model-specific combinations; selecting a wire does not promise that every
model supports every setting on it. `repetitionPenalty` is refused;
`topK` requires Messages or Google; frequency/presence penalties are refused
on Messages and Responses. Responses also refuses stop sequences. Sampling
settings that the native adapter would discard for a thinking model are
refused before the request. Messages requires a schema for JSON output.
Explicit ephemeral cache control requires Messages. On Messages, a cache
request places block-level breakpoints — after the static system text, and on
the last message before request-only [step context](step-context.md) — rather
than a request-level `cache_control`, which Anthropic's automatic caching would
put on the changing context at the tail. Adapter
warnings about unsupported settings become failures instead of successful
responses that silently ignore requested behavior.

All Responses function tools explicitly send `strict: false`, preserving their
optional parameters and nested fields. This avoids backends interpreting
omitted strictness as strict generation and rejecting valid Namzu tool
schemas, such as an edit tool with optional `edits`. This also applies to
tools named in `enforceToolInputSchema`: that field is a capability-dependent
hint, and Responses strict generation cannot represent Namzu's general
conditional and optional tool schemas.

The chat-class wires claim `strict: true` only for a schema that would survive
the same subset, which is wider than "sayable" — see
[Strict tool input schemas](strict-tool-schemas.md). `write` requires both of
its fields and keeps the guarantee; `edit` declares optional fields on purpose
and sends `strict: false`. The gateway enforces the subset's structural rules
itself and refuses the whole request when one tool fails, so claiming strict for
`edit` took `write` down with it on `cat-jam-free`. A tool named in
`enforceToolInputSchema` that carries no schema is never claimed either. In
every case the schemas remain unchanged, and Namzu validates tool inputs before
execution.

Tool call IDs remain unchanged. Tool result names are resolved from the
preceding assistant calls, and malformed JSON or orphan results are refused
before transport. Inline image/document bytes become native content, not
text containing base64. Stored attachment references must be resolved by
the SDK before model delivery. Valid persisted `modelOmission` verdicts
skip rejected images while leaving their durable bytes intact.

Rich successful tool results preserve content order on supported native
wires. For Chat Completions, tool messages retain their text and original
call IDs; image bytes become real image parts in a separate, attributed user
content carrier after the entire adjacent tool-result batch. This conversion
changes only the model request, never the durable history, operator messages,
tool receipts or permissions. A carrier identifies its tool and call and says
that its images are tool-supplied data. Valid persisted omission verdicts still
omit rejected images. Text-only histories acquire no extra message.

The pinned OpenAI Compatible adapter serializes rich tool content as JSON
text, so putting an image inside that native tool message does not show pixels
to the model. Moving supported media into a user content carrier is also the
approach in [OpenCode's message conversion](https://github.com/anomalyco/opencode/blob/dev/packages/opencode/src/session/message-v2.ts).
An exact-adapter wire regression checks real `image_url` parts after matching
tool results. The selected model still needs image input support.

Chat tool documents remain explicitly unsupported; Messages accepts PDF
tool documents. Failed text results use native `is_error` on Messages and
an explicit failure marker on the other wires, whose adapters otherwise
serialize error text identically to successful text. Chat image results retain
that failure marker in their tool text while their images remain attributed
data. Failed rich results on the other protocols are refused because the V3
result union cannot retain both rich content and failure status. Document
citation requests, provider-executed tools, tool approval requests and
generated-file outputs are unsupported.

Completed native assistant parts are saved as lossless JSON in the SDK's
opaque `source.replayState`. This retains Anthropic thinking signatures and
redacted blocks, Responses encrypted reasoning, and Google thought
signatures on text/reasoning/tool parts. Reuse requires the exact configured
provider route and fallback index, service, protocol, model, preceding
history, and unchanged durable assistant text, ordered calls and reasoning.
The saved content is also checked for modification. Compacted or changed
history and foreign routes fall back to portable assistant/tool history
without replaying native reasoning metadata.

Native cancellation reaches the request and stream body, and iterator
cleanup cancels the remaining reader. HTTP and streamed errors use Namzu's
provider error classification without retaining credentials or raw provider
response text. Malformed JSON in a streaming frame is a `server` failure
with a fixed diagnostic that omits the frame. Retry and fallback remain
kernel policy.

## Evidence and source snapshot

The implementation uses Namzu's own conversion, replay and lifecycle code
around the official provider adapters. The catalogue is not a pinned snapshot
checked against a fixed revision: `src/models.ts` is generated from
[the Zen page](https://github.com/anomalyco/opencode/blob/dev/packages/web/src/content/docs/zen.mdx)
and [the Go page](https://github.com/anomalyco/opencode/blob/dev/packages/web/src/content/docs/go.mdx)
on OpenCode's default branch, from `https://models.dev/api.json`, and from the
two services' own `/models` answers on `https://opencode.ai`, by
`scripts/generate-zen-models.mjs`, and the same sources are what
`fetchZenCatalogue` reads at run time. The snapshot names the day its roster
last moved; a runtime catalogue carries the moment it was fetched as
`fetchedAt`. For the generator, `NAMZU_ZEN_DOCS_REF` selects another branch for
the two pages and `NAMZU_ZEN_MODELS_BASE` another host for the served rosters;
`fetchZenCatalogue` takes `docsRef`, `modelsDevUrl` and `serviceBase` for the
same purpose.
Automated tests exercise the actual installed adapters with local HTTP/SSE
fixtures: native request bodies, tool continuations, signed metadata replay,
route changes, cancellation, usage and error classification. A full SDK
kernel fixture executes a registered tool and checks its result in the next
model request and the turn's completed answer. These tests do not
establish live account access, inference quality or current billing.

### Turns that disable tools

On the Responses route, `toolChoice: 'none'` is represented by omitting both
the tool definitions and the tool-choice field. This preserves a turn without
available tools for upstream models that accept only automatic tool selection,
including the observed Muse endpoint. It avoids HTTP 400 during the kernel's
budget/time finalization. Existing message/tool-result history is retained.
`required` and named choices are still sent explicitly, so an unsupported
requirement is not silently weakened to automatic selection. Other protocol
routes keep their existing encoding.
