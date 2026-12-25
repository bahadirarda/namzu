# @namzu/sdk

## 90.0.0

### Major Changes

- ca41a3d: **What breaks:** a reply that is already under way no longer runs the once-per-message plugin hooks again.

  - `turn_start` no longer runs on a resumed turn.
  - `user_prompt_submit` and `subagent_start` no longer run on a resumed turn, or on a new turn whose only new message is a runtime reminder. Before, they could be handed an empty or runtime-written prompt. What they added the first time is recorded and given to the continued turn. A message queued during a pause is still submitted.

  **What to do:** do not rely on these hooks to run on every resume. Do such work in your host before you call `query()` with `resumeFromCheckpoint`. There is no setting for the old behaviour. A turn paused by an earlier release runs `user_prompt_submit` once more, with the words it began with.

  `lastPromptText` now skips project instruction messages and the runtime's own reminders, so it returns what a person asked.

  A turn that is resumed, or that goes on from a cut reply, now keeps what it had:

  - Changed project instructions are read and input guardrails see them. Guardrails also see a queued message when an approved tool call is waiting, and a turn they refuse no longer leaves its approval pending.
  - A queued message whose turn cannot start stays queued, and its stored attachments reach the model. One whose stored attachment can never be read is dropped, so that it does not stop the turns after it.
  - Time spent, failed requests included, and the auto-continue and Stop-hook limits carry over.
  - A title or summary request to a model without a price no longer stops it under a cost limit.
  - A pause after a completion check or a nudge resumes with the answer and the request. A finished worker's result delivered before the pause is still there. Resuming after a tool call no longer records a shortening that did not happen.

  New: the session log gains two ignorable records, `turn_hook_context_recorded` and `turn_approval_policy_recorded` (`TurnHookContextRecordedRecordSchema`, `TurnApprovalPolicyRecordedRecordSchema`). `TurnRecorder.awaitRestored` and `trailingTurnContext`, `CheckpointManager.carryElapsed`, `mark` and `createAtMark`, `SessionTokenBudget.uncostedDescendantTokens` and `hookContext` on a turn's begin draft are new too. Logs without the records read as before.

- ca41a3d: **What breaks in the SDK types:** `BrowserObserveAction` has two new members, `read_console` and `read_network`. Code that switches over every member needs the two new cases.

  The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

  What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

  For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither.

- ca41a3d: **What breaks:** with a non-empty Denied apps list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are. A `ComputerUseHost` of your own has to implement `listScreenAreas` or `listWindows` to keep taking such pictures.

  Applications on your Denied apps list are now kept out of pictures and shared screens, not only out of clicks and typing. Their windows are black in pictures of the display, no picture is taken of their windows, and the activity record keeps no screenshot while the list is not empty. In Desktop a shared screen is sent as black while one of them shows on it, and the Computer Use bar says why. Changes to the list apply without a restart. With an empty list nothing changes.

  On Linux under Wayland the whole picture is black while a listed application has a window that is not minimised. A newly built Mac helper also covers menus, floating panels and tooltips.

  New: `WindowCaptureOptions.record`, a fourth argument of `ComputerUseHost.freshWindowFrame`, the optional `ComputerUseHost.listScreenAreas`, `ScreenArea` (with `bundleName`), `UiSnapshot.bundleName`, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`.

- ca41a3d: **What breaks in the SDK types:** `ToolFacts` has three new kinds, `plan`, `thread` and `thread_suggestions`, and a `questions` outcome can also be `unanswered`. Code that switches over every kind or outcome needs the new cases.

  The person's answers and plan decisions are kept as fields, so an application can show them again after a restart.

  - New tool facts of kind `plan`: what was decided (`approved`, `kept-planning`, `handed-over`), the plan text the person saw (cut at 60,000 characters, marked `clipped`), the SHA-256 of the whole plan, the mode picked and any words typed (cut at 20,000). It is a record only; no permission mode is read back from it.
  - `ask_user_question` now reports its questions also when they were skipped, declined or withdrawn, with the outcome `unanswered`.
  - The history a desktop application is sent also carries up to 50 question and plan calls older than the latest 100 calls (in `work.decisions`) and up to 50 from before a shortening of the conversation, and names what was asked (`asked`) when a question was never answered. The session log itself keeps them all. Applications that predate these fields ignore them.

- ca41a3d: **What breaks:** the computer tool (`createComputerUseTool`) no longer answers with a picture of the whole display when the window it works in cannot be captured or was closed. It says so instead, and the display is shown when the model asks for it with `display_reason`, which a host can put to the person. There is no option for the old fallback: a caller that wants the display passes `display_reason`.

  What the person allowed, refused or removed now holds for the whole reply.

  - `looksBeyondWindows` also reports an action that would end in a picture of the display.
  - An application denied while a batch runs is refused before its next input. A window another application opens during a batch is counted, not named.
  - `BrowserWindowAnswer` accepts `allow-once`: a yes for the call that asked only. Full access answers browser questions that way, so it leaves no approval behind. A host that switches over this type should handle the new value.
  - `query()` and agent configs accept `outsideRootRefused`, asked at every call, so "Files outside the project: Refuse" chosen mid-reply applies at once. A browser or screen setting tightened during a reply stays tightened until the next message.
  - Removing an application or an allowance while an approval card is open, or while an earlier request is still being handled, no longer brings it back or widens what the card says.

- ca41a3d: **What breaks in the SDK types:** `CODING_AGENT_WORKING_DOCTRINE` has the same text, but its type is now `string` rather than the text itself.

  The instructions for how a reply reads are now given once, and for a run with nobody to ask they now say not to take a step that needs a person's yes. These are instructions to the model, not a block: permission rules are what enforce a limit.

  - Replies: one short line before the first tool call, a plain question answered in a few sentences, no headings or labels, a close of one or two sentences with what could not be checked. The same topics were before said up to three times and disagreed. The instructions take about 500 fewer tokens.
  - `namzu exec`, scheduled runs, drained turns and sub-agents are told to leave a purchase undone, to delete, send, submit or publish only where the task asks for exactly that, and to say what they left. Where `hand_back_task` is offered, the task can be handed back. A scheduled run is no longer told that this overrides every rule to ask.
  - A thread that can ask you a question is told to ask before a purchase.
  - The browser guidance no longer tells an unattended run to decide instead of asking.

  `closingSummary: false` now leaves out the whole closing sentence.

  New in the SDK: `CODING_AGENT_WORKING_SECTIONS` holds the parts of `CODING_AGENT_WORKING_DOCTRINE` one by one, and `CODING_AGENT_DEDICATED_TOOLS_RULE` the rule about file tools and the shell.

- ca41a3d: **What breaks:** the exported `ScheduleSpec` union has a new member, `manual`
  (`ScheduleManualSpec`), so a host that switches over every kind needs a case for
  it. And the `schedule` tool no longer refuses a create without `when`: leaving it
  out, or `"manual"`, asks your host for a job that runs only when someone asks for
  it. A host that wants every job to have a time refuses a draft whose `when` is
  `"manual"` in `ScheduleToolHost.preview`.

  The time engine never finds an occurrence for a manual job. `parseScheduleSpec`
  does not read the word `manual`.

- ca41a3d: **What breaks:** the exported `ComputerUseTool` interface requires a new method, `looksBeyondWindows(input: unknown): boolean`: whether a call lists windows or would picture the display, not only the window it works in. If you implement the interface yourself (a wrapper or a stand-in), add it; one that wraps a real tool can pass the call on.

  Screen consent and the denied-application list are tighter, for hosts that want it.

  - A permission answer may carry `screenOnce: true` with `approve`: the yes is for that request only and is not remembered as consent to later screen captures. Leave it out to keep the old behaviour.
  - `createComputerUseTool` accepts `deniedApps` as a function, read at every call, so an application denied while a reply runs is refused from the next action.

- ca41a3d: **What breaks:** computer use now refuses input it allowed before.

  - It clicks but does not type in VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Use the file and shell tools for what was typed there before.
  - On Windows without the computer driver, the window in front is now read before typing: nothing is typed into a terminal or an editor there, and typing is refused when that window, or the program it belongs to, cannot be read (keys that only move a page still go to a browser that may only be looked at). With the PowerShell backend each click or keystroke takes about a second longer. A `ComputerUseHost` of your own that sets the new `capabilities.frontWindow` gets the same refusals, so its `listWindows` has to name the application in front.
  - A control named by reference is checked even when its window was never listed, and is not acted on when its application cannot be told. On a host that lists no windows, its `ui_snapshot` has to name the application.

  A drag is now checked at both of its ends. With a Denied apps list, a click or drag that follows another step in the same batch is judged again by the window then under it. On a Mac set to another language, an app whose name the system translates is also judged by its file name (with a newly built Mac helper).

  Live voice with Full access has its own, wider rule: it types in Script Editor, Automator and Shortcuts, and in the editor part of VS Code Insiders, Code OSS, Kiro, Trae and Antigravity as it does in VS Code, never in their terminal.

  New in `@namzu/sdk`: `WindowInfo.bundleName` and `ComputerUseCapabilities.frontWindow`.

- ca41a3d: **What breaks:** stopping a reply now ends the `bash` or `powershell` command it was running. Before, an interrupt (`Esc`, `Ctrl+C`, `SIGINT` to a headless run) moved that command to a background job and it kept running.

  **To keep a long command alive:** start it with `run_in_background`, or move it to the background while it runs (`Ctrl+B` in the terminal, `foreground.background()` in the SDK). In the SDK, your own `execHostShell` calls can still pass `adoptOnInterrupt: true`; the two built-in tools no longer set it and have no option to turn it back on. A command that passes its time limit is still moved to the background.

  In the terminal, one `Esc` now stops the running reply or `!` command:

  - Waiting messages come back into the message box, ahead of anything typed there, and nothing is sent by itself. Before, the first `Esc` only took them back while the reply went on, and a message the reply had not read started the next one.
  - Waiting commands stay in the list, held. So does every waiting message when the box holds a `/` or `!` line.
  - A command the reply had moved to the background so that your message could reach the model is stopped too.

  Send now is not a stop, in the terminal (`ctrl+x ctrl+s`) or in Desktop: the reply ends so your message can go first, and a command it was running carries on as a background job. In Desktop this is new, Send now used to end that command; it needs an engine of this version or later. With an older engine, where sending would still end the command, the button says "Stop command and send now". In the SDK this is `new TurnCancelled('user', { keepCommands: true })` as the abort reason, and `keepCommands: true` in the parameters of ACP `session/cancel`.

### Minor Changes

- ca41a3d: The kernel now records where the conversation lost content, and `historyContentShed` sees all of it: besides summaries and cleared results, a shortened reply, a picture taken out, a rich tool result cut to a preview, and messages a context reducer dropped with nothing in their place. A message carries the new optional field `contentShed`; an older version ignores it.

  A `ReminderSource` may now have a `restate` function. When a compaction cuts the conversation after the reminders were read, the kernel calls it and the request being built carries what it returns, instead of waiting for the next one. The CLI uses it, so the permission mode, plan mode, the environment, memory and skills are in the first request after a cut.

- ca41a3d: A reply cut off by the connection is no longer sent again on its own when the service may already have started a web search in it. In the terminal, `exec --wait-for-provider`, scheduled runs and the desktop app the turn waits for you and says why. A reply that is written again is no longer left looking doubled, and a tool call cut before its arguments arrived is reported as cut off instead of running with none.

  For SDK users: `ProviderErrorInfo` adds `replayRisk` (`'hosted_tool'` or `'shown_text'`), so a host that resumes paused turns by itself should not resume `hosted_tool`. `collectChatCompletion` drops a failed attempt's text, reasoning and tool calls when it starts over, and adds up the usage. A fallback chain no longer moves on after a finish reason. The `provider_retry` update carries `resumed`. `@namzu/http` closes each Anthropic-dialect tool call as soon as it is complete, and `@namzu/openai` ends a Responses reply at its closing event.

- ca41a3d: A damaged task file in a team's list made that task disappear from Activity as if it had been removed. The list now reports that it could not be read, and what was shown stays. `FileTaskStore` gained `listStrict()`, which rejects a record it cannot read, one without a required task field and one whose id is not that of its file; `list()` reads as before.
- ca41a3d: A conversation whose program was killed or crashed can be used again at once. Until now it was refused as in use for up to five minutes.

  `isLeaseLive` now reads a lease as free when its holder is a turn holder (`turnHolder`) written in this place (`currentPlace`) and no process has that id any more; claiming, the running or interrupted state of a turn and every listing follow. It takes an optional third argument that replaces the process probe. A holder from another machine or container, one written by an older version without a place, another kind of holder name and a process id that is in use again wait for the expiry, as before. On macOS and Windows the place now includes the machine's own identity (the hardware UUID, the machine GUID), so two computers with the same name sharing a folder are told apart; holders written before this, and by a machine whose identity cannot be read, wait for the expiry. A writer judged gone that writes after all is still refused by its fence. If you hand a lease named by `turnHolder()` to another process, keep the process that claimed it running while the lease is used.

- ca41a3d: `query()` takes `compactionConfigForModel`, asked for the compaction settings of the model a step
  runs on, so a `prepareStep` stage that moves a turn to another model can move its settings too. The
  terminal uses it: after `/model` during a reply, the size picked for the first model no longer holds
  for the second.
- ca41a3d: A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded, puts that tab in front of you and then says so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

  The Browser pane opens on that tab, also when you had closed it, and in a narrow window it lies over the conversation. The window is not brought over another app. A tab you have taken over or are typing in stays on screen, and so does a pane you are typing in that the Browser pane would cover or replace. In a conversation you are not looking at nothing moves: the tab is the one selected there.

  A tab Namzu opens now stays behind the one in the pane until it is asked to show it, so pages the model only reads for itself do not come forward. The first tab it opens in a conversation still opens the pane, as before. With several windows, that tab goes to the window that has the conversation.

  The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers. With computer use on and the Browser pane, an open browser window of yours is the target only when it is the one you mean, and a reply without the browser tool is no longer told how to use it.

  In `@namzu/sdk`, the `browser` tool's `tabs` call takes an optional `show` with `op: 'select'`, which a `BrowserHost` receives to mean the person should see the tab, and its one-line summary now says that it shows pages and reads them (for a browser with no window: opens and reads them).

- ca41a3d: A delegated agent that stopped because the service could not be reached or kept failing is now called paused, with the cause, instead of failed or still running. The conversation that started it is told that the work is partial and that a message to the agent continues it, and the message does: what the agent had done is kept, also after closing and reopening. A saved agent can be named by the id of the task that started it.

  A paused agent is counted as paused, not failed, in agent summaries, stays paused after the conversation is reopened, reads "Paused subagent" on its row in the desktop app and is left out of its finished work (the list of live agents says why it paused in `pausedCause`). A paused teammate is reported to the lead as paused. An agent that worked in its own checkout is said to be impossible to continue, which was already true. Work given to a finished agent and then cut short is shown and named as unfinished.

  A paused agent also stays paused where its ending used to read as a failure: on its desktop row after reopening, in the desktop app's line about finished background work, in a named workflow's summary, and on a teammate's row in the terminal. A project thread that stops this way is still recorded as failed, and the conversation is now told that it takes no more messages instead of being asked to send one. The engine's delegation facts have a new optional field, `paused`.

- ca41a3d: A reply no longer sits out the five minute limit after the computer slept or its
  network changed. When either happens while a request is waiting for data and
  nothing arrives for ten seconds, the request is ended and made again, under the
  same rules as any stalled reply: a tool call that had finished is not asked for
  or run again. The terminal does this for the reply and for its agents. It leaves
  alone model servers on this computer or the local network, chains with fallback
  providers, and Microsoft 365, where every message counts against an allowance. A
  network interface that appears beside the others does not count as a change.

  SDK hosts get the same from `query()` when they set `retry.connectionWait`, and
  `withStreamIdleTimeout` has a new `watchLink` option. Hosts that set neither
  behave as before. A driver whose requests count against an allowance can set the
  new optional capability `requestsAreCounted` to be left alone.

- ca41a3d: In the terminal, a reply that cannot reach its provider now waits for the network instead of using up its ten tries: the working line reads "Waiting for the network", Esc stops it, and the reply goes on by itself within 30 seconds of the connection returning. `namzu exec` waits the same way inside its `--wait-for-provider` budget, which its agents and the waits before a resume share. Once the next try begins the line says it is trying again, since only an answer shows whether it arrived. A model server on your own computer or network (one named by `ANTHROPIC_BASE_URL` too), and a chain with fallback providers, keep the counted tries.

  The engine has a new optional setting, `retry.connectionWait` (`{ maxDelayMs, allowance? }`; `allowance` is a `{ remainingMs }` object that every wait is taken from, so turns handed the same one share it, type `ProviderConnectionWait`): a request that never left the computer is waited for rather than counted, and its `provider_retry` event carries `waiting: 'connection'`. Without the setting nothing changes.

- ca41a3d: A request that could not connect at all (the name did not resolve, or no connection opened) no longer counts against a token budget, and is retried like any lost connection. Before, with a budget set, one failed connection stopped the reply as if spend were unknown. A connection that drops after the request was sent is counted as before.

  `ProviderRequestError` has a new `neverSent` mark for such a request, and `ProviderRequestErrorInit` a matching optional field for a custom driver that knows nothing was sent. A Google sign-in that cannot be renewed while offline is now reported as a lost connection rather than as refused credentials.

  The Zen and generic HTTP drivers keep the mark when they rewrite an error. A Microsoft 365 reply that has already sent a message is not sent again from the start when a later message of it cannot connect.

- ca41a3d: A size set with `autoCompactWindowTokens` now holds for the first request of a turn too: the turn
  starts from the provider's last count of the history, read from the session log, so a conversation
  already past the size is summarised before it is sent again. `compactionConfigForModel` is also asked
  about the member a fallback chain moved to, and receives it as a second argument. A new optional
  `compactionConfig.settingsKey` is said back on each usage event as `settingsKey`. `ServingMember` is
  exported.
- ca41a3d: An auto-compact size no longer drops the compaction limit a provider states for its model: the
  smaller of the two starts the summary. `token_usage_updated` has a new optional field,
  `providerCompactTokens`, sent when a provider stated such a limit.
- ca41a3d: With OpenAI's Responses models (a ChatGPT sign-in, or an API key on a model served through Responses), a reply now reports that the model is thinking when the service announces the reasoning item, not only when readable summary text starts. Where the service announces it late or not at all, nothing changes. No extra summary is asked for.

  `StreamChunk.delta.reasoning` gains `transient?: true`: a sign that a thought has begun, with nothing to keep yet. The runtime and `collectChatCompletion` leave such a block out of the assistant message unless text, a signature or encrypted data follows. Code of your own that reads `chatStream` and keeps every reasoning block should do the same.

  Two things follow from the sign arriving. A request that fails after it, with nothing else streamed, is retried or moved to the next provider as before, but the notice now says `restart: true`. And the terminal shows its `thinking…` row for these models while they think without a summary.

- ca41a3d: A project thread that carries on keeps its conversation. After Namzu restarts, writing to a finished or cut-off thread, or resuming it, continues the same conversation with what it had read, run and been told; before, a new conversation began that knew only the task and the last report.

  A thread saved before its conversation was recorded is matched to it when only one can be meant. While a Namzu that was killed still holds a conversation, which lasts a few minutes, nothing is sent and you are asked to try again. In the terminal, `/overview resume`, `restart`, `pause` and `stop` now work on saved threads right after a restart. A thread continued in a new conversation is listed once.

  When the conversation cannot be continued (the thread worked in its own copy of the folder, or its saved log does not read), a new conversation starts with the task, the last report and your words, and the thread says it started afresh. A finished thread with its own copy now takes a message and starts again in a new copy instead of refusing it. Stopped and failed threads take nothing, as before.

  A thread another run of Namzu is working on is left alone: resume, restart, pause, stop and messages say so and change nothing. Threads that waited for a provider limit keep waiting after a restart instead of starting when the first control opens them. In Desktop, Resume now shows why a thread cannot carry on yet.

  SDK: `RestoreChildOptions` has a new optional `interrupted` flag for a host that cut a child's turn itself or lost the process running it: a cancelled turn is then not read as a stop, and a turn that never ended is closed as abandoned with its messages kept. Without the flag restore behaves as before.

- ca41a3d: Delegated agents that were still working when Namzu closed or crashed no longer look as if they were still working. Opening the conversation again says how many did not finish, the assistant is told with your next message, or as you go on with an unfinished reply (in the desktop app only the assistant is told, not you), and asking to go on continues them with what they had done; nothing starts by itself and a command that was running is not run again. An agent with a role of its own, or in its own checkout, cannot be continued and is named as such. The engine's `restoreChild` takes a new `closeUnfinished` option for this. What is noticed in one conversation is never told to another one you switch to.

  An agent cut by a crash is recognised when the conversation is reopened at once, without waiting for its hold on the saved conversation to run out. Asked about saved agents, the assistant is given how the newest work of each went, not its first assignment's answer.

- ca41a3d: What a conversation shows now matches what happened.

  - `@namzu/sdk`: a live `tool_call` update carries `skipped: true` for a call a hook skipped, and a number question's facts carry its `unit`. A question longer than 2,000 characters is cut, ending in an ellipsis, in the facts a host draws after it was asked.
  - `@namzu/cli`: the desktop history sends the public text items of a reply that had several (`messages[].textParts`), and keeps the answered questions and decided plans that a shortening removed with their turns (`work.shortenings[].decisions`). An older application ignores both.
  - `@namzu/desktop`: a failed edit, read or web step is no longer counted as done and is flagged on its line; a screen reader hears new failures; a skipped plan review no longer reads as approved; a commentary-only reply is not shown twice; commentary stays after reopening; file cards hang under the answer, not under a progress note.

- ca41a3d: Additions for hosts that build voice or floating-bar computer use. Nothing existing needs a change.

  - App rules for live input: `liveKeyAllowed`, `liveWheelAllowed`, `liveShortcutAllowed` and `liveEditorMayHoldTerminal`. Pass `terminalChecked` only when you send nothing to such an editor while its terminal has the keyboard.
  - `panelTools` says which computer tools a spoken request may need, reading only the words outside quotes. `panelActionWarning(text, { observing: true })` treats "is open" as a description of a screen, not as a claim of a finished action.
  - `redactSecrets` and `subscriptionAccountScope` are exported.
  - `turn_completed` and the ACP `turn_ended` update carry optional `panelReport`, `panelAppFrontmost`, `panelAppName`, `panelEffect`, `panelToggleOff` and `panelDraftInserted`.
  - `createComputerUseTool` options: `allowVisibleControlPress`, `allowUnfocusedClick`, `bindWithoutPicture`, `requireVisibleInvoke`, `visualWindowObservations`, `onWindowList`, `onWindowFrame` and `onControlTree`; `screenshotAfterActions` also takes a function. Timing records say when each step started, how it ended and its delivery verdict.
  - `ComputerUseHost` may implement `invokeVisible` and the experimental `bindWindow`, and report `windowKeyChords`; the tool then lists them under `commandProfile.commandChords`.
  - With `requireFocusedWindow`, a batch stops before keys or text that follow a click, and a terminal screenshot attaches no control tree. With `TurnConfig.computerCommandPrefix`, `more` before a navigation key or Backspace lets a model propose the next edit in the same answer; each step is still reviewed.

- ca41a3d: The ACP `tool_call` update has a new optional `input` field: the arguments of a call to a connected server's (MCP) tool, on its first update, bounded in size and with secrets hidden. `toolInputForDisplay` is exported for hosts that show saved calls, and the saved presentation of such a call is built from the same bounded arguments. The finished view of such a tool no longer carries the untrusted-content frame the model reads. Nothing needs changing: the field is absent for every other tool, and a client that does not know it can ignore it.
- ca41a3d: In the desktop app, `/` now also lists your own commands and skills, and sending `/name arguments` runs one, by the same files, precedence, hooks and permission rules as in the terminal. Before, the line went to the model as plain text. Picking a row only writes the line; a long paste stays text; a command that cannot run is refused with the reason and your draft is kept. The conversation shows the line you sent, and the model reads the command's instructions after it. `/compact` summarises the conversation on request.

  For hosts that embed the engine: `session/prompt` takes an optional `command` (the typed line `prompt` starts with), announced as `promptCommands`; a `UserMessage` can carry `commandText`, which only the model request and the summary read. Both are additions: an older app sends no `command`, and an older engine that opens a conversation with `commandText` shows the typed line and does not send the instructions again. New methods: `namzu/commands/list` and `namzu/conversations/compact`.

  A command runs only from a `/name` you typed, picked from the list or started with "Try in a conversation", which refuses a name something else owns. A line you pasted, recalled, restored or queued and then rewrote under another name is sent as text, and the app says so. Retry and "Send again" run a command only when the message they repeat ran one. Quoted passages, excerpts and named files are never read as a command's arguments. A plugin's skill run by name is guarded by the hooks it carries, a turned-off plugin lists and runs nothing, and a failed command does not print its shell lines or their output.

  For hosts, also optional: the ACP `initialize` answer can carry `noHostFiles` (set when the sandbox workspace is `ephemeral`, so the app attaches copies), and `InlineShellError` has a `detail`.

- ca41a3d: `execHostShell` accepts a call without `timeout`: the command then has no deadline and ends by itself, on the caller's `signal`, or at the output file limit.
- ca41a3d: When Namzu reaches for a file outside a project's folders, the approval card now offers the folder:
  **Allow once** allows that one request, and **Allow for this project…** shows the usual consent, gives the
  project the folder and allows the request. Work already running reaches the folder at once, so it
  stops asking. A drive, the home folder, a system folder or a hidden folder of your home folder is
  never offered, and no card appears in Full access, where outside folders are refused, or in a sandbox.

  SDK: a turn reads its `additionalDirectories` array as it is at each call, also when it started
  empty, so a caller can add or take out a folder while the turn runs.

- ca41a3d: Loading a tool in the middle of a conversation no longer makes Claude re-read the system text and the history. On Anthropic's own endpoint, with Claude 4.5 and newer, the command line now declares the tools that load on request up front, held back from the model, and a load refers to the tool instead of adding it to the list. Other endpoints, gateways and other providers get the same requests as before. If the service refuses the form, the request is sent once more the old way.

  For SDK users: `ChatCompletionParams.deferredTools`, `ToolResult.revealNote`, `ToolMessage.revealNote` and `ToolMessage.toolReferences` are new and optional, and a driver that ignores them behaves as before. `AnthropicProvider` takes `deferredToolLoading`, off by default. `search_tools` results and labels read as before.

- ca41a3d: Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

  For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

  On Windows the default driver shows the primary display only, so the others are shown and clicked by the native helper, or by PowerShell without one. The x64 Desktop installer carries the helper. The npm packages do not, so there it is PowerShell unless you point Namzu at a helper yourself; the list of displays is read once, behind the start of screen control. A helper is downloaded only where a release pins one. With the pinned driver the list is refreshed in the background, so a display plugged in during a session may be named one screenshot later. On macOS, making another display the primary one during a session no longer leaves clicks on the old display's scale. The Mac helper now tells its connections about every change of the displays; it has to be rebuilt to give displays their own names and to announce changes; an older one lists them as "Display 1", "Display 2" and keeps the list it first gave until a picture no longer fits it.

- ca41a3d: `createEvidenceRecallStep` has a new option, `onlyAfterLoss`: it searches the conversation's history only once something has left the context. The default is unchanged. The CLI turns it on, so a follow-up in an intact conversation no longer waits for a second model call that planned a search for what the model was already holding.
- ca41a3d: A reply cut off by the network is explained once, also when a tool run by the AI service was in progress, and a retry that succeeds no longer credits the model that refused the earlier attempt. `ProviderErrorInfo` adds the optional `textShown`.
- ca41a3d: The CLI's system prompt no longer says things that are not true where it runs:

  - The memory note names only the memory tools that really wait behind `search_tools`, not the three that are already loaded.
  - The line about the `command` tool is sent only to a session that has that tool.
  - The `namzu mcp add` advice is sent only where a person types at a terminal session and there is a shell.
  - In the desktop application, the model is told to suggest giving the project access to a folder on its Environment page, not `/add dir` or `--add-dir`.
  - A run without the browser tools gets a `web_fetch` description and error texts that do not send it to a browser.
  - The reply language rule now yields to a stated language preference.

  New in the SDK: `createWebFetchTool({ browserTools: false })` builds `web_fetch` without any mention of browser tools. `WebFetchTool` is unchanged.

- ca41a3d: Typing that stops partway now ends the `computer_use` batch, so a following Return or click does not run in whatever has the keyboard by then. Hosts can say so with the new optional `interrupted` flag on `WindowInputResult` and on an `ok` `ComputerUseResult`. A host can also implement the new optional `ComputerUseHost.readForCheck`: the tool wraps the reads it makes only for its own checks in it, so they do not count as a look at the screen. On macOS, a key planned before the person clicked or typed elsewhere is no longer sent just because such a check ran in between.
- ca41a3d: A project's further folders now reach its threads and other helper agents, which are also told about
  them. A folder added to a project arrives in open conversations with their next reply, and one taken
  away leaves at once, also for work already running. Approval cards no longer call a file in one of
  these folders outside the project, show the change to it, and the schedule tool counts them too.

  The terminal's helper agents now reach the folders added with `/add dir` or `--add-dir` as well.

  SDK: `QueryAgentConfig` takes `additionalDirectories`, passed to each run.

- ca41a3d: A turn can take the place of the last user message. `QueryParams.replaceFrom`
  names that message; the turn then starts from the conversation before it, and
  the replaced message and its replies leave the history while staying in the
  session log. Files the replaced turn changed are not reverted. The ACP server
  takes the same choice as `replaces` on `session/prompt` and says so with
  `promptReplaces` when the host sets `supportsPromptReplaces`.

  It is refused when newer work follows that message: a later message, a turn
  the runtime opened itself, or a shortening of the conversation.

  The log stores this as a `compaction` record with the strategy `edit`, so
  earlier releases still read it. Also exported: `EDIT_COMPACTION_STRATEGY`,
  `turnsReplacedByEdits`, `indexOfReplacedMessage`, `blockerOfReplacement` and the
  types
  `ReplacedUserMessage` and `AcpPromptReplaces`. Nothing changes for a caller
  that does not pass them.

  `ReplacedUserMessage.readThrough` (optional) also refuses the replacement when a turn or a shortening was written after the message was chosen. In Desktop, a very long message comes back whole when edited after a restart, or Edit says why it cannot, and sending an edited document never writes over a saved copy that was changed since.

- ca41a3d: The `schedule` tool has two more actions: `run` starts a job once now after the
  person agrees, and `history` reports how its past runs went. A host offers them
  with the new optional `ScheduleToolHost` members `confirmRun` and `runNow`, and
  `history` (with `ScheduleRunSummary`); a host without them refuses the action
  with a plain reason.
- ca41a3d: Searching conversations now finds what you typed yourself: your messages, the guidance you sent while a reply was running and your goals, not only replies and tool output. Nothing is re-indexed or rewritten; the words are read from the conversation logs, so an older Namzu running beside this one is unaffected. The first search after a start reads each conversation once and can take longer on a large history. Each search result now carries the conversation's name and date, so the desktop app lists it by name. What the agent's own search of past conversations returns is unchanged. The SDK now exports `readSteeringNote`, the inverse of `formatSteeringNote`.
- ca41a3d: Conversation search now finds accented words in replies the way Find does, so `calisma` matches `çalışma`. It no longer returns a reply that was replaced by editing a message that held only attachments.

  SDK: evidence search takes two new optional fields. `foldText` ignores accents, the dotted and dotless i and the length of white space, and checks every part without index narrowing. `sources` limits the search to the named sources. Both are off by default.

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

- ca41a3d: A `session/prompt` that is stopped before its turn starts now answers `notSent: true` beside `stopReason: 'cancelled'`, so a front end can keep the message instead of treating it as part of the conversation. The field is new and optional; a client that ignores it behaves as before.
- ca41a3d: A turn that a model provider stopped now says why in typed fields. The ACP `turn_ended` update has an optional `failure` (`AcpTurnFailure`: the classified code, the driver's kind, the provider, the HTTP status, whether a resend could work and how long the provider asked to wait), and saved history sent to the desktop app carries the same. `toAcpTurnFailure` is exported. Clients that do not read the field behave as before.
- ca41a3d: **Changed default:** in an application that shows each thread as it starts, such as Namzu Desktop, starting a thread no longer asks for its own approval in the Ask and accept-edits modes. What a thread then does is asked as before. To keep the approval, add `start_thread: ask` under `permissions` in your settings. Strict and plan modes, an `ask` or `deny` rule on `start_thread`, and the terminal are unchanged.

  A project conversation can now suggest threads without starting them: the suggestion shows with a Start button on each, and one to start them all. Pressing sends your go as an ordinary message.

  `@namzu/sdk` adds a `thread_suggestions` member to `ToolFacts`, sent over ACP and admitted by `admitToolFacts`. The CLI adds the read-only `suggest_threads` tool for project conversations of such applications.

- ca41a3d: The terminal's footer and `/context` follow the trigger in force: the size picked for the model,
  `autoCompactPercent`, the provider's own limit, the switch, and a change by `/autocompact` before the
  next reply. The idle summary no longer runs below a size picked for the model. `analyzeContextUsage()`
  takes an optional `bufferTokens` for a host that knows where summarising starts.
- ca41a3d: A thread's request for approval now reaches you even when the project conversation is not replying. The card
  in the project conversation says which thread asks and can open it, stays up after the reply ends or is
  stopped, and Namzu notifies you. **Allow for this thread** on that card covers that thread only; a
  project conversation's own card now says that its standing yes covers the conversation and its threads. A later thread that takes the same name is asked again.

  SDK: `ACPServer` gains `askSessionPermission`, which asks the person of an open session outside any
  prompt, and the `teammate` of `session/request_permission` may carry `title`, `sessionId` and
  `detached` (type `AcpPermissionTeammate`). Older clients ignore them.

- ca41a3d: In a project conversation, every thread your request started now shows under it as a card with its name, where it stands and what it is doing; click it to open the thread.

  `@namzu/sdk` adds a `thread` member to `ToolFacts` (`name`, `title`), sent over ACP and admitted by `admitToolFacts`. The CLI's `start_thread` reports that fact, and `namzu/agents/list` rows of threads carry an added `threadName`.

- ca41a3d: A tool's rules now arrive with the tool, so the first request of a session is smaller.

  `@namzu/sdk` adds two options and changes no default: `createBrowserTools(host, { notes: { browser, browserAct } })` adds a host's own working rules to the two tool descriptions, and `buildAskUserQuestionTool({ description })` replaces the built-in description.

  `@namzu/cli`: how to work the browser is said in the browser tools' descriptions, and the system prompt keeps only which way to read a page, who types passwords and what needs a yes. The rules of the question card, no passwords or secrets included, are in the question tool's description, and the advice on delegating is in the `Agent` tool's description. The rules of the history tools are sent only once something has left the conversation's context. The note about computer use is shorter.

- ca41a3d: A reply that did not go as asked is now described truthfully. A reply lost because the app or its engine stopped unexpectedly says it was interrupted, instead of "You continued without this reply". While the conversation cannot be saved (a full disk, a used-up quota, a read-only folder) a line says so, and says afterwards if anything was lost. When a model declines, a line names it and what is being tried, and only says another model answered once it has. A connection that breaks part way through a reply says the connection was lost, not that the service could not be reached.

  SDK: the ACP turn failure (`AcpTurnFailure`) has a new optional field `cutOff`, set when part of the reply had arrived before the connection was lost.

- ca41a3d: The desktop app's log now says why a reply failed, not only that it did: a short code such as `network`, `rate_limit`, `auth` or `server_error`, the service's HTTP status, and how often the engine had retried. A reply that a provider failure paused is logged too. The log still holds no message text, and nothing on screen changes.

  `@namzu/sdk` adds an optional `stopDetail` (`code`, `status`, `retries`; type `AcpStopDetail`) to `AcpSessionPromptResult`, and to the `data` of a failed prompt's JSON-RPC error. A client that does not read it needs no change.

- ca41a3d: Hosts can opt into `requireFocusedWindow` to check a target window before each input step, including inside a batch. Hosts that omit the option keep their existing delivery behavior.

  Set `TurnConfig.computerCommandPrefix` (new; a fresh `@cu-` prefix with 8 to 32 hex digits for each turn) on a turn that should act once: when only `computer_use` is offered, the step ends as soon as one complete command has arrived, without waiting for the rest of the model's reply. The call is validated and reviewed as usual, and token counts not yet reported are estimated.

  On hosts with window controls and window capture, `requireFocusedWindow` also offers `focus_window_by_title`. Pass the app name and document title to focus a uniquely matching window. Ambiguous and minimized targets are refused. With post-action screenshots enabled, use the returned window image for the next step.

  On macOS, the native computer host can report delivered pointer actions in desktop points through `onPointer`. The callback follows the screen signal setting and carries no typed text or image data.

  The macOS helper skips reactivating a window when Accessibility confirms the exact window already has focus. Foreground keyboard input stops if a previously focused window lost focus or the helper reports a different target.

### Patch Changes

- ca41a3d: A file the conversation made is shown as a card at the end of the reply: its mark, its title, what kind
  it is, and on hover "Open" with "Show in folder" and "Save a copy". A file handed over with
  `present_file` gets one, and so does a document, page or picture that the reply links to, also when a
  script made it. Where two or more cards can be saved, "Save all" saves them one after another. A card
  for a file that is gone stays, with a muted title, and cannot be pressed. A card shows the file the
  reply named by its own path, not another with the same ending, and a file made later does not change
  an earlier reply's cards. The former small chips, their size badge and their right-click menu are gone.

  A path in a reply that holds spaces (for example one under "Application Support") is now pressable like
  any other file path, also when it is written as inline code, and it wraps with the line. A path with
  spaces that a command prints is now found. A command line in inline code is no longer taken for a path,
  and a link or path inside a code block or a picture no longer makes a card.

  The `present_file` description and the desktop prompt now ask the model to hand a finished file over and
  not to write out its internal path. The desktop app keeps `present_file` loaded instead of behind the
  tool search.

- ca41a3d: `computer_use` no longer writes into a password field by the ways that got past its refusal. A value is
  refused for a password field whether `ui_act` named it or `ui_do` chose it, in every application, not only in
  a browser. Keys, as well as text, are refused in a password field of an allowed browser.

  More fields are known to be password fields: a name written with an accelerator mark, a dotted capital I or
  decomposed letters, a field whose automation id says it, and a field inside a control marked or typed as a
  password, also after that region is opened by itself. A control an earlier read showed to be one stays one
  until a whole read says otherwise. `ui_do` acts only on a control it offered its advisor.

  Before it types, the tool reads the window's controls again when the focus may have moved since its last
  read: after anything it sent, text included, after a new screenshot, and at the start of a turn. A call that
  types twice can take one tree read longer each time, and typing that now reaches a password field fails with
  "The focused field is protected. Nothing was typed." A password field found in focus stays refused while a
  later read shows no focused control, and is no longer held against the next field once a read shows the focus
  there.

  A `ui_do` refused inside a batch says "This action was not sent." in place of "Nothing was done.".

  A field is known to be a password field only by what the host reports: its state, role, name or automation id.

- ca41a3d: The provider's own compaction limit now caps an auto-compact size when `contextWindowTokens` is set
  too. Without a size, a set window keeps overriding the limit as before.
- ca41a3d: Switching computer use off now stops a task that is already running: its next look, click or key is refused, also after a wait inside a batch. `namzu exec`, `namzu drain` and scheduled runs read the switch and the Denied apps list again while they run, so turning computer use off or adding an application there applies to them too.

  Stopping a turn, closing an approval request or stopping a voice input ends the wait for a starting computer helper, also while it lists the windows. A start that nobody waits for any more is given up: the Windows downloads, the macOS signing and launch and the last checks of a Linux start end with it.

  A `cursor_position` call made before any screenshot exists returns one, so it is now counted as a call that shares the screen and the screen question is asked first.

  On Windows with the pinned driver turned off and no native helper to fetch, the tool no longer offers double-clicks that PowerShell cannot do. When a start finds that the computer takes fewer clicks than the tool described, the first result says so.

  `@namzu/computer-use` adds the `allowed` option of `SubprocessComputerUseHost`, `ComputerUseOffError`, and an optional `signal` on `resolveManagedNativeHelper`. A given-up Windows start launches neither the computer driver nor the PowerShell fallback.

- ca41a3d: A control from a `ui_snapshot` that named its application but no window is now judged by that application, also where `ui_do` chooses it, and no longer by the last screenshot or the window in front. A browser control of this kind follows the Browser windows setting; under Ask me it is matched to that browser's listed window, and refused where none can be told.
- ca41a3d: Computer use texts now promise only what happens. The app access card says which steps it asks before and that this is no guarantee. Turning computer use on says the Computer Use bar has Full access and acts without asking there, and the bar says so before a task. On Linux nothing claims that your window is put back, and a run without a terminal screen says Ctrl+C stops it.
- ca41a3d: Text a hook adds to a successful tool search now reaches the model. A tool that is not loaded yet no longer uses up one of the limited strict-schema slots a loaded tool needs. A turn that hit a limit keeps the standing instructions in its closing reply after the conversation was shortened. History search now also treats pictures and rich results removed by earlier versions as content that was left out.
- ca41a3d: Fixes around replies that fail part-way. A tool server brought back by hand has its tools, prompts and resources read again. A request that ran a hosted tool is not sent again to fit the context window, whatever class its error has. `collectChatCompletion` counts the tokens of a request that was retried or fell over before writing anything.
- ca41a3d: Reopened conversations read as they happened: no sentence is shown twice, stopped and delegated replies keep their progress notes, and searches and decisions stay in their places. Copy and Read aloud take the whole final answer. A plan with no saved decision is not called approved, a very long saved question is shortened (also by `admitToolFacts` in `@namzu/sdk`), and a file's chip no longer appears above the message that asked for it.
- ca41a3d: On macOS, the computer tool reaches message boxes nested more deeply and captures a window at its own display scale. Protected fields no longer expose their values or accept direct writes. With `requireFocusedWindow`, a batch stops after `type_text` or `set_value` when a click, invoke or Return follows: check the draft first and send it in a separate call.
- ca41a3d: The terminal app loads less before its first screen. The libraries for Microsoft 365 Copilot's
  socket, image generation, a saved MCP OAuth sign-in and computer use are loaded when they are first
  used, and Node's `http` module no longer loads its HTTP client just by being imported. The saved
  provider's driver is loaded in the background once the first screen is drawn. The terminal app now
  asks the network for the Zen model list only after that first screen; the saved copy is still read
  at launch.
- ca41a3d: Scheduled tasks pause, resume and end the same way on every path.

  - `/schedule pause|resume` and the model's `schedule` tool now follow the same rules as `namzu schedule pause|resume`: only a paused task can be resumed, a finished task cannot be switched on again, and resuming drops resource updates that waited while the task was off.
  - A task whose end date has passed, or a one-time task whose time has passed, cannot be resumed. A task past its end date cannot be run with Run now either.
  - Confirming or saving such a task leaves it `expired` and says so. A task no scheduler has looked at yet counts from its last change, so what came due before you confirmed or resumed it is not run.
  - A one-time task no longer stays `active` with no next run: one already stuck like that becomes `expired` at the scheduler's next look, and one that ran for its time becomes `completed` even if it was switched off meanwhile.

- ca41a3d: **Changed default:** the interactive terminal now sends what is piped into it to the model. Before, a launch passed on only its own message, so a script or launcher that pipes something into `namzu` now sends those contents off this computer. To keep them back, do not pipe into the interactive terminal, or redirect its input from `/dev/null`.

  `git diff | namzu "review this"` opens the session and sends the message with the piped text after it, marked as pasted text; with no message, the piped text is the first message. Input over 10 MB or with a zero byte in it is refused with a line saying so (other bytes that are not valid UTF-8 arrive as replacement characters), as is a launch with no terminal to read keys from. When the launch opens the conversation list (`--resume`), the message waits for your choice; if you choose none it is left in the box, unsent. On Windows, input that sends nothing for five seconds is given up on, and a launch message is then left in the box, unsent; a pipe that carries nothing no longer stops `--worktree` or the conversation list.

  A launch message left in the box is still words: Enter sends it and runs no `!` or `/` command in it. What was pasted or piped stays pasted when you set the draft aside, clear it, or open a picker over it, so an `@` inside it still attaches nothing.

  `@`-mentioning a picture or a PDF now attaches it to the message instead of inlining its bytes as text. A provider or model that cannot read it says so in the transcript. PDFs can add up to 20 MB in one message, permission rules that deny reading a file apply, and a message naming such a file while a reply is running waits for the reply to end. Other binary files are named to the model and not inlined, with a line saying why. UTF-16 files with a byte order mark are now read as text.

  SDK: the warning that a model cannot read a PDF or picture, and the refusal of a picture on a text-only model, now look at the person's message even when the host added its own context after it.

- ca41a3d: A Stop is no longer lost when pressed right after Retry: the reply still being prepared is stopped (the ACP server keeps a `session/cancel` that arrives before a host request has started its turn). A dictated message is not sent when a Stop arrives while its model is still being chosen.
- ca41a3d: A tool call whose block closed with no argument bytes no longer runs with all its defaults when the reply was then cut by the output limit, a content filter or a lost connection: it is reported as cut off, and nothing runs. A call that sends `{}`, and a no-argument call of a reply that finished normally, run as before; the latter now starts once the reply ends.

  `RouterAgent` now honours `streamIdleCountsServiceEvents`, so a routing model that shows it is at work is not timed out and billed again.

  After an MCP reconnection whose tool listing fails, `mcpToolset` and `MCPReconnectSupervisor` retry it with the reconnect backoff while the client stays connected, instead of keeping the old tools. `onReconnected` may therefore be called again after it rejected, and `onGaveUp` is also called when it never succeeded.

## 89.1.0

### Minor Changes

- a4a0d81: Adds `COMPUTER_TASK_TOOL_NAME` (`computer_task`), the name of the tool a host gives the conversation model when computer-use screen steps run on another model. Its result pictures are not attached to the transcript, like `computer_use`'s, and a reply that calls it is never started early.
- a7a37dc: Computer-use frames shown in Desktop are sent as JPEG only to an app that says it can show one (`namzu/computer-frame-jpeg`); an older app keeps getting PNG frames. The SDK computer-use tool takes a new optional `observationFormat` for the picture its `onObservation` receives; it follows `screenshotFormat` when absent, so nothing changes for existing callers.
- a7a37dc: `computer_use` now checks its own clicks and can send lighter pictures.

  After a click, double click, drag or scroll whose result carries a new picture, the tool compares the screen before and after: a small grey thumbnail of the whole screen, and a full-resolution area of about 160x100 pixels around where the action landed, so one small glyph drawn by a click on a 4K display counts as a change while a blinking caret or a clock does not. A "before" picture framed at another size than the "after" is never compared. Key presses and typing are never checked. A window drag that moved the window counts as a change too. When neither comparison finds a change, the result says so plainly and names the action: "The screen did not change after this click." (or double click, drag, scroll). The line states what was seen and gives no advice; a change far from the action point is not looked for. The score, its cost and whether the "before" picture was the one the model saw or a fresh capture go into the timing record (`checks`, new stage `local_check`). Turn it off with `localCheck: false`.

  New option `screenshotFormat` (`'png'` or `'jpeg'`, or a function returning one). The default stays `'png'`, so nothing changes for a host that does not pass it. A host that passes `'jpeg'` gets the PNG when it is about 150 KB or less or has a real alpha channel; otherwise the JPEG (quality 80) is also encoded and the smaller of the two is sent. The result data's `mimeType` and the image block's `mediaType` say which one was sent; the picture handed to `onObservation` follows it, so `ComputerUseObservation.mimeType` is now `'image/png' | 'image/jpeg'`, and the context estimate for a JPEG screenshot is read from its own size like a PNG's. New exports: `ScreenshotFormat`, `ComputerUseLocalCheck`.

## 89.0.0

### Major Changes

- 6d35043: `runAgent` no longer stops a turn after 16 iterations or 300 seconds, and its token budget is now 5,000,000 instead of 200,000. A turn runs until the model answers without a tool call, or until a limit you set. To keep the old behavior pass `maxIterations: 16`, `timeoutMs: 300000` and `tokenBudget: 200000`. `DEFAULT_MAX_ITERATIONS` and `DEFAULT_TIMEOUT_MS` are now `0` (no limit) and `DEFAULT_TOKEN_BUDGET` is `5_000_000`; code that read those constants to size its own limits should set explicit numbers. Supervisors derived from an agent directory keep their 200,000 token and 300 second defaults.

  Added `localMachineCapability(options?)`: one capability that gives an agent on the local machine the built-in file and shell tools, background jobs, memory, context compaction and a permission boundary (writes only inside the working directory and `roots`, destructive or out-of-folder shell commands refused with a reason, an `ask` callback or `permissions: 'allow-all'` to change that). `Capability` gains an optional `runtime` field (`backgroundJobs`, `backgroundJobOwner`, `compactionConfig`, `authorizationGate`, `resumeHandler`, `additionalDirectories`), and `runAgent` accepts the same six as options; a capability that tries to set a field another capability already set is refused. Under the default boundary, network tools (`curl`, `nc`, `ssh`, `git push`), shells and `xargs`, inline code (`python -c`, `node -e`, `awk`, `perl -e`), `find -delete`, `ln` and permission changes outside the working folders are refused unless `ask` says yes.

- f3325f4: The brand-pack publisher is now "namzu": `BRAND_PUBLISHER_KEYS` holds the key `namzu-2026` for ids that start with `ai.namzu.brand.`, and the previous key, publisher name and id prefix are no longer trusted. A brand pack signed with the previous key is refused; it has to be re-signed with `namzu-2026` under an `ai.namzu.brand.` id. `BRAND_VOUCHER`, exported from `@namzu/sdk/brand`, is now `'Namzu'`, and the text a signed brand pack shows when it names no voucher reads "verified by Namzu"; code that compared `BRAND_VOUCHER` with the old string or showed it as is sees the new value (pass your own string as `verifiedBy` to keep different text). A brand id may now start with any lowercase domain label, not only `com.`. Security reports go through GitHub private vulnerability reporting.

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- c30aa13: Adds list prices for `google`, `deepseek` and `zen` models, so turns through them report a cost where before they reported none. DeepSeek rows carry the peak price (its off-peak price is half), so an off-peak turn is over-reported rather than under-reported. A model with no row still reports an unknown price. Each vendor in `VENDOR_RATES` now carries the `verified` date its price page was read. Nothing to change in your code.
