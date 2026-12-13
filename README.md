# Namzu

Namzu is an AI agent kernel. It runs an agent the way an operating system runs a process: with an identity and a budget, scheduled tool calls and checkpointed turns. The repository ships the TypeScript SDK that holds the runtime, a command line app and a Desktop app built on it, and a set of optional capability packages and model providers. Sessions are kept on your machine.

## Install

Command line app (macOS, Linux, Windows; Node.js 22.13 or newer):

```sh
npm i -g @namzu/cli
namzu
```

Or with the install script:

```sh
curl -fsSL https://raw.githubusercontent.com/bahadirarda/namzu/main/install.sh | sh
```

Desktop app (Windows): download the installer from the [releases page](https://github.com/bahadirarda/namzu/releases/latest).

SDK:

```sh
npm i @namzu/sdk zod
```

## SDK example

No API key is needed: the mock provider plays a scripted reply, and the kernel runs the same turn loop it runs for a real model.

```ts
import { ProviderRegistry, runAgent } from '@namzu/sdk'

const { provider } = ProviderRegistry.create({ type: 'mock', responseText: 'Paris.' })
const { output } = await runAgent({
  provider,
  model: 'mock-model',
  prompt: 'What is the capital of France?',
})

console.log(output) // Paris.
```

## Packages

| Package | What it is |
|---|---|
| `@namzu/sdk` | The kernel runtime: agents, tools, providers, stores, compaction |
| `@namzu/cli` | The command line app |
| `@namzu/desktop` | The Desktop app (not published to npm) |
| `@namzu/analysis` | Paged semantic index of JavaScript and TypeScript |
| `@namzu/browser` | Playwright-based browser host |
| `@namzu/computer-use` | Screenshot, mouse and keyboard control |
| `@namzu/decision` | Fast, non-generative decision models (internal) |
| `@namzu/files` | File registry contracts |
| `@namzu/live` | Live agent runtime with speech drivers |
| `@namzu/lsp` | Language-server-backed code navigation |
| `@namzu/sandbox` | Process and container sandboxes |
| `@namzu/telemetry` | OpenTelemetry exporters |
| `@namzu/ag-ui` | AG-UI protocol adapter |
| `@namzu/evals` | Behaviour and security suites |
| `@namzu/anthropic`, `@namzu/bedrock`, `@namzu/deepseek`, `@namzu/google`, `@namzu/http`, `@namzu/lmstudio`, `@namzu/ollama`, `@namzu/openai`, `@namzu/openrouter`, `@namzu/zen` | Model providers |

## License

FSL-1.1-MIT, converting to MIT two years after each release. See [LICENSE.md](LICENSE.md). The command line app is MIT.
