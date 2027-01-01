---
"@namzu/sdk": minor
"@namzu/desktop": patch
---

The working line says "Running Stop hooks…" when the hooks that run at the end of a reply are still running after a second, until they end.

For a host of the SDK: `AcpSessionUpdate` has a new kind, `stop_hook`, with `running` true when such a hook begins and false when it ends; nothing else of the hook is carried. An exhaustive `switch` over the kinds needs a case for it. The events of a `turn_end` hook (`plugin_hook_executing`, `plugin_hook_completed`) now reach the query's reader while the hook runs, not after it.
