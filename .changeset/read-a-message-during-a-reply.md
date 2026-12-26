---
'@namzu/sdk': major
'@namzu/cli': major
'@namzu/desktop': patch
---

A message sent while the model is thinking or writing is now read at once. Before, it waited until the reply had ended.

**Changed default.** A host that gives `query` / `drainQuery` a `waitForOperator` now has the model request in progress ended when it resolves, and the model asked again with the message after what was whole of the reply: text the model had moved on from and tool calls it had closed, which run as usual. The text being written, an unfinished thought and a half-written tool call are left out of the conversation the model reads, although their events were already sent. The turn is not cancelled and the message is delivered once. Pass `interruptReplyForOperator: false` to keep the earlier behaviour.

Some requests are still let finish: one that is already ending, one in which a tool run by the provider itself has started, one that has closed a tool call whose driver has neither handed over what goes back with it nor said the call stands alone (`toolCallEnd.standsAlone`, a new optional field), one under `costLimitUsd` on a route with no rate (its cost arrives only with the finished request), the last request `maxIterations` allows, and the closing request of a turn that reached a limit. A terminal tool that was whole when the request ended does not end the turn over the message. Messages delivered together are no longer marked as cutting each other short. Running tool calls, open questions and approvals, compaction, sub-agents, and messages with attached images or documents behave as before.

A host's `waitForOperator` must resolve for the person's own input only. Usage of an ended request that the provider never reported is estimated (`TurnRecorder.accumulateUsage` takes `{ estimated: true }`, which leaves the cost out where there is no rate for it; `TurnRecorder.canPrice` says whether there is one). The new optional `UserMessage.duringReply` marks a message that was read this way, so the message before it is not marked as interrupted.

In the terminal interface, its Pal conversations included, and in `namzu acp` this is how a plain send during a reply now works; the terminal has no setting for the old timing. Queueing (Tab) and send-now are unchanged. A `/loop` prompt that arrives during a reply does not end it.
