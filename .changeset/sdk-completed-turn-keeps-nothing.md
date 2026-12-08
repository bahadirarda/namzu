---
'@namzu/sdk': minor
'@namzu/cli': patch
---

Add `turnConfig.pruneKeepLastWhenCompleted` (and the same field on `BaseAgentConfig`): when a turn ends completed, its checkpoints are cut to the newest N, and at 0 its token ledger is removed too (`SessionTokenBudgetStore.remove`, optional). Absent keeps today's behaviour, so nothing changes for a host that does not set it. The session writer lease now keeps one holding below the current fence instead of eight. The CLI sets 0, so a long conversation no longer leaves a few checkpoint and ledger files per turn.
