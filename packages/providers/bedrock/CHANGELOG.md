# @namzu/bedrock

## 5.5.0

### Minor Changes

- c917475: A message sent while the model is thinking or writing can now end the reply after a tool call has been finished. Before, the message waited for the whole reply on these drivers.

  On the Responses route (a ChatGPT sign-in, and API-key models served through Responses) the chunk that closes a tool call now carries the reply's finished items (`replayState`), so the next request sends the call with the reasoning that led to it. A reply whose output limit or connection cut it after a finished call now keeps that reasoning too. Reasoning is also no longer left out of later requests when a model writes a call's arguments with its own spacing.

  On Chat Completions (`OpenAIProvider`), the HTTP, Bedrock and Ollama drivers, and DeepSeek replies that did no reasoning before the call, the closing chunk says the call stands alone (`toolCallEnd.standsAlone`).

## 5.4.2

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
