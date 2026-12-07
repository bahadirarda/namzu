---
"@namzu/cli": minor
"@namzu/desktop": patch
---

New experimental setting `coordinator.enabled` ("Project overview and threads", Settings, Experimental; off by default, your own config file only). With it on, a project in Desktop has a pinned **Overview** row: one long-lived conversation that coordinates the project and starts a thread for each piece of work (`start_thread`, `message_thread`, `list_threads`, `read_thread`, `stop_thread`). A thread is a teammate that carries the project's id, so it runs on the existing teammates machinery; there is no cap on how many (the provider's own limit is the brake). In the terminal, `/overview` turns the conversation into an Overview, `/overview threads` lists the threads and `/overview stop <name>` stops one. Nothing changes for you unless you turn the setting on. `namzu/project/context` also accepts an optional `overview` ({ sessionId, projectId, projectName }) naming the conversation that is the project's Overview.
