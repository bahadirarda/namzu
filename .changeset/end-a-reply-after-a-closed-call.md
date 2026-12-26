---
'@namzu/openai': minor
'@namzu/http': minor
'@namzu/bedrock': minor
'@namzu/ollama': minor
'@namzu/deepseek': minor
---

A message sent while the model is thinking or writing can now end the reply after a tool call has been finished. Before, the message waited for the whole reply on these drivers.

On the Responses route (a ChatGPT sign-in, and API-key models served through Responses) the chunk that closes a tool call now carries the reply's finished items (`replayState`), so the next request sends the call with the reasoning that led to it. A reply whose output limit or connection cut it after a finished call now keeps that reasoning too. Reasoning is also no longer left out of later requests when a model writes a call's arguments with its own spacing.

On Chat Completions (`OpenAIProvider`), the HTTP, Bedrock and Ollama drivers, and DeepSeek replies that did no reasoning before the call, the closing chunk says the call stands alone (`toolCallEnd.standsAlone`).
