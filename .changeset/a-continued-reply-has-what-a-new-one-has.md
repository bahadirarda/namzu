---
'@namzu/cli': patch
---

A reply that is continued has what a new reply has, and no wider permission than it was begun with:

- `namzu drain` continues a reply under the permission mode it was running under, not in auto mode. A plan reply stays read-only and a strict one runs only what your rules allow. Replies recorded before this keep the old behaviour.
- A scheduled run continued in the terminal has the job's tools only, and the terminal leaves a reply the scheduler is still working on to it. Opening in plan mode no longer answers or declines a waiting run, and plan mode refuses its change without asking first.
- Where a turn's tools leave out `web_search`, the model service's own web search is no longer used either, in new replies too.
- Pressing Enter after a pause goes on from the saved step, also after file, task-list and background tools. A paused reply under a spend limit can be continued.
- The reply keeps its token target and response size limit, and a Pal keeps its reasoning and Stop-hook limits. The "Worked for" line no longer counts the time Namzu was closed.
- Messages queued behind a paused reply run once it has continued, also when the first try to continue failed.
- In the desktop app, Retry goes on with the model Auto chose, is still offered with the same approval settings after the engine restarts, gives the conversation its title, and does not repeat a notice about finished background work.
