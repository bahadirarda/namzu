# Namzu

An operating system for AI agents.

**Define the goal, not the plumbing: an agent gets its abilities from where it runs, works until the job is done, and picks up where it stopped.**

Namzu is three layers in one repository: a TypeScript kernel that runs agents, the infrastructure around it (model drivers, sandboxes, browser and screen control, evals, traces), and two apps built on top. Like an operating system, the kernel gives a program what its host declares: the host attaches the tools, instructions and guardrails, and the agent runs its own loop (model call, tool calls, repeat) inside budgets for iterations, tokens and time. Each run writes a checkpoint, so a stopped run resumes instead of starting over.

![The Namzu terminal app fixing a failing test: it reads the file, edits it, runs the tests and reports](.github/assets/terminal.png)

## Quickstart

Terminal app (Node.js 22.13 or newer):

```sh
npm i -g @namzu/cli
namzu
```

On first run `namzu` asks whether you trust the folder, then asks you to connect a model: press `l` to sign in with a subscription, `k` to paste an API key, or set a provider key in your environment and restart. Then type a task. For one task without a screen: `namzu exec "Fix the failing tests"`.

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

The mock provider replays the text you give it, so this shows the wiring, not a real task. A bare `runAgent` offers the model no tools; a capability is how the host attaches them. `localMachineCapability` refuses file changes outside the working directory, refuses destructive shell commands, and sends installs, network tools (`curl`, `ssh`, `git push`), inline code (`python -c`, `node -e`) and other commands it cannot classify to an `ask` callback (refused when there is none). It reads command lines; a script the agent runs can still do what its code does, so it is not an OS sandbox.

## What's inside

| Layer | What it does | Packages |
|---|---|---|
| Kernel | Runs agents: loop, budgets, sessions, checkpoints, tools, capabilities, MCP, A2A and ACP bridges | `@namzu/sdk` |
| Model drivers | One provider interface; hosted services, local servers and a generic HTTP driver | Ten packages under [`packages/providers`](packages/providers) |
| Execution | Where tools run: process-level and container sandboxes, a native helper in Rust | `@namzu/sandbox`, `crates/` |
| Senses | Browser, screen and keyboard control, code navigation, a code index | `@namzu/browser`, `@namzu/computer-use`, `@namzu/lsp`, `@namzu/analysis` |
| Quality and visibility | Eval suites with error bars, OpenTelemetry traces | `@namzu/evals`, `@namzu/telemetry` |
| Interfaces | AG-UI protocol adapter, live sessions, file registry | `@namzu/ag-ui`, `@namzu/live`, `@namzu/files` |
| Apps | A terminal agent and a desktop app | `@namzu/cli`, `@namzu/desktop` |

## How an agent runs

- **Until the work is done.** The loop continues until the model answers without a tool call or a limit stops it. Making the same invalid tool call repeatedly ends the turn with a plain error.
- **Inside budgets.** `runAgent` has no iteration cap and no deadline unless you set `maxIterations` or `timeoutMs`, and a ceiling of 5,000,000 tokens across all model calls (`tokenBudget`, `0` removes it). Near a limit the model is told how much is left. The terminal app has no such cap by default; set `limits.*` in its config, or `--max-budget-usd` on `namzu exec`.
- **Picks up where it stopped.** Every `runAgent` run writes a checkpoint, a lease and a session log under your Namzu home, and `resumeSession` reloads them with elapsed time carried over. In the terminal app, `-c` continues the latest conversation in a folder and `-r` picks one.
- **Hosts decide the abilities.** Tools, instructions and guardrails come from capabilities the host attaches. The terminal app ships with file, shell, search, web, memory and sub-agent tools already on; `localMachineCapability` is the SDK's equivalent for your own host.
- **Long sessions stay in the window.** The terminal app and `localMachineCapability` compact context as a conversation nears the model's window; background jobs are owned by the session, so they outlive a turn.

## Apps

**Terminal.** `namzu` opens an interactive session; `namzu exec` runs one task and exits; `namzu acp` serves editors over ACP; `namzu schedule` runs jobs while the terminal is closed. Windows, macOS and Linux.

**Desktop.** A windowed app on the same kernel, with sessions, a browser pane and computer use. Windows (x64): get the installer from the [releases page](https://github.com/bahadirarda/namzu/releases/tag/desktop-latest).

## Packages

Released from this repository, each with its own version. Everything except the desktop app is on npm.

| Package | What it is |
|---|---|
| `@namzu/sdk` | Kernel runtime: agents, tools, capabilities, sessions, compaction |
| `@namzu/cli` | Terminal app |
| `@namzu/desktop` | Desktop app (installer, not on npm) |
| `@namzu/sandbox` | Process and container sandboxes |
| `@namzu/browser`, `@namzu/computer-use`, `@namzu/lsp`, `@namzu/analysis` | Browser, screen control, code navigation, code index |
| `@namzu/evals`, `@namzu/telemetry` | Eval suites, OpenTelemetry export |
| `@namzu/ag-ui`, `@namzu/live`, `@namzu/files` | UI protocol, live sessions, file registry |
| Ten model drivers | One package each under [`packages/providers`](packages/providers) |

## Status

- The desktop app is Windows-only for now; no macOS or Linux installer yet.
- `@namzu/live` holds voice contracts, not a finished voice agent.
- `@namzu/decision` is private and not published.
- `@namzu/analysis` indexes JavaScript and TypeScript only.
- Namzu runs no hosted sandbox service. Sandboxes and computer use are off until you turn them on, and commands run on your machine by default.
- Versions move fast. Pin them.

## License

The SDK and most packages are FSL-1.1-MIT: source available, not an OSI open-source license. You may use, modify and redistribute them except to offer a competing product, and each release becomes MIT after two years. The terminal app (`@namzu/cli`) and the desktop app (`@namzu/desktop`) are MIT. See [LICENSE.md](LICENSE.md).
