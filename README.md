<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.png">
    <img src=".github/assets/banner.png" alt="Namzu: the all-in-one agent engine. Desktop app, terminal app and SDK. One engine." width="1280">
  </picture>
</p>

**Define the goal, not the plumbing.** Apps, SDK and infrastructure in one, for running AI agents end to end.

Namzu is an engine you embed in your code or run as an app. Agents get their abilities from where they run, work until the job is done and pick up where they stopped.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/hero-light.png">
    <img src=".github/assets/hero.png" alt="The Namzu Desktop app showing a project chat with three parallel threads, with the terminal app fixing a failing test in front of it." width="1200">
  </picture>
</p>

## What you get

| Desktop app | Terminal app | SDK |
|---|---|---|
| Projects, parallel threads, Pals and scheduled tasks in one window. | The same engine in your terminal, for chat, one-off tasks and scripts. | A TypeScript library to build your own agents. |
| [Download the installer](https://github.com/bahadirarda/namzu/releases) (Windows) | `npm i -g @namzu/cli` | `npm i @namzu/sdk zod` |

A team lead can give each teammate a Pal with its own computer, split a project into parallel threads, schedule recurring work, and keep credentials in the system vault with every action behind a permission boundary.

## Quickstart

**Desktop app** (Windows): download the installer from the [releases page](https://github.com/bahadirarda/namzu/releases), run it and connect a model on the welcome page.

**Terminal app** (Node.js 22.13 or newer):

```sh
npm i -g @namzu/cli
namzu
```

On first run `namzu` asks whether you trust the folder, then asks you to connect a model: press `l` to sign in with a subscription, `k` to paste an API key, or set a provider key in your environment and restart. Then type a task. For one task without a screen: `namzu exec "Fix the failing tests"`.

**SDK:** `npm i @namzu/sdk zod`

```ts
import { ProviderRegistry, runAgent, localMachineCapability } from '@namzu/sdk'

const machine = localMachineCapability() // file, shell and search tools, memory
const { provider } = ProviderRegistry.create({ type: 'mock', responseText: 'Done.' })

const { output } = await runAgent({
  provider, model: 'mock-model', prompt: 'Fix the failing tests.',
  capabilities: [machine],
})
console.log(output) // Done.
await machine.close() // stops any background jobs
```

The mock provider replays the text you give it, so this shows the wiring, not a real task. For a real model, install a driver (for example `@namzu/http`) and call its register function once. A bare `runAgent` offers the model no tools; a capability is how the host attaches them.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/pals-light.png">
    <img src=".github/assets/pals.png" alt="The live view of a Pal's own computer in Namzu Desktop, showing a spreadsheet and a bar chart it made." width="1200">
  </picture>
  <br>
  <sub><b>Pals</b>: a teammate with its own private computer, watched live.</sub>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/scheduled-light.png">
    <img src=".github/assets/scheduled.png" alt="The Scheduled tasks page in Namzu Desktop with six active tasks, each with next run time, a Run now button and a switch." width="1200">
  </picture>
  <br>
  <sub><b>Scheduled tasks</b>: work that repeats, reviewed before it is saved.</sub>
</p>

Give a project a goal and its chat splits the work into parallel threads, so you see which need you, which are working and which are done. A Pal is an AI teammate with a name, a purpose, a model and a look; its own computer is a private desktop in a Docker or Podman container, kept apart from yours, and chatting with a Pal works without it. For scheduled tasks you can run one now whenever you like.

Desktop also has a browser pane the agent can drive, computer use with a glow overlay while it acts, approval cards that preview what an action will do, document viewing (Word, Excel, PowerPoint, PDF), voice input and recording. Conversations can be archived or deleted. Updates come from a signed feed.

The terminal app runs on Windows, macOS and Linux: `namzu` (full-screen agent with memory, sub-agents and skills), `namzu exec` (one task, JSON output for scripts and CI), `namzu acp` (serve your editor over ACP) and `namzu schedule` (jobs that run with the terminal closed).

<details>
<summary><b>For developers</b></summary>

`@namzu/sdk` is the engine: a TypeScript library. `zod` and the OpenTelemetry API are peer dependencies, and it carries a small set of its own runtime dependencies (document parsing, search, a script sandbox).

- Agents whose abilities come from the host through capabilities; the loop runs until the model is done or a limit stops it.
- Budgets (iterations, time, tokens), checkpoints and `resumeSession`, compaction for long conversations.
- Typed tools with `defineTool`, structured output, memory, skills, hooks and plugins.
- MCP client, A2A, ACP server and an AG-UI adapter (`@namzu/ag-ui`).
- Ten model drivers behind one interface (`@namzu/anthropic`, `openai`, `google`, `bedrock`, `deepseek`, `ollama`, `lmstudio`, `openrouter`, `zen`, `http`), with retry and fallback.
- Evals with error bars (`@namzu/evals`) and OpenTelemetry traces (`@namzu/telemetry`).
- Sub-agents, supervisor, router and pipeline agents; Pals and their message channels as a library.

**How an agent runs.** `runAgent` has no iteration cap or deadline unless you set `maxIterations` or `timeoutMs`, and a default ceiling of 5,000,000 tokens (`tokenBudget`, `0` removes it); near a limit the model is told how much is left. Each run writes a checkpoint and a session log under your Namzu home. A bare `runAgent` offers the model no tools; a capability is how the host attaches them. `localMachineCapability` reads each command and the paths it names, asks about anything that loads code or runs a program it cannot see, and refuses writes outside the working folders. It is a permission boundary, not a sandbox.

</details>

<details>
<summary><b>For your infrastructure</b></summary>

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

</details>

<details>
<summary><b>Packages</b></summary>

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

</details>

## Status

- Desktop is Windows only for now; no macOS or Linux installer yet.
- There is no central admin or single sign-on console and no multi-user server yet; the network is peer to peer on one LAN.
- `@namzu/live` holds voice contracts, not a finished voice agent (Desktop has local voice input).
- `@namzu/decision` is private and not published. `@namzu/analysis` indexes JavaScript and TypeScript only.
- Namzu runs no hosted sandbox service. Sandboxes and computer use are off until you turn them on, and commands run on your machine by default.
- Versions move fast. Pin them.

## License

The SDK and most packages are FSL-1.1-MIT: source available, not an OSI open-source license. You may use, modify and redistribute them except to offer a competing product, and each release becomes MIT after two years. The terminal app (`@namzu/cli`) and the desktop app (`@namzu/desktop`) are MIT. See [LICENSE.md](LICENSE.md).
