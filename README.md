# Namzu

**The all-in-one agent engine: define the goal, not the plumbing.**

Apps, SDK and infrastructure in one, for running AI agents end to end.

Namzu is an engine you embed in your code or run as an app, not a service you rent. Agents get their abilities from where they run, work until the job is done and pick up where they stopped.

A team lead can give each teammate a Pal with its own computer, split a project into parallel threads, schedule recurring work, and keep credentials in the system vault with every action behind a permission boundary.

![The Namzu terminal app fixes a failing test: it reads the file, edits it, runs npm test and reports that it passes.](.github/assets/terminal.png)

## Quickstart

Try the terminal app (Node.js 22.13 or newer). Two commands get you the screen above:

```sh
npm i -g @namzu/cli
namzu
```

On first run `namzu` asks whether you trust the folder, then asks you to connect a model: press `l` to sign in with a subscription, `k` to paste an API key, or set a provider key in your environment and restart. Then type a task. For one task without a screen: `namzu exec "Fix the failing tests"`.

Desktop app (Windows): download the installer from the [releases page](https://github.com/bahadirarda/namzu/releases/latest).

SDK:

```sh
npm i @namzu/sdk zod
```

```ts
import { ProviderRegistry, runAgent, localMachineCapability } from '@namzu/sdk'

// File, shell and search tools, background jobs, memory, compaction and a
// permission boundary for this machine, in one line.
const machine = localMachineCapability()

// Real model: install a driver (for example @namzu/http), call its register
// function once, and pass its type here. The mock needs no key.
const { provider } = ProviderRegistry.create({ type: 'mock', responseText: 'Done.' })

const { output } = await runAgent({
  provider,
  model: 'mock-model',
  prompt: 'Fix the failing tests.',
  capabilities: [machine],
})
console.log(output) // Done.
await machine.close() // stops any background jobs
```

The mock provider replays the text you give it, so this shows the wiring, not a real task. A bare `runAgent` offers the model no tools; a capability is how the host attaches them.

## For people and teams

**Desktop app** (Windows)
- Projects, each with a project chat that coordinates parallel threads: see which need you, which are working, which are done.
- Pals: AI teammates you create with a name, a purpose, a model and a look. Each Pal can have its own computer, a private desktop in a Docker or Podman container, kept apart from yours, with a live view you can watch. Chatting with a Pal works without it.
- Scheduled tasks, with a review card before they are saved.
- A browser pane the agent can drive, and computer use with a glow overlay while it acts.
- Conversations you can archive or delete; approval cards that preview what an action will do.
- A welcome page on first run, document viewing (Word, Excel, PowerPoint, PDF), voice input, recording, and updates delivered from a signed feed.

**Terminal app** (Windows, macOS, Linux)
- `namzu`: an interactive agent with a full-screen interface, memory, sub-agents and skills.
- `namzu exec`: one task, no screen, JSON output for scripts and CI.
- `namzu acp`: serve your editor over ACP.
- `namzu schedule`: jobs that run with the terminal closed.

## For developers

`@namzu/sdk` is the engine: a TypeScript library. `zod` and the OpenTelemetry API are peer dependencies, and it carries a small set of its own runtime dependencies (document parsing, search, a script sandbox).

- Agents whose abilities come from the host through capabilities; the loop runs until the model is done or a limit stops it.
- Budgets (iterations, time, tokens), checkpoints and `resumeSession`, compaction for long conversations.
- Typed tools with `defineTool`, structured output, memory, skills, hooks and plugins.
- MCP client, A2A, ACP server and an AG-UI adapter (`@namzu/ag-ui`).
- Ten model drivers behind one interface (`@namzu/anthropic`, `openai`, `google`, `bedrock`, `deepseek`, `ollama`, `lmstudio`, `openrouter`, `zen`, `http`), with retry and fallback.
- Evals with error bars (`@namzu/evals`) and OpenTelemetry traces (`@namzu/telemetry`).
- Sub-agents, supervisor, router and pipeline agents; Pals and their message channels as a library.

**How an agent runs.** `runAgent` has no iteration cap or deadline unless you set `maxIterations` or `timeoutMs`, and a default ceiling of 5,000,000 tokens (`tokenBudget`, `0` removes it); near a limit the model is told how much is left. Each run writes a checkpoint and a session log under your Namzu home. A bare `runAgent` offers the model no tools; a capability is how the host attaches them. `localMachineCapability` reads each command and the paths it names, asks about anything that loads code or runs a program it cannot see, and refuses writes outside the working folders. It is a permission boundary, not a sandbox.

## For your infrastructure

- **Sandboxes** (`@namzu/sandbox`): Docker and Kubernetes backends, a Firecracker transport, an egress proxy that adds credentials outside the guest, and a shared conformance suite. Process-level isolation (bubblewrap, Seatbelt) is in the SDK.
- **Pal computers**: the local virtual computer runs on Docker, Podman or Windows `wslc`.
- **A network between machines**: machines on the same network find each other (mDNS), join with a code, and show up in a roster with names, online state and per-session roles. Sessions can send each other mail, and an audit log records it.
- **Credentials in the operating system's vault**: Windows DPAPI, macOS Keychain, Linux Secret Service, with a file fallback.
- **Permissions**: modes, rule layers, folder trust, and the local-machine boundary above.
- **Evals and traces** to measure agents and see what they did.
- **Signed extensions**: manifests signed with ed25519 keys, with a consent step and a plain-words disclosure of the records they keep.
- **Brand packs**: your organisation's name and look in both apps.
- **Signed engine delivery**: Desktop keeps its engine current from a signed feed; the terminal app updates itself.
- **Corporate networks**: proxy and client certificates for model, MCP and web calls.

## Packages

Released from this repository, each with its own version. Everything except the desktop app and the private `@namzu/decision` is on npm.

| Package | What it is |
|---|---|
| `@namzu/sdk` | Engine runtime: agents, tools, capabilities, sessions, compaction |
| `@namzu/cli` | Terminal app |
| `@namzu/desktop` | Desktop app (installer, not on npm) |
| `@namzu/sandbox` | Process and container sandboxes |
| `@namzu/browser`, `@namzu/computer-use`, `@namzu/lsp`, `@namzu/analysis` | Browser, screen control, code navigation, code index |
| `@namzu/evals`, `@namzu/telemetry` | Eval suites, OpenTelemetry export |
| `@namzu/ag-ui`, `@namzu/live`, `@namzu/files` | UI protocol, live sessions, file registry |
| Ten model drivers | One package each under [`packages/providers`](packages/providers) |

## Status

- Desktop is Windows only for now; no macOS or Linux installer yet.
- There is no central admin or single sign-on console and no multi-user server yet; the network is peer to peer on one LAN.
- `@namzu/live` holds voice contracts, not a finished voice agent (Desktop has local voice input).
- `@namzu/decision` is private and not published. `@namzu/analysis` indexes JavaScript and TypeScript only.
- Namzu runs no hosted sandbox service. Sandboxes and computer use are off until you turn them on, and commands run on your machine by default.
- Versions move fast. Pin them.

## License

The SDK and most packages are FSL-1.1-MIT: source available, not an OSI open-source license. You may use, modify and redistribute them except to offer a competing product, and each release becomes MIT after two years. The terminal app (`@namzu/cli`) and the desktop app (`@namzu/desktop`) are MIT. See [LICENSE.md](LICENSE.md).
