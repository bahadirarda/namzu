---
'@namzu/sdk': minor
---

A command that fails inside the sandbox because it has no network (`curl`, `npm install`, `git fetch`, `pip` printing a host-resolution or unreachable-network error) now gets a bracketed note saying the sandbox cut the network, that retrying will not help, and that `dangerously_disable_sandbox: true` on that one call (approved each time) is the way out. `SandboxExecAttribution.kind` gains `'network-cut'`; code that switches over it should handle the new value. Ordinary failures get no note.
