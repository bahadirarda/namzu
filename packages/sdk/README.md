# @namzu/sdk

The Namzu SDK is an AI agent kernel for TypeScript. It runs an agent as supervised turns of a session, with an identity, a token budget, a permission gate, scheduled tool calls and a durable session log. It renders no UI, hosts no service and has no preferred model vendor.

## Install

```sh
npm i @namzu/sdk
```

## Usage

An agent gets its abilities from where it runs, and keeps going until the work is done:

```ts
import { ProviderRegistry, localMachineCapability, runAgent } from '@namzu/sdk'

// The mock driver answers with canned text so this runs anywhere. For a real
// model, install a driver package (for example `@namzu/anthropic`), call its
// `register...()` once at startup, and create the provider with
// `ProviderRegistry.create({ type: 'anthropic', apiKey, model })`.
const { provider } = ProviderRegistry.create({ type: 'mock', responseText: 'Paris.' })

const { output } = await runAgent({
  provider,
  model: 'mock-model',
  prompt: 'What is the capital of France?',
  capabilities: [localMachineCapability()],
})

console.log(output) // Paris.
```

`localMachineCapability()` gives the agent the tools of the machine it runs on: `read`, `write`, `edit`, `glob`, `grep`, `bash`, background jobs (`job`, `wait_for_job`) and memory, with context compaction on. Writes, edits and shell commands stay inside the working directory (add folders with `roots`); destructive commands, changes outside those folders, network tools and inline code (`python -c`, `node -e`) are refused with a plain reason. Pass `ask` to be asked about calls it cannot settle, or `permissions: 'allow-all'` to remove the boundary. The boundary reads command lines; it is not an operating system sandbox, so add a `sandboxProvider` when you need isolation. Call `close()` on the capability when you are done to stop jobs it started.

A turn has no iteration cap and no deadline unless you set one, and ends on its own when the model answers without a tool call. It is bounded by a token ceiling of 5,000,000 across all model calls (`tokenBudget`, `0` removes it). To bound a run yourself pass `maxIterations`, `timeoutMs` and `tokenBudget`.

## Repository

<https://github.com/bahadirarda/namzu>

## License

FSL-1.1-MIT. See [LICENSE.md](LICENSE.md).
