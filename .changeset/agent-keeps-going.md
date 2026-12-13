---
'@namzu/sdk': major
---

`runAgent` no longer stops a turn after 16 iterations or 300 seconds, and its token budget is now 5,000,000 instead of 200,000. A turn runs until the model answers without a tool call, or until a limit you set. To keep the old behavior pass `maxIterations: 16`, `timeoutMs: 300000` and `tokenBudget: 200000`. `DEFAULT_MAX_ITERATIONS` and `DEFAULT_TIMEOUT_MS` are now `0` (no limit) and `DEFAULT_TOKEN_BUDGET` is `5_000_000`; code that read those constants to size its own limits should set explicit numbers. Supervisors derived from an agent directory keep their 200,000 token and 300 second defaults.

Added `localMachineCapability(options?)`: one capability that gives an agent on the local machine the built-in file and shell tools, background jobs, memory, context compaction and a permission boundary (writes only inside the working directory and `roots`, destructive or out-of-folder shell commands refused with a reason, an `ask` callback or `permissions: 'allow-all'` to change that). `Capability` gains an optional `runtime` field (`backgroundJobs`, `backgroundJobOwner`, `compactionConfig`, `authorizationGate`, `resumeHandler`, `additionalDirectories`), and `runAgent` accepts the same six as options; a capability that tries to set a field another capability already set is refused.
