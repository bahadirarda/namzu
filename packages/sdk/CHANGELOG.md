# @namzu/sdk

## 94.2.1

### Patch Changes

- d71fab1: Stopping a background job now answers when a program no signal reaches still holds the job's output: one that started a session of its own, cleared its environment and outlived its parent. Before, `kill()` stayed pending for as long as that program lived, and so did what waited on it, such as running a development server anew. The job is now recorded as stopped once the grace a stop allows is over; the program is left as it is.

## 94.2.0

### Minor Changes

- 6c562df: `AutoReviewRequest` takes an optional `askedAt`: the auto-review classifier counts its limit in all (`deadlineMs`) from that time, so a host that spent some of it getting hold of the checking model keeps one limit for the whole check.

### Patch Changes

- 6c562df: A request refused because thinking from earlier turns no longer matches what came before it ("the block is bound to a different conversation") is sent again without that thinking only. The thinking setting stays as it was, and what the model thinks afterwards is sent back as usual, including through a turn whose tool calls are still open. If that is refused the same way again in the same run, no thinking is sent for the rest of the run.

## 94.1.1

### Patch Changes

- 9ac8604: A process that ends while it is still asking your login shell for its `PATH` now takes that shell with it, including when it ends by SIGINT, SIGTERM or SIGHUP. Before, a shell whose startup or exit hooks hung could stay running for hours.

## 94.1.0

### Minor Changes

- 07d3314: New: `readLoginPath` asks the person's login shell for its `PATH`, and `mergeLoginPath` adds its folders to another one. For a program that was started without a shell, such as an app opened from Finder. `loginPathDisabled` says whether `NAMZU_DISABLE_LOGIN_PATH` turns this off. Type: `LoginPathReadOptions`.
- 07d3314: A message the pull request watch sends is one line in the conversation, naming the news (checks failed, merge conflict, review comments); press it to read the whole text. The model is given the same words as before. The engine keeps the mark with the saved message: `UserMessage.notice`, and `notice` on an ACP prompt. Messages saved earlier are drawn as before.
- 07d3314: The working line says "Running Stop hooks…" when the hooks that run at the end of a reply are still running after a second, until they end.

  For a host of the SDK: `AcpSessionUpdate` has a new kind, `stop_hook`, with `running` true when such a hook begins and false when it ends; nothing else of the hook is carried. An exhaustive `switch` over the kinds needs a case for it. The events of a `turn_end` hook (`plugin_hook_executing`, `plugin_hook_completed`) now reach the query's reader while the hook runs, not after it.

### Patch Changes

- 07d3314: Reading the login shell's `PATH` sets `DISABLE_AUTO_UPDATE=true` for that one shell, which tells a shell framework such as Oh My Zsh to skip the check for its own update. That check takes time, and when the shell does not answer within the limit, the folders of your version managers are missing for commands. Your terminal and the commands that run later do not get the variable.
- 07d3314: `grep` no longer answers "No matches found" for a file it did not read. A file over the size limit is named as not searched, a binary file given as the path is said to be one, and neither makes the result suggest `include_ignored`. A named file is now read up to 64 MB, as a folder search already did with the bundled ripgrep, and the description states both limits. An `include` that starts with `!` now leaves those files out, as in ripgrep; before, it matched nothing. Files that `include` or `type` leave out no longer count toward the 50,000 a search reads or the number it says it searched.

  Tool texts now say what the code does: `glob` and `read` say that folders and links are listed with a shell `ls`; `write` takes an absolute or a relative path; `edit` and `write` no longer say a shell read does not count; a saved Office download that `read` opens is said to be read with `read`, and a saved `.doc` or `.ppt` is still sent to the shell; the hint for a missing program names `type`, which needs no approval where `command -v` did; `bash` says that git in a `workdir` asks, names `git -C <absolute path>`, and says that bypass mode leaves the sandbox unasked. The note on a search from the top of a disk now covers recursive `grep` and `rg`, and a command moved to the background.

  In the coding-agent doctrine the rule to prefer the dedicated tools and the rule on where to search moved from `CODING_AGENT_WORKING_SECTIONS.changingCode` to `.evidence`, so they apply to a question too. A host that dropped `changingCode` and added `CODING_AGENT_DEDICATED_TOOLS_RULE` back itself should stop adding it.

## 94.0.0

### Major Changes

- bd5ece6: A look-only call that has to be reviewed no longer waits for a look-only call that began while the reply was still arriving. With `perCallReview` the two now run side by side, as they already did when neither had begun early.

  A `bash` or `powershell` tool marked `executionBarrier` is a boundary only for the lines that change something. A line that only looks and stays in its folder, which the tool's `isConcurrencySafe` accepts, may overlap other such calls, so an `ls` asked for together with a long search answers at once. A line with `cd`, and every call that changes something, still waits for everything before it and still holds everything after it. `executionBarrier` on any other tool is unchanged. To keep every line of such a tool a boundary, as before, give it an `isConcurrencySafe` that returns `false`: `{ ...BashTool, executionBarrier: true, isConcurrencySafe: () => false }`.

  A look-only `bash` line that names `.`, or a word such as `export`, as an argument now also starts while the reply is still arriving. A refusal that ends the turn now also stops a call that began early.

- bd5ece6: A recursive `grep` in a `bash` command is answered by the bundled ripgrep, so a search over very many files ends in seconds instead of running into the command's time limit. Options, patterns, output and exit status are grep's. A call that cannot be answered equally still runs the `grep` on the machine: among others one with a class such as `[[:space:]]`, one with very many paths, and, where the locale is not UTF-8, a pattern that depends on what one letter is.

  Such a search leaves out version-control folders and files that a `.gitignore` in the searched folders names, unless they are given as the path, and it reads a file only up to its first binary data; the tool's description says so. A file that cannot be read is reported in ripgrep's words. This applies on macOS and Linux outside a sandbox; a `grep` without `-r`, every other command and Windows are unchanged. A caller who relies on a recursive `grep` that also reads ignored files sets `NAMZU_NO_BUNDLED_RG=1`, which keeps the machine's own `grep` as before.

## 93.6.0

### Minor Changes

- c097b75: `prepareStep` can set the reasoning effort and the inference speed of the request it prepares, with the new optional fields `effort` and `speed`. `null` sends none, a missing field keeps what the turn was configured with. Either may also be a function: it is called when the request is put together, after a message that arrived meanwhile has joined it. This lets a host apply a level a person changes while a turn is running, without ending the turn. A turn that sets neither sends the same requests as before.
- c097b75: A message you send while the app's browser runs several steps in one go now stops the steps that are left: the running step finishes, the message is read, and the work goes on from there. For package users: `ToolContext` and the query parameters have a new optional `operatorWaiting`, a look at whether a message is waiting that takes nothing from the queue. Where a host passes it, a `browser_act` `steps` call ends early, successfully, and the other browser acts of the same model response are not run.

### Patch Changes

- c097b75: A request moved to another model during a turn (a model picked while a reply runs, or a refusal fallback) no longer carries the reasoning effort when the provider names no levels for the new model but does for the old one. Before, the level went along unchanged and a driver that refuses it, Anthropic among them, failed the reply.

## 93.5.1

### Patch Changes

- bc2ef21: computer_use: a key or typed text sent after only a window's controls were read goes out in that call, into that window, instead of being held back for a screenshot and a second send. Clicks, scrolls and drags still wait for a picture to aim on, also in later calls. Where the window's application is not known, the key is held back as before, and where the window's picture names an application the tool does not type in, it is refused.
- bc2ef21: computer_use with `requireFocusedWindow` (the floating bar and voice panel) runs a batch through: it no longer stops between typing and Enter, a click or a button, or between a click and the keys after it, so those steps do not have to be sent again. Each step is still checked as before: the exact window must be in front, a password field refuses keys, typing that stopped partway ends the batch, and the question before sending, deleting or paying is asked first.
- bc2ef21: computer_use: an input that went out and could not be read back is answered `sent`, followed by the host's fact where it has one, instead of `sent, not confirmed` or `sent, no effect seen` with advice to check before repeating or to send again. A host that answers pointer or key input with a plain ok reads `sent` too, not `done`, and so does a control action on a host that does not classify it. `done, verified` still means the result was read back, failures keep their words, and the result data is unchanged.

## 93.5.0

### Minor Changes

- 77189df: `DiskPalStore` now passes a second argument to `secureDirectory`: `created` is `true` for a directory the store has just made. A host whose privacy step reads a directory before writing it can skip that read. A hook that takes only the path needs no change.

## 93.4.0

### Minor Changes

- 8183a44: In a desktop conversation, a reply that loses the network now waits for it and goes on where it was, as in the terminal, and its line reads "Waiting for the network". It stopped after about three minutes, and stopping ended the background agents still waiting beside it, shown as cancelled. Stop ends the wait at once. A model server on this computer or the local network, and a conversation with a fallback provider, keep their counted tries.

  The protocol's `provider_retry` update has a new optional field, `waiting`, set to `"connection"` for a try that is waiting for the network, and those tries are no longer counted in a failed reply's `stopDetail.retries`.

- 8183a44: A turn's time limit (`timeoutMs`) no longer counts the time its own request had no connection to the provider, when the turn waits for it (`retry.connectionWait`). A turn that waited out a long outage is no longer ended for the outage, and the checkpoint's `guards.elapsedMs` leaves the same time out. The exported `CheckpointManager` has a new method, `discountElapsed(ms)`.

## 93.3.0

### Minor Changes

- ab52de9: A host that shows a reply's citations as a list of its own can say so with `webSearch: { mode: 'live', sourcesListedByHost: true }`. The Anthropic driver then leaves the list of cited addresses out of the reply's text. Without the flag nothing changes: the driver still adds them. A driver that returns no citations ignores it.

  A `Citation` now carries `answerOffset`, the place in the reply's text where the passage it supports begins, when the provider says which text it cites. The Anthropic driver sets it.

  When a reply goes to a model or provider other than the one that wrote it, or into a compaction summary, the cited addresses its text does not say are added to the copy that is sent, so the next model can still open them. Stored history is not changed.

  New, from `@namzu/sdk/reply-sources`: `withoutListedSources(text, addresses)` returns a reply without the `Sources:` block of bare addresses the Anthropic driver adds under it, when every one of them is in `addresses`; a list the reply wrote itself is left alone. `withCitedAddresses(text, addresses)` returns the text followed by those of the addresses it does not say, as that block.

## 93.2.0

### Minor Changes

- a3c7fb4: A file written over now has a copy button for its new content in the opened step, live and after reopening. The SDK adds `writtenContent` and a `written` field on the first `tool_call` update of a `write` call, holding the whole content up to 64 KiB; longer content is left out rather than cut. A reopened conversation gives back up to 256 KiB of such content, the latest writes first.
- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.
- a3c7fb4: `task_create` and `task_update` now report what they did as `ToolFacts` of a new kind, `task_change` (the change and the task's subject); `todo_write` reports it when the list is written empty. A host that switches over every facts kind meets one more.

  In the desktop conversation the line for an earlier reply's task changes says what changed, such as "Completed task · Write the parser", and opens to one line for each change when there are several. A list written whole still reads "Updated tasks", and so does a conversation saved before this.

## 93.1.0

### Minor Changes

- f0c3d3b: The Browser pane lists the development servers of the project's `.namzu/launch.json`: run one, stop one, open its page, or ask in the conversation for the file to be written. Running one from the pane goes through the same rules, hooks and permission mode as a command the agent runs, and asks where they say so. A server you run this way starts no reply of the agent's when it ends; the agent hears of it with your next message. In Background tasks a server carries its name and address and opens its page.

  `@namzu/sdk` adds `shellLineToolEscalation`, and an `outsideTurn` field on an ACP permission request for a question that belongs to no reply. `@namzu/cli` serves `namzu/dev-servers/list`, `run`, `stop` and `log` to the desktop application.

- f0c3d3b: Rewind a conversation in place, and undo it.

  In the desktop app, "Restore conversation" now puts the message and its files back in the box and shows the conversation as it will stand. Nothing changes until you send: sending leaves the earlier message and everything after it out of the conversation, and a line marks the place with "Undo rewind" and "Redo rewind", also after a restart. Files are not touched unless you choose to restore them. It was a new conversation before; "Branch" still starts one. With an engine that cannot undo it, "Restore conversation" keeps opening a new conversation.

  For code that uses the packages: a `replaces` prompt may set `rewind: true`, and the session log then records a `conversation_rewind` record beside the edit, marked ignorable so that older readers still read the log. The command line host offers `namzu/conversations/rewind-switch`. Its history rows say why a message cannot be rewound to (`rewindRefusal`), and the SDK exports `turnsLeftByRewinds` and `followCopiedHistory` for readers that work from records.

## 93.0.0

### Major Changes

- e1f9daf: In the desktop app, Namzu can now start a project's development server. It is set up in `.namzu/launch.json`, written by you or by Namzu. The server starts as a background command after you have been asked about its full line like any shell command, and its page opens in Namzu's tab of the Browser pane once the port answers, unless a permission rule denies the browser tool. A server that answers late does not take the place of another site open in that tab: it gets a tab of its own. A port something else holds is named and left alone, and only a server Namzu started is ever stopped. A new worktree gets the file when Git ignores it.

  The line that is asked about holds the values of the entry's `env`, not only their names, so they are shown wherever that command is shown and saved with the conversation. Keep secrets out of `env`.

  Breaking in `@namzu/sdk`: `.namzu/launch.json` is no longer a protected path, so `isProtectedPath` and `isPersonOnlyProtectedPath` answer `false` for it and a write to it is reviewed like any other file of the project. A host that wants it asked about writes its own rule for that path. `BackgroundJob` also gains `pid`, the process the registry spawned for the command.

### Minor Changes

- e1f9daf: A connected server can now ask you to open a page: the terminal and the app show who asks, the message and the address, and open it only when you agree. When a call is refused for lack of a sign-in, you are offered one and the call is made again. The app shows a line in the conversation while a service asks you something.

  SDK: a resource or prompt tool that fails with HTTP 401 says so in `data.code` (`mcp_sign_in_required`). `MCPClientConfig.onUrlElicitation` answers URL-mode requests; with it set the client declares the `url` elicitation mode.

- e1f9daf: When a connected server offers skills, its page in the app has a switch for them, and the terminal has `/mcp skills <server> on|off`. They stay off until you turn them on.

  SDK: `offersMcpSkills` is exported.

- e1f9daf: A connector's page now lists its tools and lets you set each one, or a whole group, to Always allow, Needs approval or Blocked. A blocked tool is not offered to the model from your next message. A tool you always allow is asked about again, with the reason, when the server changes it. An always allow does not widen a scheduled job's permissions, and a connector set to ask before every use offers none. What you choose is about the connector's own tools, not those of a server a plugin starts under the same name. The choices are kept in `mcp-tool-choices.json` in the Namzu folder; while that file cannot be read every connector tool is asked about and hooks call none.

  SDK: a tool may give `approvalReason`, and a predicate permission rule may give `askReason`; what each says is shown with the question. `mcpToolFingerprint` is exported.

- e1f9daf: A development server's page stays in front of the reply that started it: its next look at the browser reads that page, not a tab you have in front, and the page is not closed when the reply ends.

  `BrowserCallOptions` gains `keep`: a host does not close the tab of an `observe` call that sets it when the turn ends. `@namzu/browser` honours it, and there a call that names no turn no longer takes the lead away from the reply whose tab is in use.

- e1f9daf: `tool_progress` can now say that a shell command's process has ended (`ended: { failed }`, also accepted by `ToolContext.report`). It is live only and needs no session log write, so the terminal shows the command as over at once, even while a slow disk is still recording its result. `tool_completed` follows as before. A host that counts progress reports will see one more per finished command.
- e1f9daf: A file a connected server returns is now saved in a folder for the conversation, and the reply names its path. A tool that declares file inputs (`anthropic/fileInputs`) receives the file itself: you are asked before the first file goes to each connector. Only files the conversation may read are sent, up to 7 MiB each; a rule that asks before a file is read asks before it is sent. Reading a server's resource now gives the model its text, and saves a binary one, where both came back empty before.

  SDK: MCP toolsets accept `files` hooks (`McpFileHooks`), and `declaredFileInputs` is exported.

- e1f9daf: `ToolFacts` has a new kind, `findings`, with the exported `ReviewFindingFact` entry type: what a review reported, one record per finding with its file and line. It reaches a host live and with a saved conversation like every other fact. A host that switches over every `ToolFacts` kind needs a case for it.

### Patch Changes

- e1f9daf: On macOS and Linux, a program that a command started and left running (`server &`) can go on printing after Namzu closes. Before, its next line ended it, because Namzu held the only reading end of its output. What it prints is still discarded.
- e1f9daf: `@` also names an earlier conversation of the project, by its title. The model reads it with the new
  `read_past_conversation` tool, a page at a time, as a quoted record: what was said there, not what
  tools returned, and never as instructions. With "Search and reference conversations" off, no
  conversation is offered and the tool is not there. In the terminal they are listed once you type part
  of a title.
- e1f9daf: A reply that was on the screen when the app was closed is there when the conversation is opened again. Closing while the reply was still being written, or just after it appeared and before the turn ended, could leave only the line saying Namzu had been closed. It comes back with the sources it cited. A reply the provider declined, or one withdrawn to be asked for again, is not brought back. For SDK hosts: a turn closed by its consumer records `message_completed` for the open message, and a reply the provider filtered now has the stop reason `refusal` also when it was the closing reply of a limit (it said `forced_finalize`).
- e1f9daf: On macOS, Stop and a command's time limit now also end a program the command started in a session of its own, confined commands included. A program an earlier command left running with `&` stays, and so does an application the command opened. One case can still be missed: a program of the system itself whose parent had already ended, because macOS shows nothing that ties it to the command.

  Stopping a background job or a command in a terminal now also forces a program that ignored the request to end, after its three seconds of grace, even when the program had closed its output.

## 92.2.0

### Minor Changes

- 7e97c0e: A formula the file holds no value for could be worked out wrongly without any error. The faults listed here are fixed, and where this reader cannot tell what a spreadsheet would show, the formula is now left without a value.

  What was wrong: a formula that needed another such formula could read a cell from the wrong sheet; a range beside an operator, as in `SUMPRODUCT((A1:A3="y")*B1:B3)`, used only its first cell; `SUM` and `AVERAGE` added up past an error; text was compared with regard to case, the dotted and dotless `i` then counted as one letter, and an empty cell did not equal `""`; `SUMIF` with a list of criteria added up nothing; `ROW` and `COLUMN` over a range gave the first row or column only; a date written as `05.03.2024` was read month first; text functions saw the binary number, so `LEN(0.1+0.2)` was 19; `TEXT` rounded halves wrongly; `0^0` was 1; `COUNTIF` with `"*"` counted numbers; a criterion with many `*` could take minutes; and several functions (among them `EDATE`, `WORKDAY`, `ISOWEEKNUM`, `FLOOR`, `CEILING`, `ROUND` and names of up to three letters) gave a wrong result.

  What you will see instead: `(not worked out)` for a formula this reader cannot answer, and for every formula that reads it. That includes:

  - functions it no longer offers because it could not vouch for them, `SUBTOTAL`, `AGGREGATE`, `OFFSET`, `INDIRECT`, `SWITCH`, `MODE` and `PERCENTILE` among them;
  - a name that stands for a constant or a formula, and a range used where one value is expected outside `SUMPRODUCT` or an array formula;
  - what depends on the locale or the computer: a date in text that is not written year first, a `TEXT` format with a locale tag or letters of another language, the order of accented letters, and `CHAR` or `CODE` past 127.

  Opening the file in a spreadsheet application still works them out. `SUMIFS`, `COUNTIFS` and their kin now show `#VALUE!`, as a spreadsheet does, for ranges of different shapes.

  For SDK hosts: `SpreadsheetCell` has a new optional `notWorkedOut`. Such a cell has the value `null`, which does not mean it is empty.

- 7e97c0e: Auto mode gives one safety check 90 seconds in all. A check that stopped answering could hold a step for over three minutes before it was refused, and twice that before you were asked. A check that is slow but still answering is stopped at 90 seconds too, and counts as one with no verdict. Each attempt that is tried again is now written to the log.

  For SDK hosts: `createAutoReviewClassifier` takes a new optional `deadlineMs`, the longest one review may take across both passes and every retry. Without it only the per-pass limits apply, as before.

- 7e97c0e: A scheduled task made in a conversation of the app can go on there. Ask for it when the task is made, or turn off "Start each run in a new conversation" in its edit form: each run is then a new turn in that conversation, with its history, under the task's own permissions. A new conversation for each run stays the default.

  A run waits while the conversation is replying or waiting for you. Archiving the conversation pauses the task. The conversation's details list the task with its next run.

  Such a task is saved in a newer job format: an older background scheduler on the same machine leaves it alone instead of running it somewhere else. Update it to run the task.

  For SDK hosts: `ScheduleToolHost.conversationRuns` offers the choice to the schedule tool, and the job draft and changes carry `newConversationEachRun`. A host without it sees the tool unchanged.

- 7e97c0e: `web_fetch` now reports a new `page` kind of tool facts, with the address the text came from, when it really read a page. An HTTP error, a redirect notice or a file that is not text carries none.
- 7e97c0e: `save_memory` and `update_memory` now report the note's text in a new `memory` kind of tool facts, on success and, with the reason in `error`, when a name conflict or a missing note kept it from being saved. A rejected or secret-bearing note is not reported.
- 7e97c0e: The facts of a `notebook_edit` call now say which cell changed: `ToolFacts` of kind `edit` has an optional `cell` with what happened (`replaced`, `inserted` or `deleted`), the cell's type and its source (the first 20,000 characters). `ToolNotebookCell` is exported.

### Patch Changes

- 7e97c0e: A web search asked for in the same reply as another tool call now runs. The service runs such a search on the next request, and it was left out of that request, so the search never ran and the model asked for it again. Finished searches also stay in later requests when the reply's thinking text was left out or the reply wrote no text. The search's activity is reported once, under the step that asked for it. It is still left out, and the model may ask again, when you write during that step, when new project instructions arrive with its results, or when the turn is at its last step.
- 7e97c0e: A server or other background command that Namzu started only to check something now counts as work to stop once the check is done. One you asked for, or are using, keeps running. Stopping one that was only its own check is no longer announced. The note about running work no longer tells the model to leave a background command alone; it still tells it not to poll it.
- 7e97c0e: Asked to check a formula in a sheet, Namzu is told to calculate it rather than to drive a spreadsheet application, unless you ask for the application. The `read` tool says that it works out formulas the file holds no value for.

  Two faults in that calculation are fixed: `INDEX` over another sheet read the cell from the formula's own sheet, and a formula over a whole column or row, such as `=SUM(B:B)`, did not finish.

  A worked-out value also treats empty cells as a spreadsheet does in more places. `COUNTBLANK`, `COUNTIF` and `COUNTIFS` count the empty cells of a whole column or row to the end of the sheet, and `COUNTIF` and `COUNTIFS` count one only when the criterion takes an empty cell. `MEDIAN`, `SMALL`, `AVERAGEIFS`, `MINIFS`, `MAXIFS` and some other statistical functions no longer read an empty cell as 0.

- 7e97c0e: The screen tools now say before they are loaded that they are not for what a command, a file, a test or a browser can do. `computer_use` reads the order "a connected tool or a command line before the screen" ahead of the sentence that sends screen work to the screen, and `computer_task` carries the same order, with a native app as its example. The control bar's wording is unchanged.
- 7e97c0e: A `web_fetch` call is now labelled with its whole address (up to 2,000 characters) instead of the first 120 characters, so a host can link to the page.
- 7e97c0e: Namzu is now told to close what it opened only for its own work, such as an app, a window, a tab, a server or a simulator, when that work ends, also when it failed. After a stop it is told to do so in its next reply, unless it goes on with that work. What was already open, what you asked it to open or start, what you are using or should see and anything with unsaved changes that are not its own stay, and it says what it could not close. When a port is in use, it is now told to stop the program holding it only if it started that program, and otherwise to use another port.

  This is an instruction to the model, not a step the program carries out, so it is not a guarantee. It is part of the working rules of `@namzu/sdk` (`CODING_AGENT_WORKING_SECTIONS.finishing`) and reaches sub-agents too.

## 92.1.0

### Minor Changes

- 9a6a41d: In the desktop app, when the agent notices a task outside what you asked for, it can offer it instead of doing it: a card at the top right of the conversation with one press to start it in a new conversation (in a worktree where the project allows it), do it here, or dismiss it. The current reply is not interrupted and nothing starts by itself. The SDK adds the `task_suggestion` and `task_withdrawn` kinds to `ToolFacts`.
- 9a6a41d: On GPT-6 models, the agent can now ask you a question and keep working instead of waiting for you. The question stays above the message box until you answer or skip it (in the terminal it is one line you open with shift+left, and it stays only while Namzu is open), and your answer arrives as your next message, including while the reply is still running. Other models are not offered this, and runs with nobody to answer are told so.

  The SDK adds `buildAskUserQuestionAsyncTool`, `ASK_USER_QUESTION_ASYNC_TOOL_NAME` and an `async_questions` kind to `ToolFacts`.

## 92.0.0

### Major Changes

- 673c8c5: A tool call that needs no question now starts as soon as its arguments are complete, while the rest of the reply still arrives. Before, only plain reads started early.

  **Changed default:** `streamingToolStart: true` (the default) now also starts calls that change something, when an authorization rule allows them or the new `approvesUnasked` option says your `resumeHandler` approves them without asking. Such calls run one after another in the order written, and results reach the model in that order. A call that needs a question, and everything after it, still waits for the reply to end. So does every call that changes something when the turn has a `maxToolCalls` limit, a `post_llm_call` or `post_tool_batch` hook, or `perCallReview.askTogether`, and a terminal tool always does. Pass `streamingToolStart: 'read-only'` to keep the old behaviour, or `false` to start nothing early.

  When a reply that has run such a call breaks, is stopped or is declined, the call and its result are kept in the conversation and the request is not sent again without them. A call that ran before the process died is told to the model by the next turn.

  Also new: `QueryParams.approvesUnasked`, `PluginLifecycleManager.hasHooks(event)`, `beforeReply` on a `tool_executing` event, and `ran` on a `tool_review` request (the calls it leaves out because they had already run).

### Minor Changes

- 673c8c5: A refused call's `failure` facts carry `refusedBy` (`permissions`, `auto_mode` or `hook`) when the
  engine wrote the refusal. The `note` of a refusal that begins "Refused:" is now its first sentence
  without that word: the rest is direction for the model, which still receives the whole text.
  The refusal of a call that kept failing the same way names nobody: no permission made it.
- 673c8c5: A search that finds nothing is no longer read as a failure in PowerShell or in the background:
  `powershell` returns success with an `exitNote` when `rg`, `grep`, `egrep`, `fgrep`, `git grep` or
  `git diff` itself exits 1 and PowerShell reported no error on the way, so a program that is not
  installed stays a failure. A finished `bash` `BackgroundJob` carries the same `exitNote`; a
  PowerShell job never does. The notice the model gets for such a job says it completed.
  `backgroundJobs.adopt` accepts `shell: 'powershell'`. A real failure is
  unchanged.
- 673c8c5: `toolInputForDisplay` also returns the arguments of a `skill` call (bounded, with secrets hidden),
  so the session updates and saved rows of a skill load carry them.
- 673c8c5: **Changed default:** Full access and auto mode now ask before a computer step that sends, deletes or pays. Until now such a step ran without a card there. This holds in the terminal, in the desktop app and in the control bar with Full access, for a single step, a step inside a batch and a computer task. The card is the one every other mode draws, answered once each time: no allow rule, hook or earlier yes waives it, and there is no setting that brings the old behaviour back. A spoken task that was marked to be asked about, and that you allowed on its card in the control bar, is still asked about at its step, where the card names the act. A rule that denies the step still denies it. A run with nobody to ask (`namzu exec`, a scheduled or drained run) does what it did before.

  In these two modes a step is taken for one by what the model says of it (`commits`), or, where it says nothing, by a sending or deleting key (Ctrl or Cmd with Enter, Delete, Shift+Delete, Ctrl+Shift+Delete) or by words for sending, deleting and paying in the control's name or in the step's stated purpose. A step that says `commits: false` is not asked about. A key, or a click at a place on the screen, that a live voice session makes itself is judged otherwise: it is asked about where the voice model marks it as sending, deleting or paying, and the control's name is not read for it. Closing, quitting, signing out, accepting, confirming and formatting are not asked about there, and neither is writing a value into a field.

  Space and Enter are judged by the control that has the keyboard, as a click on it would be: after focusing a Send or Delete button, pressing either one is asked about first, and so is typed text that would press it, with a line break or with nothing but spaces. In a text field they go as before. Where only a look right before the key shows what has the keyboard, as after a Tab in the same call, the key is not sent and the model is told to run it on its own, which is asked about.

  A delete key also removes text while it is edited, and there it is not asked about. The focus is looked at right before the key goes: where no text field is seen to have the keyboard, the key is not sent, and the model is told to run it on its own, which is asked about. Where an application's controls cannot be read at all, that costs one refused attempt before the question.

  The modes that ask anyway keep the wider reading: a step that closes, quits, accepts or confirms, and every delete key, is asked about as well, and a rule or an earlier yes does not waive that either.

  A step whose control read otherwise, or had not been read, when it was checked is not sent. A shortcut counts however it is spelled, and so does choosing such an entry from a drop-down list. A step that asked for a control by a description, and turned out to mean one that has to be asked about, is not pressed: the result tells the model to name the control. `commits` can now also be said of a drag and of a file chosen in an Open or Save window.

  SDK: `createComputerUseTool` takes `confirmCommits`, off by default, which makes the tool require approval for such a step in every mode (`ToolDefinition.requiresApproval`); a call from inside `run_code` is then refused, as other calls that require approval are. The new `askOnlyCommits` tells it, at each judgement, that the person chose a mode that asks only about sending, deleting and paying. While `askOnlyCommits` answers true, a step that says nothing and only focuses a control or scrolls to it is not reported by `consequence`. The description of a tool given `askOnlyCommits` names only sending, deleting and paying as things to ask about first in a browser window.

- 673c8c5: A switch or check box is no longer pressed back by mistake. A step that toggles one can say how it should stand (`value` "on" or "off"): it is read right before the press, and nothing is sent when it already stands that way. A switch that changes slowly is now read for about a second after the press, without pressing again, so the result says how it ended up. `UiSnapshotOptions` gains `offStates`, which asks a host to mark a switch that is off as `unchecked`.
- 673c8c5: Whether a `computer_use` step is put to a person before it runs is now decided by what the model declares, in any language. `ui_act`, `ui_do`, `mouse_click`, `key` and `type_text` take the optional `commits` field that `ui_named` already had: true when the step sends, deletes or pays.

  - `commits: true` asks: for a control by ref, name or description, for a click at a point, for any key, and for typed text. Before, a control named in another language, a click at a point and Enter never asked.
  - `commits: false` does not ask, even where the control's name holds a word such as "Close" or "Delete", or the key is Delete or Ctrl+W.
  - In the desktop bar's shorthand, which cannot carry the field, the model is told to make a committing click or key as an ordinary `computer_use` call.
  - The CLI's approval screen reads a step with `commits` as it reads one without.
  - A step without `commits` is judged as before, by its key or by English and Turkish words in the control's name or the step's intent.

### Patch Changes

- 673c8c5: With computer use, the model is now told to look at the address bar before pressing Enter and to remove an ending the browser added to the typed address, so an older page from the browser's history is not opened in its place.
- 673c8c5: `admitToolFacts` keeps `shell: 'powershell'` on a command's facts, so a host no longer draws a
  PowerShell command as a POSIX one once its facts have been admitted.
- 673c8c5: A call that never ran because the turn was stopped, or because its question got no answer, is no longer reported as blocked: the app no longer says the action is not allowed, or counts it as not allowed. In the SDK its `tool_completed` event carries no `blocked` failure facts.
- 673c8c5: A read that started while the reply was still arriving could be run a second time when the model wrote its arguments with other spacing or escapes than the finished reply carries. It now runs once.
- 673c8c5: On macOS, text typed with no window named now stops when another app takes the keyboard between two characters, and a space is not sent once the keyboard has moved onto a button. A drag in a window does not let go on a password field that came under it on the way: its button comes up where it started, and a drag that did not go out whole is reported as not sent or as partway. Without the helper, text cut short at a password field now ends the batch. When the helper does not answer after a click, a drag, a key or typed text was asked for, the result now says the input may have been sent, instead of failing as if nothing had happened.

  After a press on a control by ref, `computer_use` waits for and returns the window that control is in, also when another window was read in between. After `ui_do`, a later step that names a control looks in the window the press went to.

- 673c8c5: A password field is no longer pressed. On a Mac, a press by reference, a click or a drag that lands on one is not sent, and the model is told that it is a password field and that the person does this step. Where the Mac accessibility helper is not available, no key or text is sent while a password field has the keyboard, and a click on one is looked for first, which adds a short moment to each click there. A press on a control the application marks as a password field is refused on every system. Focusing such a field still works, so that the person can type into it.
- 673c8c5: The notes a page snapshot adds about options not listed and about a cut page state the fact only, so
  a person reading the step is no longer shown directions written for the model. The browser tool's
  description tells the model how to reach the rest.
- 673c8c5: A call that was refused or declined keeps what it was about. A refusal by policy now records the
  file, command or query for a saved conversation (`savedPresentation`, which live hosts ignore), and
  a declined call whose tool describes nothing of its own, such as a web search, is named by its query
  instead of by the tool.

## 91.1.0

### Minor Changes

- 5b6fc27: The view of a `browser`, `browser_act` or `computer_use` result that the ACP bridge sends to a host no longer carries the text meant for the model: the untrusted-content frames are removed (their content stays) and so are the sentences that tell the model which call to make next. What the model receives is unchanged. A browser result shown because the browser pane could not be used is saved and shown the same way. A hosted web search now says what it is looking for while it runs.

  New: `ToolPresenter.holds(name)` says whether a tool of that name exists (optional for your own presenter), and `toolInputForDisplay` takes `{ unknownTool: true }` so a host can show what a call to a missing tool was asked, with secrets hidden.

- 5b6fc27: A single hook can be turned off without being detached. `PluginHookDefinition` has an optional `enabled()` asked each time its event fires, and `ShellHookOptions` an optional `enabled(event, entry)` that sets it. While it answers false the hook does not run and no `plugin_hook_executing` event names it. Absent, every hook runs as before. `listHooks()` marks one that is off with `off: true`, and an inline shell command of a skill waits for no answer from it.

### Patch Changes

- 5b6fc27: A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

  - **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
  - **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
  - **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

  Prices of newer models stay "not known": no model list states them.

## 91.0.1

### Patch Changes

- b0c481d: The writable Python layer is no longer emptied and rebuilt when it is looked at while its own record is being rewritten.
- b0c481d: The session index follows its logs more closely. Conversations of a project whose folder was renamed, or of a copied home, are now filed where their logs are, so they are listed under the new name. A conversation deleted in a copied home no longer keeps its row because the original home still has the file. A log deleted while it is being read no longer leaves a row behind or ends a catch-up early, and two processes reading one log no longer leave the index short of its last records.
- b0c481d: The session index no longer drops the row of a conversation that another process created while it was catching up, and a refresh whose rows were removed under it reads that log again from the start. Before, this could refuse a write with "The records for session … start at seq 2, which does not continue the indexed head (seq 0)", for example when moving a conversation to a project that had just been opened.

## 91.0.0

### Major Changes

- c917475: A command is over when its own process is over. What it leaves running no longer holds the call or the background job.

  - A foreground `bash` or `powershell` call, and `execHostShell`, now answers about 0.1 s after the shell exits, with the command's own exit code. Before, a program it left running could hold the call until it had been quiet for 1.5 s, or until the time limit, when the command was reported as timed out and the program was killed. The program now keeps running and what it prints from then on is read and dropped. The local sandbox answers at the same moment; before, it waited for the output to close.
  - Changed default: a background job (`run_in_background`, or a command moved there) now ends when its command's process exits. Before, it stayed running until every process of its group had gone and its output had closed. A program the command left running lives on, and stopping the job or quitting no longer reaches it. To keep the old behaviour, have the command wait for what it starts (`server & wait`).
  - Changed default: `bash` and `powershell` no longer refuse a long or chained leading `sleep` (`Start-Sleep`), and where there are background jobs a command that starts with one moves to the background at its time limit instead of being killed.
  - A program left running that prints after the host process has exited gets a broken pipe. Redirect its output to a file if it has to outlive the host.
  - A command moved to the background before it printed anything now says that it has no output yet.
  - The local sandbox closes a command's standard input, so a command that reads it gets end of file instead of waiting for the time limit.
  - The end of a call that ran beside the reply is now reported while the provider is quiet and while a tool review is being answered, not with the next piece of the reply or the answer.

- c917475: Three fixes for a command that moves to the background while it runs (at its time limit, on the person's request, or so that their message can go first).

  - Changed default: `BackgroundJobRegistry`'s `maxJobsPerOwner` (8) no longer applies to such a move, only to starting a job. With the list full, the command was stopped instead, as timed out at its limit. The moved command is counted, so starting another job is refused until the count is under the number again. The refusal then says how many are running. A host that wants the old behaviour can throw from the `adopt` it hands to the tools when its own count of running jobs has reached the number.
  - The job's start time is the command's own start, not the moment it moved, so elapsed times and the exit notice count the whole run.
  - `wait_for_job` with `output_stream` now finds lines of a moved `bash` command. Its stderr had been joined to stdout, so asking for `stderr` matched nothing; either name now searches the one stream. The result then carries `mergedStreams: true`, and the tool says the two streams are one instead of naming one.

- c917475: A connector (MCP) tool now receives only the arguments the model sent. A `default` the server declares in its input schema is still shown to the model, but is no longer written into the call: until now an argument the model left out arrived as `false`, `""` or whatever the schema named, which some servers read as an instruction to clear or archive something.

  Two things change for a host that uses `mcpToolset` or `mcpToolToToolDefinition`:

  - `execute` and hooks see no key for an omitted argument. Apply the default in the server, or read it from the tool's schema.
  - A property the server lists in `required` and also gives a `default` is now shown as required, and a call without it is refused like any other missing required argument. Until now it was shown as optional and filled.

  `mcpJsonSchemaToZod` is unchanged and still fills defaults, for hosts that build their own tools from a JSON Schema.

- c917475: In `accept-edits` mode (Edit automatically) a shell `mv` now asks first. A move or rename takes a file from where it was and can replace another file without a word, and until now it ran without a question when its paths were inside the project. `mkdir`, `touch`, `rm`, `rmdir`, `cp`, in-place `sed` and the edit tools run as before. An unattended run, where nobody can be asked, now refuses an `mv` it used to run.

  `classify` mode no longer approves `mv` this way either: the call goes to the classifier. `mv` is gone from the exported `ACCEPT_EDITS_SHELL_COMMANDS`.

  To keep the old behaviour, add the allow rule `Bash(mv *)`:

  ```yaml
  permissions:
    allow: ["Bash(mv *)"]
  ```

  The rule is not quite the old behaviour. It is not limited to paths inside the project, though the separate checks for protected files, and for outside paths where the host asks about them, still apply. It allows a line only when the line is made of moves: `mkdir out && mv a out/` is still asked about (or refused when nobody can be asked), so run the two as separate calls.

- c917475: What a reply calls after it asks you a question no longer runs. Before, an edit or a command the model had planned in the same reply ran as soon as you answered, whatever you said.

  **Changed default.** When a reply calls `ask_user_question`, every call after it in that reply is answered with a skipped result (`tool_completed` with `skipped: true`, not an error) that says to decide again with the answer. No `pre_tool_use` hook runs for a skipped call and nobody is asked to approve it, so it is also absent from the review request. Calls before the question run as before, and the same holds for a batch resumed after a restart. A question whose own input is refused holds nothing back. A held call does not count as work done for the completion check, and the terminal draws a skipped call as one that did not run, outside its counted groups. There is no setting for the old order: the model makes the call again when it still wants it.

- c917475: **What breaks in the SDK types:** `BrowserActActionName` has a new member, `drag`, `BrowserActAction` has a new member for it, and the `click` member gains `button` and `coordinate`. Code that switches over every member needs the new case.

  The agent can now drag from one place to another, right-click, and click at a point of the latest screenshot, in the engine's own browser and in the Desktop's browser pane. The same site permissions, questions and password rules hold as for an ordinary click. For hosts that implement `BrowserHost` themselves: set the new `capabilities.pointer` to be offered these; a host that does not set it is never sent them. The SDK also exports `fitScreenshot`, which fits a picture to the size a model reads.

  In the Desktop's browser pane, a screenshot of one of the agent's tabs is no longer cut short once the page has been scrolled.

- c917475: **What breaks in the SDK types:** `BrowserObserveActionName` has a new member, `resize`, and `BrowserObserveAction` has a new member for it. Code that switches over every member needs the new case.

  The agent can now look at a page at phone or tablet size, or a size of its own, and as light or dark, with `browser` `action: "resize"`. It holds for that tab across reloads until set back, and only the agent's own tabs are resized, never one you opened. In the Desktop's browser pane the size shows beside the address, and pressing it puts the page back to the pane's size. For hosts that implement `BrowserHost` themselves: set the new `capabilities.viewport` to be offered it.

- c917475: A message sent while the model is thinking or writing is now read at once. Before, it waited until the reply had ended.

  **Changed default.** A host that gives `query` / `drainQuery` a `waitForOperator` now has the model request in progress ended when it resolves, and the model asked again with the message after what was whole of the reply: text the model had moved on from and tool calls it had closed, which run as usual. The text being written, an unfinished thought and a half-written tool call are left out of the conversation the model reads, although their events were already sent. The turn is not cancelled and the message is delivered once. Pass `interruptReplyForOperator: false` to keep the earlier behaviour.

  Some requests are still let finish: one that is already ending, one in which a tool run by the provider itself has started, one that has closed a tool call whose driver has neither handed over what goes back with it nor said the call stands alone (`toolCallEnd.standsAlone`, a new optional field), one under `costLimitUsd` on a route with no rate (its cost arrives only with the finished request), the last request `maxIterations` allows, and the closing request of a turn that reached a limit. A terminal tool that was whole when the request ended does not end the turn over the message. Messages delivered together are no longer marked as cutting each other short. Running tool calls, open questions and approvals, compaction, sub-agents, and messages with attached images or documents behave as before.

  A host's `waitForOperator` must resolve for the person's own input only. Usage of an ended request that the provider never reported is estimated (`TurnRecorder.accumulateUsage` takes `{ estimated: true }`, which leaves the cost out where there is no rate for it; `TurnRecorder.canPrice` says whether there is one). The new optional `UserMessage.duringReply` marks a message that was read this way, so the message before it is not marked as interrupted.

  In the terminal interface, its Pal conversations included, and in `namzu acp` this is how a plain send during a reply now works; the terminal has no setting for the old timing. Queueing (Tab) and send-now are unchanged. A `/loop` prompt that arrives during a reply does not end it.

- c917475: A program in the local sandbox can no longer write `.git`, `.agents`, `.namzu` or `.aws`. This applies to the macOS sandbox and to Linux with `bwrap`, at the top of the working folder and of every added folder, and to the git folder a `.git` file points to. Every other write in those folders works as before, and reading is unchanged. Nothing changes with the sandbox off (the CLI's default), on Windows, or on a Linux machine without `bwrap`, where the sandbox does not confine files.

  What stops working with the sandbox on:

  - A sandboxed command that changes the repository, such as `git add`, `git commit`, `git checkout <branch>`, `git stash` or `git config`, now fails. The model is told why and can ask to run that one command outside the sandbox, which you approve each time. Where nobody can be asked (`namzu exec` without approval, a scheduled run) it stays refused.
  - A tool or install script that writes these folders (a hook installer, a skill script that writes beside itself) fails the same way. A completion gate that does so fails.
  - On macOS such a folder also cannot be created where none exists, so `git init` at the top of a project needs the same approval. On Linux a folder that does not exist yet can still be created.

  A linked worktree given with `linkedWorktreesOf` (a conversation's own worktree) still commits inside the sandbox; its hooks and configuration stay read-only.

  To keep one of these folders writable, name it as an added folder by its full path: `additionalDirectories` in the CLI's configuration, or `SandboxCreateConfig.additionalDirectories` in the SDK.

### Minor Changes

- c917475: A delegated agent that is continued after the program stopped, or its reply paused on a failure, in the middle of a set of tool calls now has the results of the calls that had finished. Before, it was told their outcome was unknown and checked again, or ran them again. A call with no recorded completion is still reported as unknown. `SessionLog.abandonTurn` takes a new option, `toolResults`: results written as the turn's last messages before it closes.
- c917475: A reply that is resumed from a saved step now keeps what was said to it after that step, such as a correction you typed while a tool was running, or a notice that reached it. Before, going on from the step (Retry in the app, `exec --resume`) dropped them and the model carried on as if they had never been sent. They are kept even when the resumed reply is itself cut off and resumed again. Going back to an earlier step on purpose still leaves what came after it behind. `TurnRecorder` has two new methods for this, `recordedSince` and `restoreRecorded`.
- c917475: A subscription window read from a reply now says when the vendor warns about it: `ProviderLimitWindow` gains the optional `warning` and `surpassedThreshold` fields, and `@namzu/anthropic` fills them from the response headers.
- c917475: Approve one retry of a call auto mode refused.

  `/approve`, or `/permissions denied`, now opens a searchable list of the calls auto mode refused in
  this conversation. Picking one records your approval for one retry of exactly that call. The model is
  told, and the check still judges the retry: a changed command, or the same one run from another
  folder or launching a changed script, is judged without the approval, hard blocks stay, and
  permission rules are not changed.

  `@namzu/sdk` adds the optional `AutoReviewRequest.personApproved` and
  `AutoReviewRequest.workingDirectory` fields, `ResumeContext.shellDirectory` and
  `LaunchedScript.fingerprint`, for hosts that offer the same.

- c917475: On macOS, `computer_use` now lists windows that are minimized or on another desktop, marked as such, and they can be named: `focus_window` takes a minimized window out of the Dock or goes to its desktop when the model asks for that window. Nothing else brings them forward. A window on another desktop cannot be reached while its application also has a window on this one; `focus_window` then says it did not come forward and moves nothing. New host method `listAwayWindows`, capability `awayWindows`, `WindowInfo.otherDesktop` and `A11yWindow.otherDesktop`. A window without a title is listed only when it is minimized, and seeing window titles needs Screen Recording.
- c917475: New `compaction.defaultSummaryWindow` option: `true` holds the summary of a window over 432,000 tokens to a 400,000-token size (summarising at 367,000) unless a `triggerThreshold` or `autoCompactWindowTokens` says otherwise. It is off by default, so an SDK host's behaviour does not change. `defaultSummaryWindowTokens(windowTokens)` returns that size for a meter.
- c917475: On a Mac, a text field an app leaves unnamed is now named in UI snapshots by the text the app says titles it, or else by a short text standing right before it or right above it. Where the place leaves any doubt it stays unnamed. A name taken from the text beside a field is marked `nameInferred` and nothing is allowed, asked or refused on its words.
- c917475: A hook that runs in the background (`async: true`) can now tell the model something: what it returns as `additionalContext` (or prints, on the events where plain output is context) goes with the next request of the running turn, or with your next message if the turn is over. It still cannot block anything. Hooks can also run when a reply is stopped (`turn_interrupt`, or `Interrupt`) and before and after each request to the model (`pre_llm_call` / `PreModelRequest`, `post_llm_call` / `PostModelRequest`). These three only report: their answer changes nothing. They receive `model`, and the request events also `iteration`; after a request the input has `status` (`completed`, `failed` or `cancelled`), `error` for a failed one and `token_usage` for a completed one. A stop waits at most one second for an interrupt hook, or its `timeoutMs` up to three. A headless run ended by a signal leaves without running it.

  For code that embeds the engine: `PluginHookContext` gains `model`, `requestStatus` and `addContextLater`, a `post_llm_call` hook definition may set `failedRequests: true` to also hear of requests that failed or were cancelled, and `PluginLifecycleManager` gains `addLateHookContext` and `takeLateHookContext`. A stop sent with the agent protocol's `session/cancel` now runs `turn_interrupt` hooks, as a stop in the terminal does.

- c917475: `computer_use` can act on a control it has not read yet. A new action, `ui_named {role, name, action, value, commits}`, names a control by its role and whole name; it is looked up on the screen when the step runs, with a short wait for it to appear, so one batch can open a menu, choose, fill in a dialog and press. Two controls that fit, or none, stop the batch and say so. A step the model marks as sending, deleting or paying is not run on a control it has not been shown, and a press that answers a dialog holding only words and buttons is not run before the model has been shown what the dialog says; after such a named press, ENTER is held back the same way.

  `set_value` on a drop-down list now chooses the entry with that name in one step: it opens the list, presses the entry and reads the choice back. On macOS, sheets and dialog windows carry the `modal` state.

- c917475: **Changed default:** on a GPT model of OpenAI, with an API key or a ChatGPT sign-in, a long conversation is now compacted by the service itself, automatically and when you ask with `/compact`, instead of being replaced by a summary written from it. What stays is the service's own compacted state, what you wrote (the newest 64,000 tokens), and the loaded skills and files that are put back after any compaction. The model's earlier replies and tool results are no longer kept word for word beside it, so `keepRecentMessages` and `keepRecentTokens` do not apply to such a pass. The full history stays in the session log.

  - To keep the old behaviour, set `compaction.modelSummary: false`. Then no model is called to summarise, on OpenAI or elsewhere.
  - A summary is still written the old way when you give `/compact` instructions, when a `pre_compact` hook asks for something to be kept, when part of the conversation is chosen to be summarised, or when the service refuses the request.
  - The state can only be read by the sign-in that made it. Move the conversation to another provider or sign-in and it is sent a text summary of the working state instead.
  - Rewinding or branching to a message from before such a compaction brings the conversation back as it was before it.
  - Only models sent on the Responses API are compacted this way. A compatible endpoint and a model on Chat Completions behave as before.

  For SDK hosts: a provider offers this with the new optional `LLMProvider.compactsHistoryFor(params)`. It is then sent `ChatCompletionParams.compactHistory`, answers with `StreamChunk.compaction`, and receives the state back on the summary message as `SystemMessage.source.compaction` (the new `ServerCompaction` type). A provider that does not implement it is unaffected.

- c917475: `browser_act` can take several steps in one call: `action: "steps"` with a list of up to 20 acts on one page. Each step is asked about, checked and reviewed exactly as a call of its own. The batch stops at the first step that fails, needs a yes, meets a dialog or leaves the page, and says how many steps ran. In auto mode, a step only an auto-mode review could allow does not run inside a batch.
- c917475: The `browser` and `browser_act` tools can name a tab. A host that offers the person's own tabs (`capabilities.personTabs`) lists them beside its own; the read actions take `tab` and `origin`, so the tab in front can be read without giving an address, and `navigate` takes `tab`. For such a host, `browser_act` takes an optional `effect` of `send`, `delete` or `pay`, and a call with an effect, like an upload, always needs approval. New optional fields: `tab` on the browser observe and act actions, `origin` on the read ones, `effect` on the act ones, `owner`, `front` and `loaded` on `BrowserTabInfo`, `paneShowing` on `BrowserResult`, `personTabs` on `BrowserCapabilities` and `turnId` on `BrowserCallOptions`. New type `BrowserActEffect`. `BrowserHost.describeRef` is passed the tab as a second argument. `BrowserHost` implementations need no change.

  A `BrowserHost` may also implement the new optional `describeAct(action)`, which says in the page's words what a `browser_act` call is on, and `checkBeforeReview(action)`, which throws a refusal the host can already tell so that nobody is asked about a call that would not run. `browser` and `browser_act` use the second to refuse before review. New types `BrowserActSubject` and `BrowserActField`. A `BrowserActSubject` may name a `destination`, the other origin a press sends to. `describeAct` is also asked about `browser` calls. The pre-review check is skipped for a browser call that follows another one in the same batch.

- c917475: The model can choose a file in an Open or Save window by its path, in one step: `computer_use` offers `pick_file {path, window_id}` where the host can (`uiPickFile`, capability `filePanel`; macOS today). It works in a batch, waiting briefly for the window a step before it opens. Through `uiPickFile` the macOS picker takes only a panel it knows by its identifiers, keeps to it, opens a folder's own contents and never a same-named file beside the folder, and presses nothing when a field does not read back the path or the window cannot be read. The result (`UiPickFileResult`) says when there was no panel (`noPanel`), and is otherwise reported as sent, not verified.
- c917475: A tool that calls other tools can ask for those calls to be handled like the model's own.

  - `context.dispatchTool(name, input, { review: true })` runs the call through the same rules, permission review, hooks, budgets and events as a call the model made, including a question to the person. Without `review`, a nested call that would need a question is still refused. The turn's outcome record, completion audit and `post_tool_batch` hooks see these calls too.
  - `buildRunCodeTool` takes `reviewCalls` (its program's calls are reviewed as above, its time limit does not run while a call is being answered, and Stop still cancels it) and `callableTools` (the tools the program may call).
  - `RunCodeOptions.excludeHostCallTime` keeps time spent in host calls out of the program's time limit.
  - `LLMProvider.resolveToolMode` and the `ModelToolMode` type let a driver report that a model is built to write programs that call tools.

  A nested question cannot be parked for later: a host that answers "pause" refuses that call and tells the model to make it directly. Nothing changes for code that does not pass these options.

- c917475: `LocalSandboxProvider` takes a new option, `linkedWorktreesOf`: the Git directory of a repository whose linked worktree a sandbox may work in. With it, a sandboxed `git add`, `commit`, `switch` or `stash` in that worktree works; the repository's configuration and hooks, and the files that say where a worktree's Git directory is, stay unwritable, as do the main folder's files and which branch it has checked out. Branches and other refs are shared by all of a repository's worktrees and can be changed from there, as with Git itself. It applies only to a folder that the repository itself records as one of its linked worktrees. Without the option nothing changes.
- c917475: `withNonInteractiveEnv` is now exported: it returns an environment in which git, SSH and `gh` fail
  at once instead of waiting for a password or a confirmation nobody can type.
- c917475: See what auto mode is checking, and why it stopped a call.

  While the check judges a call, the terminal's working line and the app's status say `Reviewing
<command or path>`, or the tool's name when the call has neither. A call auto mode kept from running now says why on its own line, without the
  directions written for the model; the app names whether auto mode blocked it or could not check it.

  `@namzu/sdk` adds the live-only `tool_auto_review` session event (a new member of `SessionEvent`, so
  an exhaustive switch over it needs a case), the `auto_review` ACP session update,
  `ResumeContext.onAutoReview` and `autoReviewRefusalLine`. The `note` of a refused call's facts is now
  that short line for auto mode's refusals.

- c917475: After an action, computer use now waits for a slow screen instead of looking half a second in. A window that changed and went quiet, or did not change, is answered as fast as before. One that is still changing when the half second ends gets up to two seconds in all, on macOS and Windows; on a Mac so does one whose app stopped answering or whose web page started loading. When the window had still not come to rest, the result says so rather than that the screen did not change. A host's `settle` receives the ceiling as `maxMs` and may answer with `unfinished`; a host that ignores both behaves as before. Linux keeps the fixed wait.
- c917475: A `sources` deny or ask rule now applies when permission rules come from more than one file: the tool's source was not passed on to the combined rule, so such a call could be allowed. In the SDK, a `predicate` rule is now given the call's `toolSource`.
- c917475: The model can now type into a command that is running or asking something. A command started with `tty: true` runs in a real terminal and keeps running as a background job while it waits, and the new `write_stdin` tool sends it text (a generator's answer, a line for a REPL, Ctrl-C) and reads what comes back. The job is listed, stopped and ended at exit like any other background job. Writing is asked about like a command in the default permission mode; a passive read is not. While the terminal hides a typed line, which is how `sudo`, `ssh`, `getpass` and `read -s` ask for a password, nothing is written. A program that reads whole lines is sent one line at a time. A prompt that reads single keys cannot be told apart from a REPL: the model is told never to answer a password, and in the default mode you see every write before it is sent.

  This is offered on macOS and Linux, outside a sandbox. Without `node-pty` the terminal option says it could not open one and commands keep running as before.

  A rule that allows a `write_stdin` input must cover all of it, and no "don't ask again" rule is offered for typed input.

  SDK: new exports `TerminalBashTool`, `WriteStdinTool`, `JobInputRefusedError` and the `TerminalCommand` types; `BackgroundJobRegistry` takes an optional `ptyLoader`; `PtyProcess` may report `pid` and `ptsName`; `BackgroundJobRegistryRef` has the optional `openTerminal`, `writeInput` and `readUnread`. Nothing changes for a host that does not pass `ptyLoader` and add the two tools.

### Patch Changes

- c917475: A character of several bytes that a running command had only half written when it moved to the background is now whole in the job's output, instead of two replacement characters. A wait for text that contains it now finds it.
- c917475: A message written just before a step, token, spend or time limit ended the turn was added to the conversation and never answered. It is now left undelivered, so it is still yours: the terminal keeps it in the queue and the desktop app hands it back. A host that reads live messages through `inboundMessages`, a steering channel or a durable inbox finds it still there after the turn. A delegated agent, whose queue ends with its run, records it as before.
- c917475: A provider that answers that it is overloaded (status 529 or 503, or an `overloaded_error` inside a stream) is now classified as `overloaded` and not as a general server failure. A fallback chain therefore moves to the next model after the configured number of overloads in a row, where it used to wait out every retry first. `ProviderRequestError.kind` is still `server`; `providerCode` is `overloaded_error` for an overload reported inside a stream, also from the OpenAI and DeepSeek drivers and from the HTTP driver with error details turned off.
- c917475: Claude Opus 5.6 (`claude-opus-5-6`) and Claude Sonnet 5.6 (`claude-sonnet-5-6`) now have list prices, so a turn on them reports its cost and works under a money limit, and both are in the offline model list. Fast mode is refused for Claude Opus 5.6 before the request is sent, because the direct API does not offer it; a later Opus is no longer assumed to have fast mode.
- c917475: A forced action step no longer lowers the effort to `low` for a model whose driver cannot state its levels for a request with thinking off.
- c917475: On a Mac, a press that an app answers late (for example because it opened a dialog) is now reported as possibly done, not as "nothing was sent, safe to try again". Nothing else is pressed after it in the same call, and the rest of a batch does not run; that now holds for a click of unsure delivery too. The same holds for toggles, steppers and set values, and when the screen helper does not answer in time after an action was asked of it. What is looked at afterwards is the window that was worked in, not the whole display.
- c917475: The message for a PDF whose page pictures cannot be made no longer says to use the desktop app's Python, which not every install of the app has.
- c917475: `findPythonRuntime` also looks in `~/.namzu/runtimes/python/<platform>-<arch>/<version>`. A runtime is put there when one of another platform already has `python/<version>`, so that processes of both (x64 and arm64 on one computer) keep theirs.
- c917475: `checkPythonRuntime` answers `ok: false` when it cannot make its temporary folder; before, it rejected.
- c917475: A reply that the service could not make match the requested format (`stop_reason: "schema_enforcement_failed"`) now fails, with the provider code `schema_enforcement_failed`; before, it read as a finished answer. Its tool calls do not run, the request is not sent again by itself, and the tokens it spent are still counted in the turn's usage and cost. A fallback chain does not ask its next provider in its place.
- c917475: A screen task that goes in circles is noticed. When `computer_use` keeps ending on the same screen after the same kind of act, or goes back and forth between two screens, the model is told in a note only it sees to take another way. `repeatCallAdvisory: false` turns it off with the repeated-call notices.
- c917475: After a provider fallback, the context window, the point at which the conversation is summarised and the reported usage now follow the model that serves, as its driver states it or as the model table has it. They kept the first model's figures, so a move to a smaller model was only noticed when the provider refused the prompt. A window the host sets (`compaction.contextWindowTokens`) still wins.
- c917475: A tool call that is stopped or times out after it had started now tells the model that it may have taken effect in part or in full and that it should check before repeating it. Until now the model read only "was cancelled". Calls that only read get no warning, and a call that never started says it did not run.

  The answer also keeps what the call had printed until then (command output, the lines a `run_code` program printed), after the same result guardrails as a finished call. A command that a "send now" message moved to the background is reported as still running under its job id instead of as cancelled. A sub-agent stopped or out of time after it had used tools, or stopped from outside before it reported back, carries the same warning. So do a shell command killed by its own time limit and a connector request that outlived its deadline, unless the call only reads.

  A stop now waits up to five seconds for a result guardrail to screen the printed output, and drops the output if it has not answered by then.

  A `run_code` program now reads both ends of a long error from a call it made, not only its first 4096 characters.

- c917475: A compaction summary is now prepared in the background when the trigger is at or below 80 percent of the window, such as a lower percentage or a smaller summary window you set. Before, no summary was ever prepared there, so the turn that reached the trigger waited for it to be written. It now starts when the context reaches 80 percent of the way to the trigger. Triggers above 80 percent, which includes the defaults of a 200,000-token model, behave as before.
- c917475: Namzu now trusts the certificate authorities your computer trusts, beside the ones Node ships with, in the terminal and in the app's engine. On a company network that inspects encrypted traffic, where the browser connected and Namzu reported an untrusted certificate, it now connects with nothing set.

  This needs Node 22.19 or later (24.5 or later on the 24 line). On an older Node nothing changes, and `NODE_EXTRA_CA_CERTS` works as before. `namzu doctor` says which certificate sources are in use.

  No connection that worked before is refused. What changes is that a server whose certificate only your computer's store vouches for is now accepted. To keep the old behaviour, set `NODE_USE_SYSTEM_CA=0`, or start Node with `--use-bundled-ca`. `NODE_EXTRA_CA_CERTS` stays in force either way.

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
