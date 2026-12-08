---
'@namzu/openai': patch
'@namzu/openrouter': patch
'@namzu/deepseek': patch
'@namzu/http': patch
'@namzu/bedrock': patch
---

These drivers now say when a tool call's arguments are complete: on the chat-style wires each call is closed once the next one begins and the last when the reply finishes by naming its calls, and Bedrock passes on its own block stop. Nothing changes for a caller that ignores per-call closes; the SDK uses them to start read-only calls while the reply streams. A reply cut off for length does not close its last call, and a stream whose calls interleave closes nothing early.
