---
"@namzu/desktop": patch
---

A live voice session on the Computer Use bar no longer ends on a service error it can go on from, and the results it sends back to the voice model now have the shape the model expects.

**What ends a session.** Before, any `error` event from the voice service, and any `session.error`, `session.cancelled` or hangup event, ended the session as "The subscription voice connection was lost", even when the connection was fine. Once the session is running, the bar now decides as ChatGPT's own client does:

- A close for `expired`, `server_closed` or `client_closed` ends the session normally. A close for `protocol_error`, with no reason or with an unknown reason, ends it as out of sync.
- A malformed error, or `input_too_large` for anything but the open typed question, ends it as out of sync. `input_too_large` for the open typed question ends only that question, with "That question was too long for the voice session. Ask it in fewer words."
- `rate_limit_exceeded` ends it at the session limit.
- A brief `internal_error` or `model_busy` from the service does not end it.
- `forbidden`, `state_resync_required`, `task_state_conflict` and the `history_*` errors end it with a new message: "The voice service stopped this session. Start voice input again to go on." The same happens for an error about a result or typed question the service has not accepted yet. This message does not say the connection was lost.
- Any other error is recorded and the session goes on. No command, picture or turn is touched, and nothing is sent or answered again.
- `session.error`, `computer.error`, `session.cancelled` and the hangup events are recorded and ignored. The `computer.hangup` command the model sends still ends the session.

While a session is still opening, and in a one-shot typed question, everything ends it as before.

**Results.** Every command result now carries only the command id, a status and, unless it succeeded, one of `invalid_command`, `execution_failed`, `user_input`, `stale_context`, or an inspection code. Only a result that succeeded carries a timestamp. No result carries words any more. A command the bar never runs is answered as failed with `invalid_command`, not with a code of its own, and a failed click is answered with `execution_failed`. Every command is answered at most once.

A live key, scroll, click or drag is answered as failed only when it certainly did not go out: the bar refused it before it asked the engine, or the engine refused it before sending and said so (this needs the `@namzu/cli` release that marks those refusals). If the request failed any later, for example because the connection to the engine was lost, the input may have gone out. Such a command now gets no answer. After a click or drag like that, older pictures are treated as stale. Before, it was answered as failed, which could invite the model to send it again.

A drag whose button went down is never answered as one that did not run. If the person's own input, Escape or an interruption of the reply stopped it under way, it and its moves are answered as interrupted with `user_input`. If anything else stopped it, a gap in the shared picture among them, they get no answer and older pictures are treated as stale. Before, a drag a picture gap stopped partway was answered as skipped with `stale_context`, which tells the model to send it again, so the same item could be dragged twice.

**Text commands that did not run.** Each is answered by why it did not run. Skipped with `stale_context` now means only that its picture was not current. A command the bar could not read as one it runs is answered as failed with `invalid_command`. Any other refusal is answered as failed with `execution_failed`: a pointer or name it could not tie to the picture or to a turn of the microphone, a command sent together with others it may not share a packet with, or a readable command dropped because another command of its packet was refused. Before, all of these were answered as skipped with `stale_context`, so the model sent the same command again and it was refused the same way.

If a command came on a current picture but was tied to no turn of the microphone, the bar no longer says "The screen image was out of date or unavailable". It answers the command as failed with `execution_failed` and, once the person has stopped speaking, asks "Please repeat the request." A picture that really was out of date is still answered with `stale_context` and still gets the picture message.

**Diagnostics.** Every session end is now recorded with its kind: `voiceHealth.endHostFailure.<kind>`, which includes the new `service` kind. These words are recorded as content-free words:

- each error: `screenEndError`, `errorCode.<code>`, `errorType.<type>`, `errorHasClientEventId`, `errorFor.<kind>`, `errorPending` or `errorAccepted`, and `errorAge.<bucket>`. The code and type are kept only when they are plain code words, and are recorded as `other` otherwise.
- each close: `screenEndClosed` and `closeReason.<reason>`.
- each lifecycle event: `screenEventLifecycle`.
- a refused picture: `screenFrameNoTurn`, `screenFrameNoSize`, `screenFrameAfterGap` or `screenFrameLiveMismatch`, which replace `screenFrameLocal`, then `intentDraft`, `intentTask`, `intentPoint`, `intentMark` or `intentRoute`.
- an answer held while the person speaks: `skipHeld`, then `skipFlushed` when it goes out or `skipDropped` when a newer command or the end of the session replaces it.
- each result that did not succeed: `voiceHealth.resultSent.<status>`, and `voiceHealth.resultHasOutput` if a result ever carried words.

Local voice checks also record `voiceTextInvalid` for a text command answered with `invalid_command`, and every `resultSent.<status>`, each time, not once per burst of speech. Nothing records a message, an id or screen text.
