# @namzu/zen

The Zen and Go provider for the Namzu SDK, with native protocol routing and conversation attribution.

## Install

```sh
npm i @namzu/zen @namzu/sdk
```

## Usage

```ts
import { generateSessionId, runAgent } from '@namzu/sdk'
import { ZenProvider } from '@namzu/zen'

const sessionId = generateSessionId()
const provider = new ZenProvider({ apiKey: process.env.OPENCODE_API_KEY, sessionId })
const { output, turn, identity } = await runAgent({
  provider,
  model: 'glm-5.3-flash',
  sessionId,
  prompt: 'Explain what an agent engine does.',
  maxIterations: 4,
})

console.log(output)
console.log(turn.stopReason)
console.log(identity)
```

## Repository

<https://github.com/bahadirarda/namzu>

## License

FSL-1.1-MIT. See [LICENSE.md](LICENSE.md).
