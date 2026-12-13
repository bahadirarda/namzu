# @namzu/deepseek

The DeepSeek provider for the Namzu SDK. It uses Chat Completions with streaming, tool use and thinking mode mapped onto the engine's reasoning blocks.

## Install

```sh
npm i @namzu/deepseek @namzu/sdk
```

## Usage

```ts
import { ProviderRegistry } from '@namzu/sdk'
import { registerDeepSeek } from '@namzu/deepseek'

registerDeepSeek() // once, at startup

const { provider } = ProviderRegistry.create({
  type: 'deepseek',
  apiKey: process.env.DEEPSEEK_API_KEY ?? '',
  model: 'deepseek-flash',
})

for await (const chunk of provider.chatStream({
  model: 'deepseek-flash',
  messages: [{ role: 'user', content: 'Is 91 prime?' }],
})) {
  if (chunk.delta.reasoning?.text) process.stderr.write(chunk.delta.reasoning.text)
  if (chunk.delta.content) process.stdout.write(chunk.delta.content)
}
```

## Repository

<https://github.com/bahadirarda/namzu>

## License

FSL-1.1-MIT. See [LICENSE.md](LICENSE.md).
