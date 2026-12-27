---
'@namzu/sdk': major
---

A tool call that needs no question now starts as soon as its arguments are complete, while the rest of the reply still arrives. Before, only plain reads started early.

**Changed default:** `streamingToolStart: true` (the default) now also starts calls that change something, when an authorization rule allows them or the new `approvesUnasked` option says your `resumeHandler` approves them without asking. Such calls run one after another in the order written, and results reach the model in that order. A call that needs a question, and everything after it, still waits for the reply to end. So does every call that changes something when the turn has a `maxToolCalls` limit, a `post_llm_call` or `post_tool_batch` hook, or `perCallReview.askTogether`, and a terminal tool always does. Pass `streamingToolStart: 'read-only'` to keep the old behaviour, or `false` to start nothing early.

When a reply that has run such a call breaks, is stopped or is declined, the call and its result are kept in the conversation and the request is not sent again without them. A call that ran before the process died is told to the model by the next turn.

Also new: `QueryParams.approvesUnasked`, `PluginLifecycleManager.hasHooks(event)`, `beforeReply` on a `tool_executing` event, and `ran` on a `tool_review` request (the calls it leaves out because they had already run).
