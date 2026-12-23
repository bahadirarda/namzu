---
'@namzu/cli': minor
---

Namzu Desktop can sign in to Claude and ChatGPT through the same browser-return flow the terminal
has. It is offered only to an app that names `namzu/browser-sign-in` when it starts the engine; an
older app keeps the code page and the one-time code it knows. The engine falls back to a code when
it cannot listen for the browser. Neither browser flow has been confirmed against the real services.
