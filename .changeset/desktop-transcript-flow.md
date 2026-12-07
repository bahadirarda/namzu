---
"@namzu/desktop": patch
---

Background work reads as one continuous reply: a reply and the turns that follow it when subagents or background commands finish are one message with one footer, the running subagents and commands are one group (**Open**, **View live output**), and what finished is one folded row ("Finished a subagent", "Finished 2 background commands") above the reply that names it. The "Report from subagent" rows are gone. A background command that ends while nothing is being written now starts a reply that says which finished.
