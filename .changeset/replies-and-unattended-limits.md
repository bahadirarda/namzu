---
'@namzu/sdk': minor
'@namzu/cli': patch
---

The rules for how a reply reads are now said once, and a run with nobody to ask no longer takes a step that needs a person's yes.

- Replies: one short line before the first tool call, a plain question answered in a few sentences, no headings or labels, a close of one or two sentences with what could not be checked. The same topics were before said up to three times and disagreed. The instructions take about 500 fewer tokens.
- `namzu exec`, scheduled runs, drained turns and sub-agents are told to leave a purchase undone, to delete, send, submit or publish only where the task asks for exactly that, and to say what they left. Where `hand_back_task` is offered, the task can be handed back. A scheduled run is no longer told that this overrides every rule to ask.
- A thread that can ask you a question asks before a purchase.
- The browser guidance no longer tells an unattended run to decide instead of asking.

`closingSummary: false` now leaves out the whole closing sentence.

New in the SDK: `CODING_AGENT_WORKING_SECTIONS` holds the parts of `CODING_AGENT_WORKING_DOCTRINE` one by one, and `CODING_AGENT_DEDICATED_TOOLS_RULE` the rule about file tools and the shell. `CODING_AGENT_WORKING_DOCTRINE` is unchanged.
