---
'@namzu/sdk': minor
'@namzu/cli': minor
---

New setting `sandbox.excludedCommands` (a list of command starts such as `git fetch` or `npm install`) and a one-time offer to run a failed command outside the sandbox. A sandboxed shell line whose every command starts with a listed entry runs on the host instead of failing without a network; it is asked about exactly like a call that sets `dangerously_disable_sandbox` (a person's yes, the reviewer in auto mode, never unasked). A command that fails inside the sandbox because it has no network or was refused a path is offered once as "Run outside the sandbox"; a yes runs the same call on the host and its result replaces the failure. Nothing changes for existing configs. The SDK adds `QueryParams.sandboxExcludedCommands` and `ToolCallEscalation.afterSandboxFailure`; only your own config file or the managed file may set the list.
