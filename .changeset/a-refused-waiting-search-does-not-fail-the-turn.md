---
"@namzu/anthropic": minor
"@namzu/cli": patch
"@namzu/desktop": patch
---

If the service refuses a request as invalid while it carries a web search call that still waits to run, the turn no longer fails. That one request is sent again without the call, and the call is left out for the rest of that conversation; the model may then search again. A warning goes to the log. Any other error is reported as before.

`AnthropicConfig` takes an optional `logger` for the driver's warnings, and the CLI passes its own.
