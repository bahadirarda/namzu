---
'@namzu/sdk': major
'@namzu/cli': patch
---

**What breaks in the SDK types:** `CODING_AGENT_WORKING_DOCTRINE` has the same text, but its type is now `string` rather than the text itself.

The instructions for how a reply reads are now given once, and for a run with nobody to ask they now say not to take a step that needs a person's yes. These are instructions to the model, not a block: permission rules are what enforce a limit.

- Replies: one short line before the first tool call, a plain question answered in a few sentences, no headings or labels, a close of one or two sentences with what could not be checked. The same topics were before said up to three times and disagreed. The instructions take about 500 fewer tokens.
- `namzu exec`, scheduled runs, drained turns and sub-agents are told to leave a purchase undone, to delete, send, submit or publish only where the task asks for exactly that, and to say what they left. Where `hand_back_task` is offered, the task can be handed back. A scheduled run is no longer told that this overrides every rule to ask.
- A thread that can ask you a question is told to ask before a purchase.
- The browser guidance no longer tells an unattended run to decide instead of asking.

`closingSummary: false` now leaves out the whole closing sentence.

New in the SDK: `CODING_AGENT_WORKING_SECTIONS` holds the parts of `CODING_AGENT_WORKING_DOCTRINE` one by one, and `CODING_AGENT_DEDICATED_TOOLS_RULE` the rule about file tools and the shell.
