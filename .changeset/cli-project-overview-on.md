---
"@namzu/cli": major
---

The project Overview is now on by default. Every project gets an Overview conversation that can start threads, run them side by side and report back, and each thread spends your provider's limit, so several at once use it faster. The setting `coordinator.enabled` now defaults to `true` and has moved from Settings > Experimental to Settings > Projects; `/overview` in the terminal is listed without turning anything on. To keep the old behaviour, set `coordinator.enabled: false` in your own config (`namzu config set coordinator.enabled false`); an explicit `false` already in your config stays false. A repository's own config cannot change it either way.

A new Overview also writes a first message before you type: one short turn that looks at the project folder with a read-only tool list (read, glob, grep, ls and one memory note), greets you, says what the Overview can do and asks what to start with. It starts no thread and changes nothing. It runs on your small model when one is set, at low effort. Turn it off with `coordinator.firstTurn: false`.

Also fixed: a thread's step line no longer shows raw tool words such as "task_list failed", and a thread's row keeps showing its model. The engine accepts a tool list for a single turn (`SendOptions.onlyTools`) and a request for the small model for a single turn (`SendOptions.smallModel`) in `AgentSession.send`.
