<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.webp">
    <img src=".github/assets/banner.webp" alt="Namzu. The all-in-one agent engine. Define the goal, not the plumbing." width="100%">
  </picture>
</p>

<p align="center">
  Apps, SDK and infrastructure in one, for running AI agents end to end.
</p>

<p align="center">
  <a href="https://github.com/bahadirarda/namzu/releases/latest"><strong>Download Desktop for Windows</strong></a>
  &nbsp; · &nbsp; <a href="#terminal-app">Terminal app</a>
  &nbsp; · &nbsp; <a href="#typescript-sdk">TypeScript SDK</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/hero-light.webp">
    <img src=".github/assets/hero.webp" alt="Namzu Desktop shows Mira’s live computer with an invitation to the observatory’s open night. The Star party project is in the sidebar." width="100%">
  </picture>
  <br>
  <sub><b>Namzu Desktop</b> · Watch Mira, an AI teammate, design Friday’s invitation on her own computer.</sub>
</p>

## What you get

### Pals

A Pal is an AI teammate with a name, a purpose and a model. Chat right away or give your Pal a private computer and watch it work live.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/pals-light.webp">
  <img src=".github/assets/pals.webp" alt="Mira adds “Telescopes provided” to the invitation. Her profile shows her connected computer and a preview of the poster." width="100%">
</picture>

### Projects and parallel threads

Give a project a goal. Namzu runs independent tasks in parallel and brings the results back to one chat. See what’s done and what needs you.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/projects-light.webp">
  <img src=".github/assets/projects.webp" alt="The Star party project has confirmed 32 guests and four telescopes. A third thread is still checking cloud cover." width="100%">
</picture>

### Scheduled tasks

Ask Namzu to count guests every afternoon. Review the schedule before saving it. You can pause a task or run it early.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/scheduled-light.webp">
  <img src=".github/assets/scheduled.webp" alt="Four active tasks with their next run times, Run now buttons and switches for pausing each task." width="100%">
</picture>

#### When a task runs, and when it does not

- **Namzu closed.** The desktop app runs your tasks while it is open. To run them while it is closed, say yes when the app asks about the background service, turn it on under Settings, or run `namzu schedule service install`. The terminal app runs no tasks without that service.
- **Computer asleep or off.** Nothing runs, and nothing wakes it. When it is back, a task that missed its time runs once if that was within the last seven days; older times are recorded as missed. While a run is working, Namzu keeps the computer from idle sleep, but closing a laptop lid still puts it to sleep.
- **Sign-ins.** A run needs a working sign-in for its model: sign in in the app or with `namzu auth login`. The service does not see a key that is set only in your shell; put it in `schedule/daemon.env` in the Namzu folder. A scheduled run that cannot sign in says so and is tried again after 5, 15 and 30 minutes.
- **Held back.** A task does not run while it is paused, while it waits for you to confirm it (also when its folder's settings changed, or its file was changed outside Namzu), or while its last run is still going. Five failures in a row switch it off.
- **Approvals.** A step that needs your approval waits for you. Unanswered for two hours, or at the task's next time if that comes first, it is declined and the run goes on without it.

### The same engine in your terminal and your code

Run `namzu` in a folder for an interactive agent in a full-screen terminal UI, and use `namzu exec "..."` for a one-shot run in scripts and CI. Or call `runAgent` from your app.

<picture>
  <source media="(prefers-color-scheme: light)" srcset=".github/assets/terminal-sdk-light.webp">
  <img src=".github/assets/terminal-sdk.webp" alt="The interactive terminal app and the TypeScript SDK both summarize guests.csv. In the terminal the agent searches and reads the file, then answers 32 confirmed, eight seats left and eight first-time visitors." width="100%">
</picture>

## Quickstart

### Desktop app

[Install Namzu for Windows](https://github.com/bahadirarda/namzu/releases/latest) and connect a model on the welcome page. Choose **Create your first Pal** or click **+** beside **Projects** to start a project.

### Terminal app

Use `node` 22.13 or newer. Run these commands in a folder you trust.

```sh
npm i -g @namzu/cli
namzu
```

When prompted, press `l` to sign in or `k` to enter an API key. Then type a task.

Save [guests.csv](.github/assets/guests.csv) in that folder. In your shell, run `namzu exec "Summarize guests.csv"`.

### TypeScript SDK

```sh
npm i @namzu/sdk @namzu/http
```

Set `MODEL_URL` to your Chat Completions base URL, `MODEL_ID` to a model that supports tools and `MODEL_KEY` to your API key. Run this example alongside [guests.csv](.github/assets/guests.csv).

```ts
import { HttpProvider } from '@namzu/http'
import {
  BashTool,
  EditTool,
  GlobTool,
  GrepTool,
  ReadFileTool,
  WebFetchTool,
  WriteFileTool,
  runAgent,
  toolset,
} from '@namzu/sdk'

const provider = new HttpProvider({
  baseURL: process.env.MODEL_URL!,
  apiKey: process.env.MODEL_KEY!,
})
const model = process.env.MODEL_ID!

const tools = toolset('my-tools', [
  ReadFileTool, // read files
  GlobTool, // find files by name
  GrepTool, // search inside files
  WriteFileTool, // create or replace a file
  EditTool, // change part of a file
  BashTool, // run shell commands
  WebFetchTool, // read a web page
])

const { output } = await runAgent({
  provider,
  model,
  prompt: 'Summarize guests.csv',
  toolsets: [tools],
})
console.log(output)
```

These tools run unreviewed unless the host adds a permission check. `localMachineCapability()` bundles the same tools with a permission boundary, background jobs, memory and compaction in one line. Use a sandbox for isolation.

<details>
<summary><b>For developers</b></summary>

- Define typed tools with `defineTool`, request structured output and extend agents with skills, hooks and plugins.
- Set `maxIterations`, `timeoutMs` or `tokenBudget` to limit a run. Resume from a checkpoint with `resumeSession`. Compaction keeps long conversations going.
- Coordinate sub-agents with a supervisor, router or pipeline. Use Pals and their message channels directly from the SDK.
- Choose from [ten model drivers](packages/providers) with retry and fallback. Connect tools over MCP, agents over A2A and editors over ACP.
- Use `namzu exec --json` in scripts, `namzu acp` for an editor and `namzu schedule` for jobs that run with the terminal closed.

</details>

<details>
<summary><b>For your infrastructure</b></summary>

- Control access with folder trust, permission rules and approval previews. Credentials use the system vault with a file fallback.
- Run agents in process or container sandboxes. An egress proxy can add credentials outside the guest.
- Pair machines on the same local network with a code. Assign session roles and audit messages between sessions.
- Measure agents with evals and traces. Sign extensions and use brand packs to customize both apps.
- Configure proxies and client certificates for model, MCP and web calls.

</details>

<details>
<summary><b>Packages</b></summary>

| Package | Purpose |
|---|---|
| [`@namzu/desktop`](packages/desktop) | Desktop app, distributed as an installer |
| [`@namzu/cli`](packages/cli) | Terminal app |
| [`@namzu/sdk`](packages/sdk) | Agents, tools, capabilities and sessions |
| [Model drivers](packages/providers) | Ten drivers behind one interface |
| `@namzu/browser`, `@namzu/computer-use` | Browser and screen control |
| `@namzu/lsp`, `@namzu/analysis` | Code navigation and indexing |
| `@namzu/files`, `@namzu/live`, `@namzu/ag-ui` | File registry, live sessions and AG-UI adapter |
| `@namzu/sandbox` | Process and container isolation |
| `@namzu/evals`, `@namzu/telemetry` | Evaluation suites and tracing |

</details>

## Status

- Desktop is currently available only on Windows. It includes a browser pane, computer use, document viewing, voice input and a Usage page.
- Commands run locally by default. Sandboxes and computer use are opt-in. Namzu has no hosted sandbox service.
- Networking is peer to peer on one LAN. There’s no central admin console, single sign-on or multi-user server.
- `@namzu/live` provides voice contracts only. `@namzu/analysis` indexes JavaScript and TypeScript only. `@namzu/decision` is private.
- Pin package versions while the APIs evolve.

## License

The SDK and most packages use [FSL-1.1-MIT](LICENSE.md), a source-available license that restricts competing uses. Each release becomes MIT licensed after two years. The Desktop and terminal apps use the MIT license.
