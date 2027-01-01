# @namzu/cli

## 75.8.0

### Minor Changes

- d71fab1: In full-screen mode, a file named in the conversation now opens beside it, read only, with syntax colours and at the line that was named. Click the path, or press `ctrl+x t` to pick from the files the conversation names. The reply goes on and your draft stays; just type to go back to the message box.

  Arrows, Page Up, Page Down, Home, End and the wheel scroll the file, and it is drawn again when it changes on disk. `Esc` closes it, `ctrl+x tab` moves between it and the message box, and `ctrl+x x` closes it from the box. Under 100 columns it takes the conversation's place while you read. When a question comes or you type, and the file is back later, it is where you left it.

  A plain click on a path used to only explain how to open it. Ctrl+click and alt+click still open it in your editor.

### Patch Changes

- d71fab1: The app's engine is ready sooner: it reads about a quarter of the files it read before a conversation is open. What screen control and signing in to an MCP server need is read when it is first used, and the "/" list and the terminal are prepared after the conversation is back.
- Updated dependencies [d71fab1]
  - @namzu/sdk@94.2.1

## 75.7.3

### Patch Changes

- ccace34: On Windows, closing a terminal yourself after its program has ended now closes its console as well. A program that was left running on that console (started with `start /b`, say) ends then, as it does when you close a running terminal. Where the console host Windows ships leaves once its input closes (Windows Server 2025; not Server 2022), the `conhost.exe` that the ended terminal left behind goes with it. An ended terminal that is let go of without you closing it ends nothing: when the limit of 16 terminals forgets an old one, when a finished update closes its own tab, or when a project or worktree is removed.
- ccace34: On Windows, a terminal whose program ends by itself no longer leaves a thread behind in the engine. Before, each one kept a thread until the engine stopped.
- Updated dependencies [ccace34]
  - @namzu/sandbox@69.0.1

## 75.7.2

### Patch Changes

- 6c562df: Each automatic permission check in Auto mode now leaves one log line when it ends, with how long it took, how much of that went on reaching its model, what it decided and which model that was, so a long wait can be explained afterwards. Stopping the turn while a check is still reaching its model now ends the check at once. The app keeps those figures in its diagnostics log. Neither holds the command or the conversation.
- 6c562df: A long conversation on Claude Opus 5.6 or Sonnet 5.6 whose instructions or tools changed along the way now goes on instead of being refused. Only the earlier thinking that no longer fits is left behind, and new thinking and its summaries keep coming.
- 6c562df: The 90 second limit of an automatic permission check in Auto mode now includes getting hold of the model that checks. A check whose model never becomes available (a sign-in that does not answer, for one) ends as any check with no verdict does, and the turn goes on.
- 6c562df: A web search run by an OpenAI or Codex model now asks the service which pages it used, so the opened
  step lists them as links and its line counts them. If the service refuses to be asked, the request
  is sent again without that and the search works as before.
- 6c562df: On Windows, a command run from its box in a reply now shows what it prints under the box. The terminal opened for such a command is started with the console host that the terminal binding carries instead of the one Windows ships, which passed the marks around the output on ahead of text it had not drawn yet, so the box showed nothing or only part of it. Where the carried host does not start (a missing file, or a machine that refuses to run it), the terminal starts on the Windows one and the engine logs it. Every other terminal is unchanged.
- Updated dependencies [6c562df]
- Updated dependencies [6c562df]
- Updated dependencies [6c562df]
- Updated dependencies [6c562df]
  - @namzu/sdk@94.2.0
  - @namzu/anthropic@8.0.1
  - @namzu/openai@7.3.1

## 75.7.1

### Patch Changes

- 9ac8604: Inside GNU screen the terminal app now draws 256 colours, also when `COLORTERM=truecolor` is inherited from the terminal around it. Screen reads a 24-bit colour as other codes, so rows came out on the wrong background or lost their colour. `FORCE_COLOR=3` keeps 24-bit colour; tmux is drawn for as before.
- 9ac8604: On macOS, `namzu acp` and the commands that refuse to run inside a session no longer start one `ps` for each process above them. Its answer could never change theirs there. What is refused is the same on every system.
- 9ac8604: An engine started by the Desktop app can tell the conversation on screen before it has loaded everything else: the app names it in `NAMZU_FIRST_READ`, and the engine writes one `namzu/first-read` notification ahead of its answer to `initialize`. Without the variable nothing changes, and a client that does not know the notification can ignore it.
- 9ac8604: A conversation on Ultrafast that you move to the background with `/background` now stays on Ultrafast. Before, it started again there as Fast.
- Updated dependencies [9ac8604]
  - @namzu/sdk@94.1.1

## 75.7.0

### Minor Changes

- 07d3314: The terminal is told whether Namzu is working, waits for you (an approval, a question, a sign-in) or is done, through the program status sequence (OSC 7501), and iTerm2 also through its tab status. A terminal that reads it can say so on the tab without the window being opened. A reply that paused and will try again by itself counts as working; one that broke off or waits for you to continue it is reported as an error, not as done. Nothing is reported to a terminal that does not answer that it reads the sequence, and `NAMZU_DISABLE_TERMINAL_TITLE` turns it off with the tab title.

### Patch Changes

- 07d3314: Fixed: on a Mac, scheduled tasks can run while the desktop app is closed. The background service of the packaged app started the app itself instead of the scheduler, and a service that had been turned off could not be turned on again. Turning it off, on again or repairing it now waits until the running scheduler has ended, instead of reporting that it could not be removed or started. Turning it on from a disk image or a just downloaded copy, which is gone later, is now refused with what to do.
- 07d3314: Fixed: adding a plugin from a git address on a machine where `git` answers as a program that is not there (exit code 127) now says that Git is needed, not that the fetch failed.
- 07d3314: A message the pull request watch sends is one line in the conversation, naming the news (checks failed, merge conflict, review comments); press it to read the whole text. The model is given the same words as before. The engine keeps the mark with the saved message: `UserMessage.notice`, and `notice` on an ACP prompt. Messages saved earlier are drawn as before.
- 07d3314: The rules on using the file and search tools now reach the model for a question as much as for a change, also in the explore and plan sub-agents. Withholding one tool drops only the comparison about that tool, not the whole rule.

  Full access is now described as it works, to the model and in `/permissions`: leaving a sandbox is not asked about, and a computer or browser step that sends, deletes or pays is.

- 07d3314: On Linux with Wayland, copied text now pastes into other programs whatever it looks like. `wl-copy` is told the text is plain text, so it no longer guesses a type from the content, which could leave a copied certificate or script unpasteable.
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
  - @namzu/sdk@94.1.0
  - @namzu/computer-use@5.5.0

## 75.6.1

### Patch Changes

- bd5ece6: The line that counts reads, searches and commands names the call that is still running. Before, when calls overlapped, it kept naming the one that started last, also after that one had ended. Opened with Ctrl+O, the group now shows the running call under the ones that ended.
- bd5ece6: Shell commands that only look and were asked for in one reply run side by side, and each is reviewed without waiting for the one before it: an `ls` that comes with a long search answers at once. A command that changes something, or moves to another folder, still runs alone and in its place. A command that only looks is no longer recorded in the undo history, which it could not have changed.
- Updated dependencies [bd5ece6]
- Updated dependencies [bd5ece6]
  - @namzu/sdk@94.0.0
  - @namzu/browser@3.9.0
  - @namzu/computer-use@5.4.1
  - @namzu/anthropic@8.0.0
  - @namzu/http@6.4.0
  - @namzu/ollama@2.7.0
  - @namzu/openai@7.3.0
  - @namzu/openrouter@4.1.0
  - @namzu/sandbox@69.0.0

## 75.6.0

### Minor Changes

- c097b75: You can now leave a terminal conversation running, close the terminal and come back to it (macOS and Linux; on Windows the new commands say it is not available yet).

  - `namzu --bg "<task>"` starts a conversation in the background and prints its id. With `--resume`, a conversation that is already running is copied, so that no two programs write it.
  - `/background` moves the conversation you are in to the background once nothing is running in it, and gives the terminal back.
  - `namzu attach <id>` opens it in the current terminal, `namzu logs <id>` shows its recent output and `namzu stop <id>` ends it, keeping the conversation. An id can be shortened, or replaced by part of the conversation's name.
  - The agents screen lists these conversations with their state: `ctrl+x` ends one and a second press takes it off the list. A reply typed there is sent to it as a message.
  - `namzu --resume` on one that is still running attaches to it instead of opening it a second time, and a message or piped text given with it is sent as its next turn.

  While nobody is looking, nothing is approved on its own and the permission mode never becomes wider: a question waits for your answer, a desktop notification follows your notification settings, and a step that would use your screen waits until you are back. A conversation left idle with nobody looking is ended after a minute; attaching resumes it. Ended ones stay listed as long as conversations are kept (`cleanupPeriodDays`). Set `tui.backgroundSessions: false` in your own config to turn this off.

- c097b75: Desktop: a message you add to a running reply now takes the effort and speed chosen when you send it. A faster speed than the reply began at starts with the next one, and while another model is chosen the running reply keeps its own settings. For protocol clients: `namzu/conversations/input` takes optional `effort` and `speed` (`null` for the default) where the live input status answers `settings: true`.
- c097b75: A plan can be changed in the app before it is approved: press Edit under it, change the text, and approve. The changed text is saved to the plan file and the model is told to follow it. The engine marks its plan card as editable and accepts the changed text with the answer; an app working with an engine that does not offers no Edit button. A change that was not approved, after keeping on planning or writing a message instead, is there again when the same plan is shown again.

### Patch Changes

- c097b75: With `tui.theme: auto`, a terminal that does not say what its background colour is no longer leaves the screen deaf to the keyboard.
- c097b75: The effort levels Anthropic's Models API lists for a model are now read. `listModels` rows carry `reasoningEffortLevels`, and once the list has been read the listed levels stand over the built-in table, both in what `reasoningEffortLevelsFor` answers and in which `effort` the provider accepts.

  Breaking: `AnthropicProvider.reasoningEffortLevelsFor` now returns `readonly ReasoningEffort[] | undefined`, where it always returned a list. It answers `undefined` for a `claude-` model this version has no entry for, until the list has been read; it answered an empty list there. Code that reads the answer as a list must handle `undefined` (`provider.reasoningEffortLevelsFor(model) ?? []` keeps the old meaning). `/effort` then asks the list and offers what it names, instead of offering nothing.

- c097b75: The line after an effort change made while a reply is running now ends its description with a full stop before saying when the change applies.
- c097b75: An effort level you choose while a reply is running is no longer lost when you also choose a model during that reply. The switch happens after the reply, and your next message now carries the level on the new model; a level the new model does not offer, or whose levels its provider does not say, is dropped, and said.
- c097b75: A menu you open while a reply is running (`/effort`, `/model`, `/permissions`, `/config`, `/skills` and the others) stays open when the reply ends, with what you had already changed in it. It used to close by itself and drop the choice. Messages and commands that are waiting start once you close the menu, in the order you queued them.
- c097b75: A message you send while the app's browser runs several steps in one go now stops the steps that are left: the running step finishes, the message is read, and the work goes on from there. For package users: `ToolContext` and the query parameters have a new optional `operatorWaiting`, a look at whether a message is waiting that takes nothing from the queue. Where a host passes it, a `browser_act` `steps` call ends early, successfully, and the other browser acts of the same model response are not run.
- c097b75: Choosing a model while a reply is running now works like choosing one between replies.

  - `/model` shows its panel at once and fills it when the provider's list arrives. Before, nothing was shown until then.
  - Enter in that panel saves the model as your default, and `s` uses it in this conversation only. The running reply uses it from its next request either way. Enter used to change this conversation only. A search that starts with the letter `s` is begun with `/`.
  - After `/model <name>`, a message that is waiting starts once the name has been looked up, on the new model. It could start on the old one when the reply ended during the look-up.
  - When the reply fails, the messages and commands waiting behind it stay held, also when you had chosen another model during it. The switch used to start them.

- c097b75: Two `/model <name>` lines typed quickly during a reply now end on the model named last. When the first name's list was slower to answer, its answer arrived afterwards and took the conversation back to the first model. A name that is not found changes nothing, and `/model auto` while Auto is on takes back a model that was waiting for the reply to end.
- c097b75: A request moved to another model during a turn (a model picked while a reply runs, or a refusal fallback) no longer carries the reasoning effort when the provider names no levels for the new model but does for the old one. Before, the level went along unchanged and a driver that refuses it, Anthropic among them, failed the reply.
- c097b75: Ollama models that state their thinking levels can now be given one. The server names them in its model information, and until now the provider refused every `effort` while `/effort` and the app's effort menu said the provider does not say which levels the model takes.

  `effort` is sent as `think`, `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` answer once the model's information was read, and `listModels` rows for the configured model carry the levels. `none` is offered where the model lets thinking be switched off. A level the model does not list is sent as the nearest one it does. A model whose server states no thinking levels still refuses `effort`.

- c097b75: A compatible endpoint whose model list names effort levels in a `reasoning` object (`supported_efforts`, `default_effort`, `mandatory`, `default_enabled`, the shape OpenRouter publishes) now has those levels on its `listModels` rows, so they can be chosen. The levels its list names are also what `reasoningEffortLevelsFor` answers once the list was read, so a level the model does not have is moved to the nearest one it does.
- c097b75: Reasoning levels that OpenRouter lists for a model are now offered. Until now `/effort`, `--effort` and the app's effort menu said the provider does not say which levels a model takes, although its model list names them.

  `listModels` rows carry `reasoningEffortLevels` and `reasoningEffortDefault`, and the provider answers `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` once the list has been read. A model that cannot switch reasoning off is not offered `none`; a model whose reasoning is off unless asked for has `none` as its default. A model the list describes as having no effort choice answers with an empty list.

  A level the model does not list is now sent as the nearest listed level below it (or the lowest one when none is below), where it used to be sent as given.

- c097b75: Trying again after a reply ended in an error no longer risks doing finished work twice. When that reply had already run a step, the model is now told, for that attempt only, that what was done stays done and that a call with no result has to be checked before it is run again. The note is not shown and is not part of the conversation. The desktop app also drops the line that warned Try again would send the message again: it goes on from the saved conversation, and the button's tooltip now says so.
- c097b75: Changing the reasoning effort or fast mode while a reply is running now does what the terminal says.

  - A level set with `/effort` applies from your next message, also when you send that message into the running reply: the request that carries it and the ones after it use the new level. Before, the whole reply kept the old one. Without a new message the reply stays at the level it began with.
  - `/fast off` applies from the running reply's next request, so the higher rate ends there and not with the reply. Turning fast mode on applies from the next reply. The terminal now says which of the two it is.
  - `Alt+T` (thinking on or off) works while a reply is running and follows the same rule as `/effort`. It used to be refused.

- c097b75: A `!` command typed while a reply is running now waits for the reply to end, listed with the other waiting lines, and then runs in the order you typed it: several `!` commands, slash commands and queued messages run one at a time. Before, it ran beside the reply. While only `!` commands wait, Up brings the last one back to the box as a shell command. With no reply running, `!` works as it did.

  `/add dir` without a path lists the added folders at once instead of waiting for the reply.

  A `/review` that waited for a reply is now sent before the messages queued after it, also when you choose Custom and write its instructions first.

  Commands and `!` lines that are still waiting when you leave or end a conversation are not run. Namzu now says how many, when you leave for another conversation and when you open this one again; only your messages are kept.

- c097b75: A file the scheduler could write only in part, as on a nearly full disk, is now written whole or not
  at all, and no temporary file is left behind.
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
  - @namzu/anthropic@8.0.0
  - @namzu/deepseek@2.7.0
  - @namzu/sdk@93.6.0
  - @namzu/google@2.2.1
  - @namzu/ollama@2.7.0
  - @namzu/openai@7.3.0
  - @namzu/openrouter@4.1.0

## 75.5.2

### Patch Changes

- dcc1eeb: With `NAMZU_HOME` unset, the terminal app looked for some of your settings in `~/.namzu/.namzu/config.yaml` instead of `~/.namzu/config.yaml`, so what you had set there was not applied:

  - `cleanupPeriodDays`: conversations older than the default 30 days were removed even if you had set a longer period.
  - `promptHistory: false`: the prompts you sent were still written to `~/.namzu/history.jsonl`.
  - `permissions` `deny` rules: the checks made before you confirm a scheduled job, from `/schedule` or a job the model proposes, did not include them. Scheduled runs themselves were read with the right file.

  The first two have been so since 55.0.0, the third at least since 69.2.0. A settings file that could not be read did not stop the removal either; now nothing is removed then. With `NAMZU_HOME` set these were read correctly. There is nothing to do after updating. Conversations already removed cannot be brought back by this update, and prompts already written stay in `history.jsonl` until you delete them.

## 75.5.1

### Patch Changes

- bc2ef21: Background agents are no longer cancelled when the reply beside them pauses or fails (server errors, overload, a lost network with a fallback model, a refused key). They go on working; the resumed reply, or your next message, gets their results. Stop still stops them, also while a paused reply waits to try again. In the desktop app, an agent or workflow that needs your yes after its reply has ended still asks you, also when the question was already open. Picking another model or signing in again ends the agents that were kept this way, as before. An agent that Namzu ends now says it was stopped by Namzu, not by you.
- bc2ef21: computer_use with `requireFocusedWindow` (the floating bar and voice panel) runs a batch through: it no longer stops between typing and Enter, a click or a button, or between a click and the keys after it, so those steps do not have to be sent again. Each step is still checked as before: the exact window must be in front, a password field refuses keys, typing that stopped partway ends the batch, and the question before sending, deleting or paying is asked first.
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
  - @namzu/sdk@93.5.1
  - @namzu/computer-use@5.4.1

## 75.5.0

### Minor Changes

- 77189df: The engine that Namzu Desktop talks to has a new method, `namzu/project/worktree-base`: it says whether a new conversation can be given a worktree, and from which commit, with one `git` call and without listing any branch.

### Patch Changes

- 77189df: Opening a long conversation shows its words sooner and is ready to use much sooner: its history is read once for everything the screen asks, the saved cost among it.
- 77189df: On Windows, a folder that is already limited to your account is now checked with one `icacls` call instead of two. Its permission list is read at each start as before; it is written again only when it is not already what Namzu would write, for example when the folder is new or somebody else was given access to it. Credential files are protected and checked exactly as before. A folder made just now is not read first. While a folder's protection is being written, a small `.namzu-protecting` file lies in it, so a protection that was cut short is written again the next time. One thing is no longer repaired by itself: a file or folder moved (not copied) from elsewhere on the same drive into a folder that is already private keeps the access it had there.
- 77189df: Coming back to a long conversation is quicker: what it shows besides its words (the context figure, the goal, whether the last reply can be retried) is answered from what the engine already read, instead of reading the whole history again for each. If the history changed in the meantime, it is read again before anything is answered.
- 77189df: On a Windows PC with no WSL distribution of your own, looking for Claude Code and Codex sign-ins inside WSL no longer starts `wsl.exe`. With a distribution installed it is asked as before, after the registry rather than beside it.
- 77189df: The branch name under the message box, in the session panel and in the terminal footer is now read from the repository's `HEAD` file instead of starting `git` for it each time. On a default branch the line under the box starts no process at all. `git` is still asked whenever the file does not say the branch plainly, for example on a detached `HEAD`. A folder `git` refuses to work in because another account owns it still shows no branch in the session panel. Under the message box it shows none either, except `main` or `master`, which are named from the file without asking `git`.
- Updated dependencies [77189df]
  - @namzu/sdk@93.5.0

## 75.4.0

### Minor Changes

- 8183a44: In a desktop conversation, a helper, teammate, project thread or workflow agent that loses the network now waits for it and goes on with what it had, as in the terminal. It gave up after about three minutes and was marked failed or paused, and a project thread stopped that way could not be continued. Its row reads "Waiting for the network". Stop and closing the app still end it at once, and a model server on this computer or the local network keeps its counted tries.

  The desktop host's lists of live agents and of workflow agents have a new optional field, `waiting`, set to `"connection"` while a running agent has no network.

### Patch Changes

- 8183a44: In a desktop conversation, a reply that loses the network now waits for it and goes on where it was, as in the terminal, and its line reads "Waiting for the network". It stopped after about three minutes, and stopping ended the background agents still waiting beside it, shown as cancelled. Stop ends the wait at once. A model server on this computer or the local network, and a conversation with a fallback provider, keep their counted tries.

  The protocol's `provider_retry` update has a new optional field, `waiting`, set to `"connection"` for a try that is waiting for the network, and those tries are no longer counted in a failed reply's `stopDetail.retries`.

- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
  - @namzu/computer-use@5.4.0
  - @namzu/sdk@93.4.0

## 75.3.0

### Minor Changes

- ab52de9: The desktop host can run a person's own `!` command: `namzu/shell/run` runs it in the conversation's folder, in the person's shell, and answers with the record the terminal keeps; `namzu/shell/stop` ends it. A message that is such a record is marked as a command in the conversation, and a conversation that opened with one is named after the command.

### Patch Changes

- ab52de9: Setting descriptions are one sentence each. In the Desktop app, a setting with nothing saved now shows its default inside the empty field, and the line under the row that repeated the default or the allowed range is gone; a number outside the range is still refused with the bound it must meet.
- ab52de9: The skills of a tool server whose skills switch is on are listed in the `/` menu before the first message of a conversation, and as soon as the switch goes on. Before, they appeared only after a message had started the server. To list them the server is started once on its own and closed again; a server that asks for approval before use, or whose switch is off, is not started.
- ab52de9: A reply's sources are named once. In a Desktop session with hosted search the model is told that the app lists the cited pages, and the list of addresses is no longer added under the reply's words. A reply written in a terminal reads as before, and one written in the Desktop app and reopened in a terminal shows its cited addresses under it. An exported conversation lists each source once, with every passage quoted from it, and leaves out the list of the same addresses the search added under the reply. A reopened conversation no longer loses sources of a reply that cited a few pages many times.
- Updated dependencies [ab52de9]
  - @namzu/sdk@93.3.0
  - @namzu/anthropic@7.10.0

## 75.2.2

### Patch Changes

- ccecea6: Switching to a long conversation is quicker, and so is the conversation list: the engine no longer reads a conversation's whole log to answer whether it belongs to the project, and a list reads each log once. A conversation whose log is damaged is now listed as far as it can be read instead of making the whole list fail; opening it still refuses.

## 75.2.1

### Patch Changes

- a3c7fb4: A file written over now has a copy button for its new content in the opened step, live and after reopening. The SDK adds `writtenContent` and a `written` field on the first `tool_call` update of a `write` call, holding the whole content up to 64 KiB; longer content is left out rather than cut. A reopened conversation gives back up to 256 KiB of such content, the latest writes first.
- a3c7fb4: After the app is reopened, a background command's row says how it ended (finished, failed or stopped) instead of only that it was started. A command whose end was never recorded still reads as started.
- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.
- Updated dependencies [a3c7fb4]
- Updated dependencies [a3c7fb4]
- Updated dependencies [a3c7fb4]
  - @namzu/sdk@93.2.0
  - @namzu/anthropic@7.9.0
  - @namzu/google@2.2.0
  - @namzu/openai@7.2.0

## 75.2.0

### Minor Changes

- f0c3d3b: The Browser pane's start page now works the project's development servers. Where `.namzu/launch.json` lists some, they stand there as rows to run, stop and open. Where it lists none, the `dev`, `start`, `serve` and `develop` scripts of `package.json` are read, which runs nothing and asks no model: each is shown with its command and a guessed port, and Run writes it into `.namzu/launch.json` (creating the file, and keeping the comments of one that is there) and starts it after the usual permission question. The port is a guess by the kind of project; correct it in the file where the server listens elsewhere. The engine answers two new requests, `namzu/dev-servers/detect` and `namzu/dev-servers/add`.
- f0c3d3b: Folders added to a project now appear in Files, "@", Changes and Commit.

  In Desktop, each added folder is listed at the top of the Files tree under its own path, and its files can be opened, edited, added to a message and named with "@". When a project has more than one repository, the Changes scope menu gets a "Repository" choice; the chosen one can be staged, compared and committed, one commit per repository. A project whose own folder is not a repository now shows the changes of an added folder that is.

  For hosts that embed the CLI engine: the `namzu/project/changes`, `diff`, `index-changes`, `index-diff`, `change`, `blame`, `commit-preview`, `commit` and `push` methods take an optional `folder`, which must be one of the folders sent with `namzu/project/folders`, and `namzu/project/repositories` lists the repositories among them. A folder given to a trusted project this way can be committed in, and its Git hooks run as they would for the project's own folder.

- f0c3d3b: A development server started from `.namzu/launch.json` no longer runs on after its conversation is left. When the conversation has been off screen for half an hour, is not replying and waits for nothing, and no other conversation on the same folder was in use in that time, Namzu stops it, which also lets the project's engine sleep. Looking at its page again starts it on the same port without a new question, provided the entry still reads the same, the folder is trusted and the permission settings do not now deny it, ask about it by a rule of yours or stand at plan mode, and either you said yes to it when it started or the current mode asks about nothing; otherwise it shows as stopped, with Restart. The model is told with its next message. Other background commands are not touched, and they keep the servers beside them running.

  The CLI's host gains `namzu/dev-servers/rest` and `namzu/dev-servers/wake` for this.

- f0c3d3b: The Browser pane lists the development servers of the project's `.namzu/launch.json`: run one, stop one, open its page, or ask in the conversation for the file to be written. Running one from the pane goes through the same rules, hooks and permission mode as a command the agent runs, and asks where they say so. A server you run this way starts no reply of the agent's when it ends; the agent hears of it with your next message. In Background tasks a server carries its name and address and opens its page.

  `@namzu/sdk` adds `shellLineToolEscalation`, and an `outsideTurn` field on an ACP permission request for a question that belongs to no reply. `@namzu/cli` serves `namzu/dev-servers/list`, `run`, `stop` and `log` to the desktop application.

- f0c3d3b: Dictation can be cleaned up before it is written. Turn on "Clean up dictation" under Voice in Settings, and what you dictate, into other apps or into the message box, is tidied by a small model of your model service: slips, repeats and punctuation are put right, in the language you spoke, and only the words are sent. It is off until you turn it on, because the words then leave your computer and use your plan. If it fails, is cut off before it ends, takes longer than a few seconds or comes back much longer than what you said, your words are written as you said them, and Escape does the same while you wait.

  The desktop host of the command line gains the `namzu/dictation/clean` method.

- f0c3d3b: Archiving or deleting a conversation now stops its development servers and goes on; before, a running server made Namzu refuse. Any other background command still refuses it, with the servers left running, and the automatic archive of idle conversations stops nothing. Choosing a worktree before the first message likewise stops a server you ran in the project's folder, instead of refusing the worktree.

  On macOS and Linux each running server is also written down in Namzu's own folder (`~/.namzu/dev-servers`, the process numbers and start times of its process group). When a later Namzu starts and the one that wrote a note is gone (killed or crashed), it ends that group, so no server is left holding its port. It does so only where a noted process is still in the noted group with the same start time, and where the system cannot say, nothing is ended. Nothing is noted on Windows.

- f0c3d3b: Rewind a conversation in place, and undo it.

  In the desktop app, "Restore conversation" now puts the message and its files back in the box and shows the conversation as it will stand. Nothing changes until you send: sending leaves the earlier message and everything after it out of the conversation, and a line marks the place with "Undo rewind" and "Redo rewind", also after a restart. Files are not touched unless you choose to restore them. It was a new conversation before; "Branch" still starts one. With an engine that cannot undo it, "Restore conversation" keeps opening a new conversation.

  For code that uses the packages: a `replaces` prompt may set `rewind: true`, and the session log then records a `conversation_rewind` record beside the edit, marked ignorable so that older readers still read the log. The command line host offers `namzu/conversations/rewind-switch`. Its history rows say why a message cannot be rewound to (`rewindRefusal`), and the SDK exports `turnsLeftByRewinds` and `followCopiedHistory` for readers that work from records.

- f0c3d3b: You can take over a Claude Code or Codex setup by ticking what you want.

  Desktop offers it on the first run, when you add a project that has a `CLAUDE.md` and no `AGENTS.md`, and in Settings under General, Import. Everything is listed before anything is written, and nothing you already have is replaced. It can bring over:

  - instructions, as a line in an `AGENTS.md` that reads the other file (in a project, `AGENTS.md` containing `@CLAUDE.md`);
  - skills, connectors (MCP servers), hooks and saved prompts.

  Sign-ins and conversations are never read. A value written into a connector or hook setting is not copied: the setting is named and left out, and only references to environment variables are kept. Hooks brought into a project do not run until you approve them.

  The terminal now says when a folder has a `CLAUDE.md` that is not being read because there is no `AGENTS.md`, and what to add.

  For hosts that embed the CLI engine: two new methods, `namzu/import/detect` and `namzu/import/apply`.

- f0c3d3b: Names and words can be listed to be spelled your way in dictation. With "Clean up dictation" on, "Words to spell right" appears under it: add one word, several with commas between, or paste lines, up to 200 words of 60 characters. They are sent along with everything that is cleaned up, and only then.

  `namzu/dictation/clean` takes them as `words`.

### Patch Changes

- f0c3d3b: Choosing a file in an Open or Save window on a Mac is now kept as a step, "chose a file", with neither its path nor the window's words. It was missing from the step trail and from "What I did", and in the computer bar a task that had done only that could be taken for one that had done nothing yet, and be run again.

  `TrailRecorder` has a new method, `filePick`, which the host calls for this.

- f0c3d3b: On Linux and WSL, a development server that is still in use is no longer ended when the next Namzu starts after the system clock was stepped, as after a sleep under WSL or a late time sync. The notes in `~/.namzu/dev-servers` now tell processes apart by the start ticks in `/proc`, which the clock does not move.
- f0c3d3b: The Browser pane can show a development server's log under the page, from its page options menu: the server's name and address, its output in colour with errors and warnings tinted, its last 1,000 lines, followed to the end until you scroll up, and kept after the server ends. The area can be resized, and whether it is shown and how high are remembered. Servers are now started with `FORCE_COLOR=1` so that the log has colours; an entry that sets `FORCE_COLOR` or `NO_COLOR` in its `env` keeps its own choice.
- f0c3d3b: The Browser pane says why a development server did not start, in place of the page: a command that was not found, a folder that is not there, a command that may not run, a port held by a named program or by another server, a port the computer reserves, or a folder that is not trusted, with the telling line of the output and a button that copies it where the cause does not say it all. From there a start can be tried again or handed to the conversation. A server that has ended shows as stopped, with Restart, unless another server or program now answers on its port: then the page is left as it is. Asking to run a server whose port another program answers ends it and starts it anew. Where a server never answers on its port and listens on another one, its log and the agent are told which.
- f0c3d3b: The model's search of earlier conversations no longer quotes words that a rewind or an edit of the last message took out of a conversation. It quotes what still stands there, or leaves that conversation out.
- f0c3d3b: A picture you sent is still shown after the conversation is shortened and opened again, instead of reading "Preview unavailable".
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
- Updated dependencies [f0c3d3b]
  - @namzu/computer-use@5.3.0
  - @namzu/sdk@93.1.0

## 75.1.0

### Minor Changes

- e1f9daf: A connected server can now ask you to open a page: the terminal and the app show who asks, the message and the address, and open it only when you agree. When a call is refused for lack of a sign-in, you are offered one and the call is made again. The app shows a line in the conversation while a service asks you something.

  SDK: a resource or prompt tool that fails with HTTP 401 says so in `data.code` (`mcp_sign_in_required`). `MCPClientConfig.onUrlElicitation` answers URL-mode requests; with it set the client declares the `url` elicitation mode.

- e1f9daf: When a connected server offers skills, its page in the app has a switch for them, and the terminal has `/mcp skills <server> on|off`. They stay off until you turn them on.

  SDK: `offersMcpSkills` is exported.

- e1f9daf: A connector's page now lists its tools and lets you set each one, or a whole group, to Always allow, Needs approval or Blocked. A blocked tool is not offered to the model from your next message. A tool you always allow is asked about again, with the reason, when the server changes it. An always allow does not widen a scheduled job's permissions, and a connector set to ask before every use offers none. What you choose is about the connector's own tools, not those of a server a plugin starts under the same name. The choices are kept in `mcp-tool-choices.json` in the Namzu folder; while that file cannot be read every connector tool is asked about and hooks call none.

  SDK: a tool may give `approvalReason`, and a predicate permission rule may give `askReason`; what each says is shown with the question. `mcpToolFingerprint` is exported.

- e1f9daf: When you name a skill whose `agents/openai.yaml` lists a connector you have not set up, Namzu offers once per session to add it to your settings, and to sign in if it needs that, or to go on without it.
- e1f9daf: When a development server's port is taken, Namzu starts it on a free one, gives it `PORT`, rewrites a `--port` or `-p` argument to match and says so, so two conversations on one project each get a working page. An entry with `"autoPort": false` is not moved. Neither is one the new port might not reach: its port written in an argument, an `env` value or a package script other than after `--port` or `-p`, a script that only runs another one, or a package manager given an option before the script. Set `"autoPort": true` where such a server does read `PORT`. For an entry that is not moved, Namzu names who holds the port and leaves that process alone.
- e1f9daf: In a project with a `.namzu/launch.json`, Namzu now checks a change to its web files in the Browser pane before it says it works: the page's errors, the server's log, failed requests and the control it changed. Turn it off per project with "Auto-verify changes" in the Browser pane's page menu, which writes `autoVerify` into that file and keeps the rest of it.
- e1f9daf: A background command or monitor that was still running when Namzu closed, or when its process died, is now named in one line when the conversation is opened again, and the model is told about it with your next message so it checks before assuming the command finished. Nothing is started again. After a crash, its row no longer reads as still running. For hosts that speak to the engine: an app that offers the workflows capability is sent `namzu/jobs/cut` with the names.
- e1f9daf: In the desktop app, Namzu can now start a project's development server. It is set up in `.namzu/launch.json`, written by you or by Namzu. The server starts as a background command after you have been asked about its full line like any shell command, and its page opens in Namzu's tab of the Browser pane once the port answers, unless a permission rule denies the browser tool. A server that answers late does not take the place of another site open in that tab: it gets a tab of its own. A port something else holds is named and left alone, and only a server Namzu started is ever stopped. A new worktree gets the file when Git ignores it.

  The line that is asked about holds the values of the entry's `env`, not only their names, so they are shown wherever that command is shown and saved with the conversation. Keep secrets out of `env`.

  Breaking in `@namzu/sdk`: `.namzu/launch.json` is no longer a protected path, so `isProtectedPath` and `isPersonOnlyProtectedPath` answer `false` for it and a write to it is reviewed like any other file of the project. A host that wants it asked about writes its own rule for that path. `BackgroundJob` also gains `pid`, the process the registry spawned for the command.

- e1f9daf: A file a connected server returns is now saved in a folder for the conversation, and the reply names its path. A tool that declares file inputs (`anthropic/fileInputs`) receives the file itself: you are asked before the first file goes to each connector. Only files the conversation may read are sent, up to 7 MiB each; a rule that asks before a file is read asks before it is sent. Reading a server's resource now gives the model its text, and saves a binary one, where both came back empty before.

  SDK: MCP toolsets accept `files` hooks (`McpFileHooks`), and `declaredFileInputs` is exported.

- e1f9daf: `/init` in the app writes AGENTS.md. Choosing it in the message box sends `/init` and the reply reads
  the project and writes the file. In a project that already has an AGENTS.md nothing is sent and the
  app says so.
  With no connection it waits, as a message does, and goes out when the connection is back.
- e1f9daf: Type `@` in the middle of a message to name a skill, a plugin or a sub-agent, in the terminal and in
  the app. The message stays as you typed it, and the model is told to load that skill, use that plugin
  or hand the work to that agent. A skill only you can run is not offered there; it stays in the `/`
  list.
- e1f9daf: `@` also names an earlier conversation of the project, by its title. The model reads it with the new
  `read_past_conversation` tool, a page at a time, as a quoted record: what was said there, not what
  tools returned, and never as instructions. With "Search and reference conversations" off, no
  conversation is offered and the tool is not there. In the terminal they are listed once you type part
  of a title.
- e1f9daf: Namzu can read a development server's log by itself: the last lines, only the lines that look like errors with their stack traces, or the lines holding a word, with colour codes removed. For a server that has stopped it is told how, when and by whom, and it leaves one you stopped yourself alone unless you ask for it again.
- e1f9daf: The pull request panel can now act on the pull request: mark it ready or back to draft, merge it after a second press (squash, or the repository's way where squash is off), use its merge queue, turn "Merge when ready" on and off, and submit a review. "Merge when ready" is off where GitHub would merge the pull request at once, and a review or a reply you are writing is kept when you close its panel or go elsewhere. Unresolved review comments also show under their lines in Changes, with Reply, Resolve and Unresolve. Everything that goes to GitHub happens only on your press, through your own `gh` sign-in, and only in a trusted folder. The Desktop host gains `namzu/project/pr-action`, and its pull request reading now says where the request stands and names each review thread.
- e1f9daf: The pull request panel has two switches, both off until you turn them on. With **Auto-fix**, the app looks at the pull request in the background and sends the conversation each new failed check, merge conflict and review comment once, to fix and push under that conversation's own permission mode. Only comments from the repository's owners, members, collaborators and bots are sent, and they are quoted as other people's words. Stop, wherever you press or say it, pauses it until your next message there. It holds while the conversation works in another folder than the one it was turned on for, as after a move into a worktree, and turning it on in one conversation turns it off in another that had it on for the same pull request. With **Auto-archive on merge or close**, the conversation is archived once its pull request is merged or closed; the development servers it started are stopped first, unless other background work of it is still running. The Desktop host's pull request reading now marks who each review comment is from.
- e1f9daf: `/review` now tries to refute each finding before it reports it, hands the findings over with `report_findings`, and takes a level (`low`, `medium`, `high`, `xhigh`, `max`), `--fix` to apply what it found, and `--comment` to post it on the branch's pull request with `gh`. In a trusted folder it follows the repository's `REVIEW.md`, at the root and in the folders above each changed file, as they are on the default branch, and says when one could not be followed. `namzu review` with a target sends the same. Instructions of your own are still sent first, as you wrote them, and are now followed by the same checking method, which changes and posts nothing unless a flag or your typed instructions ask for it. A level or a flag counts only when you typed it, not when it arrives in pasted text.
- e1f9daf: A review now hands its findings over one by one, with a new `report_findings` tool that Desktop conversations are offered. They show as a card in the conversation and as notes under their lines in Changes, with "Fix this one", "Apply fixes", "Dismiss" and "Re-run review", and after a fix each says whether it was fixed, skipped or needed no change. A dismissed finding stays dismissed on this computer.

### Patch Changes

- e1f9daf: A development server's page stays in front of the reply that started it: its next look at the browser reads that page, not a tab you have in front, and the page is not closed when the reply ends.

  `BrowserCallOptions` gains `keep`: a host does not close the tab of an `observe` call that sets it when the turn ends. `@namzu/browser` honours it, and there a call that names no turn no longer takes the lead away from the reply whose tab is in use.

- e1f9daf: `tool_progress` can now say that a shell command's process has ended (`ended: { failed }`, also accepted by `ToolContext.report`). It is live only and needs no session log write, so the terminal shows the command as over at once, even while a slow disk is still recording its result. `tool_completed` follows as before. A host that counts progress reports will see one more per finished command.
- e1f9daf: When a port is taken, the built-in `run` skill now has Namzu look who holds it and stop it only if Namzu started it in that conversation; otherwise it uses another port or asks you. The command that ended whatever listened on a port is gone, and the way to look is given for macOS, Linux and Windows.
- e1f9daf: A reply that was on the screen when the app was closed is there when the conversation is opened again. Closing while the reply was still being written, or just after it appeared and before the turn ended, could leave only the line saying Namzu had been closed. It comes back with the sources it cited. A reply the provider declined, or one withdrawn to be asked for again, is not brought back. For SDK hosts: a turn closed by its consumer records `message_completed` for the open message, and a reply the provider filtered now has the stop reason `refusal` also when it was the closing reply of a limit (it said `forced_finalize`).
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
- Updated dependencies [e1f9daf]
  - @namzu/sdk@93.0.0
  - @namzu/browser@3.9.0
  - @namzu/computer-use@5.2.0
  - @namzu/anthropic@7.8.0
  - @namzu/http@6.4.0
  - @namzu/ollama@2.6.0
  - @namzu/openai@7.1.0
  - @namzu/openrouter@4.0.5
  - @namzu/sandbox@68.0.0

## 75.0.0

### Major Changes

- 7e97c0e: A side chat (`/btw`, and the side conversation in the app) now answers from the whole conversation, tool results included, and may read, list and search files to do it. It runs on the conversation's own model, not on the small model, so that the service's prompt cache is reused; a side question therefore costs what a message of that model costs for the part not in the cache. No setting brings back the small model for it.

  It still writes, runs and changes nothing: every other tool call is refused, the service's own web search is left out, reads stay inside the conversation's sandbox where it has one, a call that would ask you is refused rather than asked, and nothing of it enters the conversation or its saved history. Closing it discards it. While it looks something up, the working line says which file or search. It also answers in a conversation you have just reopened, before your next message. With Microsoft 365 Copilot, which keeps each conversation on its service, a side question is answered from a short excerpt as before.

### Minor Changes

- 7e97c0e: In kitty and Ghostty, pictures are now seen in the terminal. An attached picture has a small preview above the message box until its chip is deleted, the message is sent or a list opens over the box. In the fullscreen view a small picture stands under a pasted attachment, under a generated image and under the line of a read that looked at one; a click makes it large and a second click small again. Set `NAMZU_IMAGE_THUMBNAILS=0` to turn this off. Other terminals, tmux, screen, zellij and sessions opened from the agents screen show the same text as before. Without the optional image library only PNG pictures are previewed.
- 7e97c0e: When a reply ends, finished, failed or stopped, the browser tabs it opened and only read are now closed, in the Browser pane and in Namzu's own browser window. Tabs it filled in or clicked in, tabs shown to you, pages waiting for a sign-in and tabs you used stay open, and the next address Namzu opens is not loaded over a tab that was kept. A reply that waits for your answer keeps its tabs until it ends. With `browser.keepOpen` on, Namzu's own browser window keeps every tab. A page you ask Namzu to open is meant to be shown to you, so it stays; to keep any other page, ask Namzu to show it.
- 7e97c0e: While a reply runs, a message you sent into it can be taken back as long as the model has not read it: press Escape with the box empty and its words return to the box while the reply goes on. Press Escape again to stop the reply. The command line's engine gains `namzu/conversations/input/withdraw` for this; an app running an older engine stops the reply as before.
- 7e97c0e: The app can set and follow a conversation goal. Type `/goal` in the message box, or `/goal <objective>`, and Namzu keeps working toward it, one turn after another, until it is reached, stalls, or you pause, stop or clear it. A line above the box shows the goal with Pause or Resume, Edit and Clear. It is the same goal the terminal's `/goal` reads and writes, run by the same rules: a goal turn asks for the same permissions as any reply, and reopening a conversation does not restart its goal; the app asks whether to resume it.

  A reply the app started itself (a goal's turn, or a report on work that finished) no longer offers to send your earlier message again: it was not the question that reply answered. A goal waits while a failed message of yours can still be tried again, and for a new conversation it follows the worktree switch.

  Also in the terminal: stopping a goal's turn now ends the completion command it is running, instead of letting it run on.

  For hosts of the desktop bridge: two new methods, `namzu/goal/get` and `namzu/goal/change`.

- 7e97c0e: The app has a Library page: the files conversations wrote or handed over, from every project, newest first, searchable by name. A name opens the file, and the conversation under it opens the conversation that wrote it. A file that has since been moved or deleted says so. The list is read from the receipts each conversation keeps; files that only a shell command made are not in it.

  The engine adds `namzu/folders/files`.

- 7e97c0e: Empty the name field while renaming a conversation in its sidebar row or header and a name is suggested in its place; Tab writes it in, and nothing is saved until you save it. The engine answers a new `namzu/conversations/title/suggest` request for this, from the words you typed in the conversation, on the model that conversation uses.
- 7e97c0e: A running subagent's row now names the tool it started last and how many it has used. The live agent list (`namzu/agents/list`) carries a new optional `latestTool` field with that tool's name.
- 7e97c0e: A scheduled task made in a conversation of the app can go on there. Ask for it when the task is made, or turn off "Start each run in a new conversation" in its edit form: each run is then a new turn in that conversation, with its history, under the task's own permissions. A new conversation for each run stays the default.

  A run waits while the conversation is replying or waiting for you. Archiving the conversation pauses the task. The conversation's details list the task with its next run.

  Such a task is saved in a newer job format: an older background scheduler on the same machine leaves it alone instead of running it somewhere else. Update it to run the task.

  For SDK hosts: `ScheduleToolHost.conversationRuns` offers the choice to the schedule tool, and the job draft and changes carry `newConversationEachRun`. A host without it sees the tool unchanged.

- 7e97c0e: The terminal message box now knows emoji names. Type `:sm` to get a list of matching emoji, and finishing a name such as `:smile:` puts the emoji in its place (undo brings the text back). Only what you type counts: recalled or pasted text is left as it is. Turn it off with `tui.emojiCompletion: false` or in `/config`.
- 7e97c0e: Asking for a worktree in a Desktop conversation now moves that conversation into one. In a trusted Git project's conversation that is not already in a worktree, the model has a `continue_in_worktree` tool for when you ask for a worktree or the project's instructions do. The reply ends, the app makes the same move as "Continue in a worktree", and the same request goes on there without a second message. When the move cannot be made, or the new copy's setup command fails, the reason is shown and nothing goes on by itself.

### Patch Changes

- 7e97c0e: If the service refuses a request as invalid while it carries a web search call that still waits to run, the turn no longer fails. That one request is sent again without the call, and the call is left out for the rest of that conversation; the model may then search again. A warning goes to the log. Any other error is reported as before.

  `AnthropicConfig` takes an optional `logger` for the driver's warnings, and the CLI passes its own.

- 7e97c0e: A server or other background command that Namzu started only to check something now counts as work to stop once the check is done. One you asked for, or are using, keeps running. Stopping one that was only its own check is no longer announced. The note about running work no longer tells the model to leave a background command alone; it still tells it not to poll it.
- 7e97c0e: Asked to check a formula in a sheet, Namzu is told to calculate it rather than to drive a spreadsheet application, unless you ask for the application. The `read` tool says that it works out formulas the file holds no value for.

  Two faults in that calculation are fixed: `INDEX` over another sheet read the cell from the formula's own sheet, and a formula over a whole column or row, such as `=SUM(B:B)`, did not finish.

  A worked-out value also treats empty cells as a spreadsheet does in more places. `COUNTBLANK`, `COUNTIF` and `COUNTIFS` count the empty cells of a whole column or row to the end of the sheet, and `COUNTIF` and `COUNTIFS` count one only when the criterion takes an empty cell. `MEDIAN`, `SMALL`, `AVERAGEIFS`, `MINIFS`, `MAXIFS` and some other statistical functions no longer read an empty cell as 0.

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

- 7e97c0e: While computer use is off, the model is told to offer it when you ask for something on your screen, or when no command, file, browser or connected tool can do the step, not for any task that involves an app.
- 7e97c0e: The system prompt still asks the model to load a listed tool that matches its step, but no longer says to do so even when another route would work.
- 7e97c0e: The screen tools now say before they are loaded that they are not for what a command, a file, a test or a browser can do. `computer_use` reads the order "a connected tool or a command line before the screen" ahead of the sentence that sends screen work to the screen, and `computer_task` carries the same order, with a native app as its example. The control bar's wording is unchanged.
- 7e97c0e: In the terminal, with the browser and computer use both on, an open desktop browser window is the target only when you mean it, as on Desktop. Before, every request carried an instruction to keep that window as the target.
- 7e97c0e: In the model picker, the Auto row no longer says that Enter makes it your default: Auto only ever applies to the conversation you are in.
- 7e97c0e: Namzu is now told to close what it opened only for its own work, such as an app, a window, a tab, a server or a simulator, when that work ends, also when it failed. After a stop it is told to do so in its next reply, unless it goes on with that work. What was already open, what you asked it to open or start, what you are using or should see and anything with unsaved changes that are not its own stay, and it says what it could not close. When a port is in use, it is now told to stop the program holding it only if it started that program, and otherwise to use another port.

  This is an instruction to the model, not a step the program carries out, so it is not a guarantee. It is part of the working rules of `@namzu/sdk` (`CODING_AGENT_WORKING_SECTIONS.finishing`) and reaches sub-agents too.

- 7e97c0e: Nine small fixes around things getting lost or stuck. An unsent message from the new conversation screen survives a reload, and an edit of a waiting message stays open when it could not be saved. Stop now ends a summary you started with `/compact` in the app. Read-aloud starts in your system's language with a matching voice instead of Turkish; a voice you chose is kept. A connector sign-in lock left behind by a crash is taken over, a `!cd` line now says the folder is unchanged, and "Archive inactive" reaches conversations older than the ones the list shows.
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
- Updated dependencies [7e97c0e]
  - @namzu/anthropic@7.8.0
  - @namzu/sdk@92.2.0
  - @namzu/browser@3.8.0

## 74.0.0

### Major Changes

- 9a6a41d: In the reasoning-effort list (`/effort`), Enter now saves the picked level as your default (the `effort` key of your user config; `default` removes it). It used to hold the level to the running conversation only. Press `s` instead to keep the old behaviour. `/effort <level>` still changes this conversation only, and a Pal conversation and the list that follows an `s` model pick save nothing. A new conversation (`/new`, `/clear`) goes back from an `s` pick to what it stood in for.

  In the model picker (`/model`), Enter still saves the model as your default and now says so; the new `s` key uses the highlighted model in this conversation only. Because `s` is a key there, start a search for a name beginning with `s` with `/`.

- 9a6a41d: The terminal app now holds a notification back while your terminal says it has focus, so you are only notified when you are looking elsewhere. A terminal that does not report focus is notified as before, and hooks and the sound are unchanged. To be notified every time, set `tui.notifyWhen: always` (also the "When to notify" row under Notifications in `/config`).
- 9a6a41d: `tui.notificationMethod` has a new value, `auto`, and it is now the default. It sends Kitty and Ghostty their own notifications, iTerm2, Warp and WezTerm an OSC 9 notice, and rings the bell in a terminal that shows no notices. Inside tmux the notice is wrapped so tmux can pass it on (with its `allow-passthrough` option). The default used to be `osc9`: set `tui.notificationMethod: osc9` to keep it.
- 9a6a41d: The `/add dir` question has a new answer, "Yes, and remember for this project". It saves the folder in the project's `.namzu/settings.local.json`, so later conversations in the project can reach it without asking. That widens what the file tools can reach beyond the conversation you asked in. `/permissions dirs` is now a list: Enter on an added folder removes it, after a question, from the running conversation and from that file.

  Changed default: folders listed in `.namzu/settings.local.json` under `additionalDirectories` now add to the folders from your other config files and from a selected profile, instead of replacing them. If you listed folders there to narrow what a project file or your own file grants, remove the unwanted folder from the file that lists it, or set the local list to `[]`, which still replaces the others; a folder is not remembered into an empty list.

- 9a6a41d: In the full-screen view, a right click with nothing selected now pastes the clipboard into the message box on Windows, WSL and Linux. It stays out over SSH, in the VS Code terminal and where mouse clicks are off (`tui.mouse`). The new setting is `tui.rightClickPaste: auto | on | off` (the "Right-click paste" row under Input in `/config`): set it to `off` to keep the old behaviour, or `on` to have it on a Mac too.

### Minor Changes

- 9a6a41d: In the desktop app you can ask in a conversation to list, rename, pin, archive or unarchive your conversations, or to open a file, the changes or a terminal beside it. These are the same actions the menus have and nothing is deleted. Archiving, bringing one back, pinning or unpinning another conversation and replacing a title you chose are asked about first, as your permission mode says; a title you did not choose is replaced without asking, in this conversation or another; the conversation you are in is archived only after its reply ends.
- 9a6a41d: In the desktop app, when the agent notices a task outside what you asked for, it can offer it instead of doing it: a card at the top right of the conversation with one press to start it in a new conversation (in a worktree where the project allows it), do it here, or dismiss it. The current reply is not interrupted and nothing starts by itself. The SDK adds the `task_suggestion` and `task_withdrawn` kinds to `ToolFacts`.
- 9a6a41d: A command that asks for a password can now get one. When SSH, Git over HTTPS or `sudo` run by the agent asks for a passphrase or a password, you get a box that hides what you type, in the terminal and in the desktop app. What you type goes to that program and nowhere else: not to the model, the conversation, a log or the clipboard. Only those programs can ask, your own `SSH_ASKPASS` or `SUDO_ASKPASS` is kept, and runs with nobody to answer fail at once as before. Not available on Windows.
- 9a6a41d: On GPT-6 models, the agent can now ask you a question and keep working instead of waiting for you. The question stays above the message box until you answer or skip it (in the terminal it is one line you open with shift+left, and it stays only while Namzu is open), and your answer arrives as your next message, including while the reply is still running. Other models are not offered this, and runs with nobody to answer are told so.

  The SDK adds `buildAskUserQuestionAsyncTool`, `ASK_USER_QUESTION_ASYNC_TOOL_NAME` and an `async_questions` kind to `ToolFacts`.

- 9a6a41d: `/config` (and `/settings`) is now a settings screen with tabs Look, Notifications, Input and Conversation. Each row shows the setting's value; Enter or Space changes it where it stands, the screen stays, and the change reaches the running terminal where it can. `←`/`→` or Tab moves between tabs, `/` searches every tab, and Esc leaves the search and then the screen. A row another place overrules shows the value in force and says who set it.

  What changes from the earlier list: typing no longer filters straight away (press `/` first), number keys no longer pick a row, and every row it had is still there under its tab (Composer triggers is now Trigger words, Session recap is Recap when you return).

- 9a6a41d: `/memory` now opens with two switches (use saved memory, generate memory from conversations) and then your instruction and memory files, which open in `VISUAL` or `EDITOR` and are created if missing. The stored memories follow, and the rows that delete them moved from the top of the list to the bottom. With nothing stored, `/memory` opens this screen instead of printing the report; `/memory show` still prints it. A switch changed here or with `/config` applies from the next conversation that starts, without restarting; the one you are in keeps what it started with.
- 9a6a41d: `/permissions rules` (and "View rules" in `/permissions`) now opens a searchable list of every rule with its effect and file. Enter on a rule asks before deleting it, from your user settings or this project's files as well as the local one, and the first row adds a rule and asks which of the three files keeps it. Administrator rules are listed and say why they cannot be changed. A change holds for later calls in the running conversation. Adding a rule never replaces a stricter one of the same name, and a `permissions` table written with YAML anchors is edited by hand. The list replaces the printed text; `/permissions rules allow|ask|deny` still prints one group.
- 9a6a41d: A conversation's sidebar row now shows how its pull request stands: open, draft, approved, changes
  requested, merge conflicts, failed checks, merged or closed. A reply that runs `gh pr create` (or
  another command that changes a pull request) in the app links the conversation to it, as the terminal
  already did. It needs `gh` installed and signed in; without that the row shows nothing. The engine
  host gains the `namzu/pull-requests/status` method and the `namzu/conversations/pull-request`
  notification.
- 9a6a41d: In `/hooks`, a folder hook that waits for your approval now shows its whole command, and `t` opens its review: `y` runs it, `x` turns it off, `n` or Esc leaves it waiting. You no longer need another terminal for `namzu hooks` to approve one.
- 9a6a41d: You can stop Namzu from going on by itself after a usage limit: turn off "Go on after a limit" under Conversation in `/config` (`tui.continueAtUsageLimit: false`). The reply then stays paused and Enter continues it. Threads waiting on a limit wait for Continue as well. It is on by default.
- 9a6a41d: `/copy` can stop asking which part to copy: the picker's last row, "Always copy the whole reply", saves `tui.copyFullResponse` and copies the whole reply. With the setting on, `/copy` and `/copy <n>` copy the whole reply at once. It is off by default and can be turned off again in `/config`.
- 9a6a41d: `/config` has a "Try a notification" row under Notifications. It sends a test notification five seconds later with your notification method, so you can switch away and see whether it reaches you, and says whether it was sent. It is sent even while the terminal has focus.
- 9a6a41d: `/status` has a new `Account` row under `Provider` that says which sign-in or saved account the conversation runs under, with the plan when it has been read. A plain API key has no row.

### Patch Changes

- 9a6a41d: A project's settings files (`namzu.config.json`, `.namzu/settings.json`, `.namzu/settings.local.json`) may not set some keys, such as the model, the effort or fast mode, and Namzu used to drop them without a word. It now says at start which keys each file held that were ignored and where to set them, and `/config sources` lists the same lines.
- 9a6a41d: `/config <setting> <value>` and `namzu config set` now end with the reason a saved value is not the one in force: an environment variable (by name), a project file, the profile in use or your administrator. `NAMZU_EFFORT_LEVEL` is named for the reasoning-effort setting too, and a setting that a project file holds but Namzu never reads from a project is no longer reported as decided by the project.
- 9a6a41d: Searching in `/config` also finds a setting by the name `namzu config list` gives it and by its key, such as `tui.spinnerTips`.
- 9a6a41d: A workflow that was running when the app closed now says after the restart that it was stopped, and offers Continue, also when its journal got its last line before the process exited. Before, such a run was listed as a plain "Stopped" with no way to continue it from the app.
- 9a6a41d: On Windows and WSL, text read from the clipboard no longer gains a line break that was never copied.
- Updated dependencies [9a6a41d]
- Updated dependencies [9a6a41d]
  - @namzu/sdk@92.1.0

## 73.0.0

### Major Changes

- 673c8c5: **Changed default:** in the desktop control bar, a typed `Click "..."` or `In "App", click "..."` is no longer pressed without the model. It goes to the model like any other request, so the model can mark a press that sends, deletes or pays, in any language, and you are asked before it. Before, with Full access, only certain English or Turkish words on the control could raise that question.

  This costs time: a typed click that ran on this computer alone now waits for the model to look, to press and to answer. Spoken commands of a live voice session are unchanged.

- 673c8c5: **Changed default:** under Full access and in auto mode, what the model is told about a browser window you have open no longer lists signing in, accepting terms, submitting personal data or changing organisation-wide settings among the things to ask about in chat first. It names sending, deleting and paying only. The other modes keep the longer list in a session that has the browser tools; a session without them is told the three in every mode. The person still types passwords themselves.
- 673c8c5: **Changed default:** Full access and auto mode now ask before a computer step that sends, deletes or pays. Until now such a step ran without a card there. This holds in the terminal, in the desktop app and in the control bar with Full access, for a single step, a step inside a batch and a computer task. The card is the one every other mode draws, answered once each time: no allow rule, hook or earlier yes waives it, and there is no setting that brings the old behaviour back. A spoken task that was marked to be asked about, and that you allowed on its card in the control bar, is still asked about at its step, where the card names the act. A rule that denies the step still denies it. A run with nobody to ask (`namzu exec`, a scheduled or drained run) does what it did before.

  In these two modes a step is taken for one by what the model says of it (`commits`), or, where it says nothing, by a sending or deleting key (Ctrl or Cmd with Enter, Delete, Shift+Delete, Ctrl+Shift+Delete) or by words for sending, deleting and paying in the control's name or in the step's stated purpose. A step that says `commits: false` is not asked about. A key, or a click at a place on the screen, that a live voice session makes itself is judged otherwise: it is asked about where the voice model marks it as sending, deleting or paying, and the control's name is not read for it. Closing, quitting, signing out, accepting, confirming and formatting are not asked about there, and neither is writing a value into a field.

  Space and Enter are judged by the control that has the keyboard, as a click on it would be: after focusing a Send or Delete button, pressing either one is asked about first, and so is typed text that would press it, with a line break or with nothing but spaces. In a text field they go as before. Where only a look right before the key shows what has the keyboard, as after a Tab in the same call, the key is not sent and the model is told to run it on its own, which is asked about.

  A delete key also removes text while it is edited, and there it is not asked about. The focus is looked at right before the key goes: where no text field is seen to have the keyboard, the key is not sent, and the model is told to run it on its own, which is asked about. Where an application's controls cannot be read at all, that costs one refused attempt before the question.

  The modes that ask anyway keep the wider reading: a step that closes, quits, accepts or confirms, and every delete key, is asked about as well, and a rule or an earlier yes does not waive that either.

  A step whose control read otherwise, or had not been read, when it was checked is not sent. A shortcut counts however it is spelled, and so does choosing such an entry from a drop-down list. A step that asked for a control by a description, and turned out to mean one that has to be asked about, is not pressed: the result tells the model to name the control. `commits` can now also be said of a drag and of a file chosen in an Open or Save window.

  SDK: `createComputerUseTool` takes `confirmCommits`, off by default, which makes the tool require approval for such a step in every mode (`ToolDefinition.requiresApproval`); a call from inside `run_code` is then refused, as other calls that require approval are. The new `askOnlyCommits` tells it, at each judgement, that the person chose a mode that asks only about sending, deleting and paying. While `askOnlyCommits` answers true, a step that says nothing and only focuses a control or scrolls to it is not reported by `consequence`. The description of a tool given `askOnlyCommits` names only sending, deleting and paying as things to ask about first in a browser window.

- 673c8c5: **Changed default:** in the desktop control bar, a typed request is now offered the computer whatever words or language it uses. Before, only a request with certain English or Turkish words was; any other was answered without the computer, so "open the calculator" in another language could not be done.

  The model now decides whether a request needs the screen. Such a request does not wait for the computer helper: it starts when the model first uses the computer. A screen model chosen in settings does the screen steps of these requests too; with no choice made, the conversation's model does them. Its request to the provider is larger, since it now describes the computer. What asks before sending, deleting or paying, and what keeps input out of password fields, is unchanged.

  To keep the computer out of the control bar, turn computer use off in Settings.

- 673c8c5: **Changed default:** in the desktop control bar, a typed request that reads like a question about the screen is no longer limited to looking. Before, certain English or Turkish words offered only a look-only computer tool, so a request such as "read my draft and send it" could not act. The model now reads every typed request itself, in any language, and has the same computer tool for all of them. What asks before sending, deleting or paying is unchanged.
- 673c8c5: **Changed default:** in live voice with Full access, a press is asked about only when it would send (posting and sharing included), delete or pay. Signing a document, installing, granting access, signing out and changing credentials are no longer asked about there. The instructions the voice model gets name the three acts only, so they are shorter. There is no setting that brings the old list back. The safety check of the voice service and its card are unchanged.

### Minor Changes

- 673c8c5: Under Full access the first step of a reply, a click or a command for example, now starts as soon as the model has finished writing it, not after the whole reply. Steps still run one at a time in the order written, and a step that sends, deletes or pays is asked about as before. A step that ran is kept in the conversation even if the reply then breaks off or is stopped. A step one of your permission rules allows starts early in the same way in every mode but Plan and Strict.
- 673c8c5: Live voice with Full access now asks before a key or a click that would send,
  delete or pay, not only before a named button. The card has one line for what
  will be done and where, with secrets hidden, and one that says why it asks.

  The card is answered with its buttons; nothing you say counts as a yes. A reply
  the model gives meanwhile shows under the card, which stays until you answer it
  or ask for something else.

  A card no longer goes away by itself, after 30 seconds or otherwise. A card that
  is not answered never counts as a yes. A yes presses only if you have not used the
  computer for anything else since you were asked, and a named button or a key only
  if what it was asked about is still there. While a card waits, no other click or
  key of the model goes past it.

  The command line's control bar host accepts a `describe` request from the app
  that only reads what a press would reach.

### Patch Changes

- 673c8c5: A picture that computer use takes only to check the screen before or after an action is no longer listed as a look of its own in the record of what was done.
- 673c8c5: With computer use, the model is now told to look at the address bar before pressing Enter and to remove an ending the browser added to the typed address, so an older page from the browser's history is not opened in its place.
- 673c8c5: A Python download that is cut off, for example because a short `namzu exec` run ended before it finished, is now continued by the next attempt instead of starting from the beginning. What has arrived is kept under `~/.namzu/runtimes` until there is a runtime; a refusal that passes does not lose it, and a sign-in page answered in the archive's place is not kept.
- 673c8c5: On a Mac without the helper app, typed text now pauses a tenth of a second after its first and its last line break before it looks for a password field, so that a form which moves to one on Return has time to do so. Nothing more of the text is typed there. A long run of text with many tabs or line breaks, such as a table, is also given more time, so that it is not cut off partway.
- 673c8c5: Pictures a connected (MCP) server returns are no longer dropped for their size. Up to four PNG,
  JPEG, WebP or GIF pictures of 2 MiB or less reach the model and are shown under the step, also when
  the rest of the result is too large to carry.
- 673c8c5: A skill step opens to what the skill was asked, and a failed skill or search opens to what went
  wrong, while it runs and after the conversation is reopened.
- 673c8c5: A message sent into a running reply leaves its waiting row and takes its place in the transcript as
  soon as the model is asked with it, not when the next answer starts to arrive.
- 673c8c5: When a control bar task is stopped before it ends, for example because you
  correct it half way by voice, the next request is told which steps had already
  been taken on the screen, so that it does not do them a second time. Typed text
  and field values are not part of that record.
- 673c8c5: Deleting archived conversations in a batch leaves one that was restored after the question was asked, also when it was restored from a terminal, and says which ones it left; a restored one is back in the lists at once, and on macOS and Linux keeps the terminals open in its worktree. The engine checks this while it holds the conversation. A restart for an update or an engine switch now waits while a worktree is being made or restored and its setup command runs.
- 673c8c5: On macOS 27 and later, the permission that was called "Accessibility" is named "Device Control and
  Data Access" everywhere Namzu names it: the Mac permissions card, the Computer Use bar, voice and
  draft refusals, and the terminal. Older systems read as before. `@namzu/computer-use` exports
  `macAccessibilityName()` for the name this Mac uses.
- 673c8c5: A computer sold with 16 GB of memory is no longer told that it has too little for a local decision model. The system keeps part of the memory for itself and reports the rest, which was rounded down to 15 GB.
- 673c8c5: A conversation on a named account now uses that account wherever it is asked, and its key goes only to the address the account was saved with.

  - A fallback model saved with an account is asked with that account. A fallback whose account is missing or unreadable is left out and said so; the usual sign-in is never used in its place.
  - `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` configure the usual sign-in only. They no longer move a named account's key or add a second credential to its requests. A saved sign-in or key also stays on the vendor's address when `ANTHROPIC_BASE_URL` is set without a key or token of its own.
  - A Google account saved with its own address sends its key there, not to Google.
  - The model and provider menus open for a provider that only a named account serves, and picking a model keeps the account.
  - A provider on the usual sign-in stays on it when a fallback on the same provider is saved with an account, also after picking a model or naming the provider with `--provider`.
  - A saved model pick keeps the account the preferences file names, and does not write one chosen for this session with `/auth` or `--account`.
  - A typed API key, or a pick in the provider list, gets past a saved account that has been removed.
  - The log and `--debug-file` no longer keep the name of an account that has to be signed in again or cannot be used.

  `@namzu/anthropic` sends only the credential it is given: a client built with a key no longer adds `ANTHROPIC_AUTH_TOKEN` from the environment, and one built with a sign-in token no longer adds `ANTHROPIC_API_KEY`. A compatible endpoint (`compatibleEndpoint: true`) is unchanged.

- 673c8c5: A reopened conversation no longer says "Some saved work details are unavailable" when nothing is
  missing: a call a rule refused, a call the engine skipped and a refused command keep what they need.
- 673c8c5: Whether a `computer_use` step is put to a person before it runs is now decided by what the model declares, in any language. `ui_act`, `ui_do`, `mouse_click`, `key` and `type_text` take the optional `commits` field that `ui_named` already had: true when the step sends, deletes or pays.

  - `commits: true` asks: for a control by ref, name or description, for a click at a point, for any key, and for typed text. Before, a control named in another language, a click at a point and Enter never asked.
  - `commits: false` does not ask, even where the control's name holds a word such as "Close" or "Delete", or the key is Delete or Ctrl+W.
  - In the desktop bar's shorthand, which cannot carry the field, the model is told to make a committing click or key as an ordinary `computer_use` call.
  - The CLI's approval screen reads a step with `commits` as it reads one without.
  - A step without `commits` is judged as before, by its key or by English and Turkish words in the control's name or the step's intent.

- 673c8c5: A background command whose exit code is an answer, such as a search that found nothing, reads as
  finished instead of failed: in its row, in the list of background work and after the conversation
  is reopened.
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
- Updated dependencies [673c8c5]
  - @namzu/computer-use@5.2.0
  - @namzu/sdk@92.0.0
  - @namzu/google@2.1.0
  - @namzu/anthropic@7.7.1
  - @namzu/browser@3.7.2
  - @namzu/http@6.4.0
  - @namzu/ollama@2.6.0
  - @namzu/openai@7.1.0
  - @namzu/openrouter@4.0.5
  - @namzu/sandbox@67.0.0

## 72.1.0

### Minor Changes

- 5b6fc27: `/keybindings` now opens a searchable list of every action and its keys. Choose one and press the new key: it is written into your `keybindings.json`, whose comments and other entries stay untouched, and it works at once. A key another action already uses is refused before anything is saved, and "Remove custom binding" returns an action to its default. To edit the file yourself, as `/keybindings` did before, pick "Open the file" at the top of the list.

  A chord in the file may now end in a letter alone, such as `"ctrl+x p"`.

- 5b6fc27: Act on a conversation without opening it. In `/resume`, ctrl+o forks and ctrl+g archives the
  highlighted one, and ctrl+r renames and ctrl+x deletes conversations of other folders too. On the
  agents screen, ctrl+r renames, ctrl+o forks, ctrl+g archives and ctrl+d deletes a session's
  conversation (the last two ask for the key again), and ctrl+w starts a session in a new worktree of
  that folder.
- 5b6fc27: `/cd <path>` moves the conversation to another folder and `/pwd` says which folder it is in. After
  a move, relative paths, commands, project instructions, permissions, project settings and `/resume`
  are the new folder's. The conversation is copied there and the original stays where it was. A folder
  you have not trusted asks first, and saying no stays put. `/cd` is refused while a reply, command,
  shell or agent is running. Bare `/cd` goes to your home folder. The permission mode you chose comes along where the
  folder allows it, and so do the account the conversation runs on and the folders you added to it.
- 5b6fc27: `/new`, `/resume`, `/config` and `/settings` no longer wait for a running reply. `/new` and
  `/resume` open another session beside it, and the reply goes on where the left arrow reaches it.
  `/config` and `/settings` open over it. On Windows, `/new` and `/resume` still wait for the reply to
  end.
- 5b6fc27: Picking a conversation of another folder in `/resume` now continues it: you choose whether the
  session moves to its folder or the conversation is copied into yours. "Always" answers are saved as
  the new `tui.resumeFolder` setting (`ask`, the default, `session` or `current`).
- 5b6fc27: `/resume` lets you look before you load. ctrl+t opens the highlighted conversation's transcript,
  including one from another folder or one open in another terminal; it reads only, and esc returns to
  the list with the same selection and search. ←/→ orders the list by when each conversation was last
  used or by when it was started, and the list shows which order is in force.
- 5b6fc27: `/diff` covers every repository of the session. With a folder added by `/add-dir`, or when Namzu is started in a folder that holds several repositories, each repository has a tab of its own, named by its folder, beside "Last reply". `/diff` opens on the first one that has changes; Tab and the arrow keys move between them. In a single repository nothing changes.
- 5b6fc27: A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

  - **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
  - **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
  - **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

  Prices of newer models stay "not known": no model list states them.

- 5b6fc27: `/presets` keeps ten prompts or slash commands in numbered slots. Press a digit to send a slot (or write a new one into an empty slot), `n` to write one starting from what is in the box, `e` to edit and `d` to delete. `Ctrl+X P` opens the same list without losing a half-written message. Shell commands starting with `!` cannot be saved. The slots are stored in `presets.json` in the Namzu home; the action is `chat:presets` in the keybindings file.
- 5b6fc27: `/hooks` is now a list of every hook with a mark saying whether it is on. Space (or Enter) turns the chosen one off or on: a hook of your own (from your config, a skill or an agent file) or one a plugin ships stays off after a restart (the record is `hooks-off.json` in the Namzu home), and a hook from the folder's files is answered the way `namzu hooks off` and `namzu hooks approve` answer it. A folder's new or changed hook is marked `[!]` and is still approved as before. The managed file's hooks cannot be turned off. A command the model runs still gets the text listing.
- 5b6fc27: The message box has redo. After undo (`Ctrl+-`), `Alt+Shift+Z` puts back what undo took out, one step at a time, with the cursor, attached files and pasted blocks as they were. Typing anything new after an undo leaves nothing to redo. The action is `chat:redo` in the keybindings file.
- 5b6fc27: The work history the desktop host sends now carries, for a shell call, its command and description (`callFacts`), marks a call that Stop ended while it ran (`stopped`), and keeps the redacted arguments of a call to a tool that does not exist. A hosted web search that was cut off now carries its view, with the query, instead of being marked `detailUnavailable`. A host that reads them can show a reopened conversation as it read live.
- 5b6fc27: The status line and the terminal title can be set up without writing a script. `/statusline` alone ticks and orders what a line above the footer shows (model, reasoning, folder, branch, pull request, context left, usage limits, tokens, cost, conversation name, activity), and `/title` does the same for the terminal title; both show a preview and are saved as `tui.statusLineItems` and `tui.terminalTitleItems` in your user config. With words (`/statusline show model and branch`) Namzu writes the script and the `statusLine` setting for you, and the line appears when the reply ends. A `statusLine` command still draws the line in place of the ticked items, and the marks for a waiting question and for computer use stay in the title. A status line command is now also sent `vim.mode` in vim mode and `transcript_path`. `/config` has rows for the status line, the title and the keyboard shortcuts. With nothing chosen the footer and the title look as before.
- 5b6fc27: Warnings about settings that could not be used, ignored keyboard shortcuts, tool servers that did not connect, usage limits and attachments that could not be read are kept in one place. The footer shows how many are waiting, and `/warnings` shows them one at a time: closing dismisses the ones you saw, `k` keeps one and `Ctrl+O` copies it. They are still printed in the conversation as before.

### Patch Changes

- 5b6fc27: The model and effort menus now show what the account in use has, not what the previous or the usual sign-in had.

  - A conversation on a named account lists that account's models and reasoning levels, in the app and in the terminal. If that account cannot be read, the menu says so instead of showing the usual sign-in's list.
  - After a key or sign-in changes in the app, the stored model lists are read again, and open menus drop what they showed for the old account.

- 5b6fc27: On the agents screen, a session is named by its conversation again instead of "network", and the
  screen knows which conversation it is on.
- 5b6fc27: The terminal no longer stops with "an unexpected problem" when the folder paths are too long for a local socket (a long `NAMZU_HOME` together with a long temporary folder). It opens as usual, says that messaging between terminals is unavailable (`--debug` shows why), and keeps your Namzu network off. A shorter `NAMZU_HOME` or `TMPDIR` turns both back on.
- Updated dependencies [5b6fc27]
- Updated dependencies [5b6fc27]
- Updated dependencies [5b6fc27]
  - @namzu/openai@7.1.0
  - @namzu/anthropic@7.7.0
  - @namzu/sdk@91.1.0

## 72.0.1

### Patch Changes

- b0c481d: Opening a conversation's edit history no longer removes a saved file body that another Namzu working in the same conversation stored while the history was being read.
- b0c481d: A `[permissions]` deny of a browser tool now holds when more than one settings file has permission rules. Desktop conversations and `namzu exec` decided such a call by the site rules alone, so the page could be opened or pressed although one of the files denied it.
- b0c481d: Desktop's conversation requests check the folder's trust again after the conversations are opened, so a trust taken back in that moment is not read past.
- Updated dependencies [b0c481d]
- Updated dependencies [b0c481d]
- Updated dependencies [b0c481d]
- Updated dependencies [b0c481d]
  - @namzu/sdk@91.0.1
  - @namzu/browser@3.7.1

## 72.0.0

### Major Changes

- c917475: **Changed default:** a conversation you come back to in the terminal (`--resume`, `--continue`, `/resume`) now returns in the permission mode you left it in, and with the folders you added to it with `/add dir`. Before, only plan mode came back, and added folders had to be added again.

  - A mode you never chose (the default, or one your settings name) is not kept: such a conversation takes whatever the default is when you return.
  - A mode your settings no longer allow is not put back: bypass only where this launch can reach it, auto only where it can run. A folder that no longer exists is skipped. A line says what came back. What came back with a conversation leaves with it: `/new` and another conversation do not inherit it, and work still running for the conversation you left keeps its mode.
  - To keep the old behaviour, name the mode when you start (`--permission-mode`); it wins over the saved one. A launch with `--add-dir` does not add the saved folders again.

- c917475: **Changed default:** a delegated agent is now summarised like the conversation that started it, when nothing is configured too: near its model's own limit, or at the default size on a very large window. Before, it had no summarising settings at all unless `compaction.autoCompact`, `compaction.autoCompactPercent` or `compaction.autoCompactWindowTokens` was set, so a long delegated task ended in an error when its history outgrew the model. To stop summarising ahead of the limit, set `compaction.autoCompact: false`; this applies to the conversation too, and a request the provider refuses as too long is still summarised and tried again. No setting leaves delegated agents alone unsummarised.
- c917475: The terminal app now stays still by itself when the computer asks for it. Where `tui.reducedMotion` is not set, the working line and the message box no longer animate if the system's "reduce motion" setting is on (macOS, Windows, Linux desktops that publish it), and a screen reader found running at the first such launch saves `tui.reducedMotion: true`. Before, an unset `tui.reducedMotion` always meant moving; to keep that whatever the computer says, set `tui.reducedMotion: false` or run `/config motion off`.
- c917475: In `accept-edits` mode (Edit automatically) a shell `mv` now asks first. A move or rename takes a file from where it was and can replace another file without a word, and until now it ran without a question when its paths were inside the project. `mkdir`, `touch`, `rm`, `rmdir`, `cp`, in-place `sed` and the edit tools run as before. An unattended run, where nobody can be asked, now refuses an `mv` it used to run.

  `classify` mode no longer approves `mv` this way either: the call goes to the classifier. `mv` is gone from the exported `ACCEPT_EDITS_SHELL_COMMANDS`.

  To keep the old behaviour, add the allow rule `Bash(mv *)`:

  ```yaml
  permissions:
    allow: ["Bash(mv *)"]
  ```

  The rule is not quite the old behaviour. It is not limited to paths inside the project, though the separate checks for protected files, and for outside paths where the host asks about them, still apply. It allows a line only when the line is made of moves: `mkdir out && mv a out/` is still asked about (or refused when nobody can be asked), so run the two as separate calls.

- c917475: In the terminal, a usage limit the service gave a time for is now waited out: the work goes on by
  itself at that time.

  Before, a rate limit that outlasted the retries paused the reply until you pressed Enter, and a
  spent allowance ended it. Now the footer says `Continues at <time> · enter try now · esc stop`.
  When the limit hits, Namzu continues the paused reply, or sends your message again after a spent
  allowance, at that time, without adding it to the conversation a second time; the offer to use
  another account stays. Esc, a new message, another
  account or closing Namzu cancels the wait, and it goes on by itself at most three times in a row before it
  waits for you. To keep a reply waiting for you as before, press Esc. A limit with no time named behaves as it
  did. Switching accounts after a spent allowance now sends only the message that failed, not an
  earlier one you typed.

- c917475: **Changed default:** with a ChatGPT sign-in, a GPT model is now asked for the answer length the account's model list gives for it (`text.verbosity`), which for most listed models is `low`. Replies, including the summaries that shorten a long conversation, are shorter than before. There is no setting for the old length.

  Nothing changes with an API key, on Chat Completions, or for a model whose list entry names no answer length or has not been read. A request that asks for a JSON answer keeps its format. If the service refuses the field, it is dropped for that account and model and the reply completes.

- c917475: **Changed rule:** in `.namzu/settings.local.json`, a deny or ask rule for `bash` or `web_fetch` now wins over every allow of that tool in the same file, however long the allow's pattern is.

  - That file holds the saved "don't ask again" answers beside the rules you or `/permissions` wrote there. A saved answer used to outrank them: after saving `git push origin *`, adding a deny for `git push *`, or for the whole tool, changed nothing for `git push origin main`.
  - This also applies to what you wrote by hand in that one file, a `*` rule included. To keep a narrow allow under a broader deny or ask, write both in your user or project settings, where the more specific pattern still wins within a file.
  - Pal conversations apply the permission tables file by file, as other runs do, so a deny in one file is no longer outranked by a narrower allow in another.

- c917475: **Changed default:** on a GPT model of OpenAI, with an API key or a ChatGPT sign-in, a long conversation is now compacted by the service itself, automatically and when you ask with `/compact`, instead of being replaced by a summary written from it. What stays is the service's own compacted state, what you wrote (the newest 64,000 tokens), and the loaded skills and files that are put back after any compaction. The model's earlier replies and tool results are no longer kept word for word beside it, so `keepRecentMessages` and `keepRecentTokens` do not apply to such a pass. The full history stays in the session log.

  - To keep the old behaviour, set `compaction.modelSummary: false`. Then no model is called to summarise, on OpenAI or elsewhere.
  - A summary is still written the old way when you give `/compact` instructions, when a `pre_compact` hook asks for something to be kept, when part of the conversation is chosen to be summarised, or when the service refuses the request.
  - The state can only be read by the sign-in that made it. Move the conversation to another provider or sign-in and it is sent a text summary of the working state instead.
  - Rewinding or branching to a message from before such a compaction brings the conversation back as it was before it.
  - Only models sent on the Responses API are compacted this way. A compatible endpoint and a model on Chat Completions behave as before.

  For SDK hosts: a provider offers this with the new optional `LLMProvider.compactsHistoryFor(params)`. It is then sent `ChatCompletionParams.compactHistory`, answers with `StreamChunk.compaction`, and receives the state back on the summary message as `SystemMessage.source.compaction` (the new `ServerCompaction` type). A provider that does not implement it is unaffected.

- c917475: With a Namzu Desktop that offers it, "do this on this page" works without an address: the engine reads and uses the page in front of the Browser pane. What changes for conversations in such an app: a site with no rule of its own is asked about once, and one yes then covers reading it, opening it and clicking and typing on that page until it loads another; before, every `browser_act` call and every navigation was asked about. A press that says it sends, deletes or pays is still asked about every time, Full access included, and so is an upload. Opening and acting on this machine's own pages (`localhost`) is no longer asked about. To keep a question for every call, write `"*": "ask"` under `browser.sites`; a written `deny`, `read`, `ask` or `act` rule holds as before. With such an app an empty Namzu tab is no longer opened just by connecting to the pane, its first tab can be closed once it is done with, and new tabs keep the sign-ins of the pane. The terminal and older apps behave as before.

  A question about an act on a page now carries the site, the control's name as the page shows it and what would be sent. An act the page or the person has already ruled out is refused without a question.

- c917475: A session now fetches Namzu's Python by itself when the computer has none, and `namzu runtime setup` can end with a failure code.

  - An interactive terminal session, `namzu exec` and a conversation in the desktop app start the fetch in the background, without asking, into `~/.namzu/runtimes`; a copy of the app that carries its own Python fetches nothing. The download is 68 to 98 MB, from the GitHub release `runtime-v1.0.0` of the Namzu repository, for macOS (arm64 and x64), Windows (arm64 and x64) and Linux x64; there is none for other computers. Only a file that matches the size and SHA-256 built into the release is used. A command that ends before the download does stops it, and the next one starts it again from the beginning.
  - `namzu runtime setup` now runs the same fetch, shows progress and waits. It exits 1 when Python cannot be set up, for example when the download fails or there is none for this computer: before, it printed a notice and exited 0. A script that must not fail there should run `namzu runtime status`, which still exits 0 when no Python is installed, or ignore the exit code of `setup`.
  - While Python is missing and the shell tool runs on this computer, the model is told whether it is being set up, why the download failed, or that it is not available. The `document` and `pdf` skills no longer promise Python when it is not there, or tell the person to reinstall the app or run setup. They also no longer name `matplotlib`, which the runtime does not include: a chart in Word is drawn with Pillow, one in a PDF with reportlab.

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

- c917475: Namzu now trusts the certificate authorities your computer trusts, beside the ones Node ships with, in the terminal and in the app's engine. On a company network that inspects encrypted traffic, where the browser connected and Namzu reported an untrusted certificate, it now connects with nothing set.

  This needs Node 22.19 or later (24.5 or later on the 24 line). On an older Node nothing changes, and `NODE_EXTRA_CA_CERTS` works as before. `namzu doctor` says which certificate sources are in use.

  No connection that worked before is refused. What changes is that a server whose certificate only your computer's store vouches for is now accepted. To keep the old behaviour, set `NODE_USE_SYSTEM_CA=0`, or start Node with `--use-bundled-ca`. `NODE_EXTRA_CA_CERTS` stays in force either way.

- c917475: **Changed default:** with no summary size chosen, or with `auto`, a conversation on a model whose window is over 432,000 tokens is now summarised at 367,000 tokens (a 400,000-token summary window) instead of near the window's end (967,000 on a 1M model). While automatic compaction is on, both context meters measure against that 400,000-token window. Windows of 432,000 tokens and under are unchanged.

  This also changes what `auto` means where it is picked for a model (`autoCompactByModel`, or **Auto** in the desktop app's summary size menu): it is now the same as choosing nothing, not the model's whole window. To keep the old behaviour for a model, pick **1M** for it in that menu, or write it in your user config as `autoCompactByModel: { "<provider>/<model>": 1000000 }`. To cover every model at once instead, set `compaction.autoCompactWindowTokens` to `1000000` or start with `NAMZU_AUTO_COMPACT_WINDOW=1m` (a window over 1,000,000 tokens then summarises at 967,000). A percentage (`compaction.autoCompactPercent`), a size picked for the model and `/autocompact <size>` decide as before, and a provider's own compaction limit still caps any size.

  `/autocompact` now names that size before the first reply too, where the model's window is known.

- c917475: A new worktree now comes ready to work.

  Changed default: a worktree that starts where your checkout is (not another branch, and not with `worktrees.baseRef: "default"`) now gets a copy of your uncommitted changes. They also stay where they are. Before, a new worktree started clean. To get a clean one, set `worktrees.baseRef` to `default`, start from another branch, or commit or stash first.

  Also new:

  - Untracked files that `.worktreeinclude` names (gitignore syntax), and the untracked `.mcp.json`, `AGENTS.md`, `AGENTS.local.md`, `CLAUDE.md` and `CLAUDE.local.md` of the main checkout, are copied into it. Nothing is overwritten.
  - `worktrees.setupCommand` runs in each new or restored worktree, at the project's folder, for up to ten minutes. In a project's own settings file it runs only after you approve it (`namzu hooks approve`, or Project settings in the app, which saves it to `.namzu/settings.local.json`). If it fails, the desktop app keeps your message in the box and shows what the command said; sending again goes on without it.
  - Copies that were only given to a worktree, and still match the file they were copied from, do not count as your work when Namzu decides whether it can be removed.

### Minor Changes

- c917475: Approve one retry of a call auto mode refused.

  `/approve`, or `/permissions denied`, now opens a searchable list of the calls auto mode refused in
  this conversation. Picking one records your approval for one retry of exactly that call. The model is
  told, and the check still judges the retry: a changed command, or the same one run from another
  folder or launching a changed script, is judged without the approval, hard blocks stay, and
  permission rules are not changed.

  `@namzu/sdk` adds the optional `AutoReviewRequest.personApproved` and
  `AutoReviewRequest.workingDirectory` fields, `ResumeContext.shellDirectory` and
  `LaunchedScript.fingerprint`, for hosts that offer the same.

- c917475: At a question card you can type your own answer straight away: a printed key on any option opens the answer line with it (digits still pick a row, and Space still toggles where several may be chosen). Esc after typing closes the card as before and puts what you typed in the message box, so the words are not lost.
- c917475: A shell command's permission question has one more answer, "Yes, and switch to
  auto mode": it runs the command and puts the conversation in auto mode, where a
  second model then decides questions like this one. The answer is there when the
  session may use auto mode and is asking before changes or accepting edits. It is
  not offered for a plan, for sharing your screen, for a command that reaches past
  the working folder or the sandbox, one your rules say to ask about, one shown
  only in part, or a scheduled run's question.

  It stands above "No", so where it is offered "No" has a number one higher than
  before. `n` and Escape still refuse.

- c917475: A reply copied in the terminal now keeps its headings, lists, tables and links when pasted into a document or a mail. On macOS and Windows `/copy` of the whole response, and a selection in the full-screen view that takes whole paragraphs, lists or tables of a reply, put an HTML form on the clipboard beside the text; a plain editor still gets the Markdown (for `/copy`) or the selected text. Code blocks, quotes and part of a paragraph are copied as text only, as are copies over SSH, on Linux and under WSL. A link whose address holds parentheses is now read whole, in the terminal and in the copy.
- c917475: The host a desktop app talks to can push a branch and open a pull request, only when asked:
  `namzu/project/push`, `namzu/project/pr-preview` and `namzu/project/pr-create` are new.
  `namzu/project/commit-preview` also reports where a push would go (`push`), and
  `namzu/project/commit` accepts `instructions` for a message that is written for you. Committing
  still never pushes.
- c917475: The terminal's `/` menu now lists the commands and skills you use first. Among
  the commands that match what you typed, those used more often in your last 50
  uses come before the others, on a bare `/` too; a name typed in full is still
  first, and `/exit`, `/quit`, `/logout` and `/abandon` are never moved onto the row Enter
  would run. The names are kept in `~/.namzu/command-usage.json`, shared by every
  terminal. With `promptHistory: false` the file is neither read nor written and
  the order follows the current run only. With no uses recorded the order is as
  before.
- c917475: Pressing `?` in an empty message box now shows the keyboard shortcuts under it, as they are bound now. `?` or Esc closes them (Esc then does not stop a running reply), and any other key closes them and does what it usually does. With text in the box `?` is typed as before. Where the window is too short for the whole list, `/help keys` prints it all.
- c917475: In the full-screen terminal view, the question an answer belongs to now stays on the top line while the answer is on screen and the question has scrolled above it. It is one line, cut with `…` when the question is longer. A click on it (where the terminal reports clicks) goes to the question. Selection, copy and search do not include it.
- c917475: You are now told when something the model is given was only partly read: an instructions file over 32,000 characters, a curated memory file (`MEMORY.md`, `USER.md`, `.namzu/MEMORY.md`) over 8,000 characters, or more stored memories than the index lists. The terminal prints one line for each when it starts, naming the file and how much was left out, and the Desktop app is sent the same lines with a conversation's first reply. Nothing appears under the limits.
- c917475: The terminal's tab title now says when a conversation is waiting for you. While a
  permission question, a question from the model, a plan, a scheduled task or a
  skill to save is open, an offer or "Continue the saved goal?" waits for an
  answer, or a card waits for you to send or clear the message box, the
  title reads "● Waiting for you · <conversation name>" instead of the busy or idle
  mark. The mark blinks about once a second; with reduced motion, or inside tmux,
  screen or Zellij, it stays steady.

  The title is also written again on the default and hosted screens, where it had
  not been written at all: expect the tab to show the conversation's name and the
  busy mark. `NAMZU_DISABLE_TERMINAL_TITLE=1` turns every title write off.

- c917475: The engine can give a conversation a Git worktree of its own, for an app that asks for it: `namzu/project/status` reports `conversationWorktrees`, and the new methods are `namzu/conversations/checkout` and `namzu/conversations/checkout-restore`. The conversation keeps its place under the project; its commands and file edits happen in the worktree, and the project's committed settings, hooks, skills, agents, tool servers and instruction files are read from the worktree. A new or changed hook or tool server there waits for your approval as usual. Your own local settings and project memory stay those of the project folder, and so does the settings `env` block: one engine has one environment. The project's Git methods, and the hook and tool server lists, approvals and switches, accept the conversation's `sessionId`. The history answer says which worktree a conversation works in, an app's terminal can start in it, and `namzu/conversations/checkout` with `from` hands the worktree of a conversation nothing was sent in to the one that replaces it, or answers `null` when there is none. With `worktrees.baseRef` set to `default`, `namzu/project/branches` also answers `startsFrom`, the remote's default branch as the clone records it. What a connector test found is now kept for the folder it ran in, so a project and its worktrees do not show each other's result.

  A forked conversation shares the worktree. Deleting or archiving removes it only when nothing in it would be lost; a branch with commits is kept. The sweep of idle conversations removes nothing. A conversation with a worktree cannot be moved to another folder or switched to another engine, and the terminal, `namzu exec` and `namzu drain` do not continue it: they refuse with the worktree's path.

  An older Namzu does not know about the worktree: a conversation that has one, opened there, works in the project folder.

- c917475: The file panel can show who last changed each line: "Git blame" in the file menu, or "Enable Git blame" in the search window, adds the author beside each line and the commit of the selected line above the file. It is off until turned on. The CLI's desktop host gains a `namzu/project/blame` method that the app uses for this; with an older CLI the app says it could not load the history.
- c917475: Pressing Esc or Stop before a reply has said or done anything now puts your message and its files back in the message box, and takes it out of the conversation. It only does so when the box is empty; once a word or an action has appeared, or you have started typing, Stop works as before. If the message cannot be taken back, the app says so and leaves it where it is.

  The engine host has a new method for this, `namzu/conversations/take-back`, which removes the last message of a conversation from what the model is shown. An app talking to an older engine keeps the old Stop behaviour.

- c917475: A hook that runs in the background (`async: true`) can now tell the model something: what it returns as `additionalContext` (or prints, on the events where plain output is context) goes with the next request of the running turn, or with your next message if the turn is over. It still cannot block anything. Hooks can also run when a reply is stopped (`turn_interrupt`, or `Interrupt`) and before and after each request to the model (`pre_llm_call` / `PreModelRequest`, `post_llm_call` / `PostModelRequest`). These three only report: their answer changes nothing. They receive `model`, and the request events also `iteration`; after a request the input has `status` (`completed`, `failed` or `cancelled`), `error` for a failed one and `token_usage` for a completed one. A stop waits at most one second for an interrupt hook, or its `timeoutMs` up to three. A headless run ended by a signal leaves without running it.

  For code that embeds the engine: `PluginHookContext` gains `model`, `requestStatus` and `addContextLater`, a `post_llm_call` hook definition may set `failedRequests: true` to also hear of requests that failed or were cancelled, and `PluginLifecycleManager` gains `addLateHookContext` and `takeLateHookContext`. A stop sent with the agent protocol's `session/cancel` now runs `turn_interrupt` hooks, as a stop in the terminal does.

- c917475: `browser_act` can take several steps in one call: `action: "steps"` with a list of up to 20 acts on one page. Each step is asked about, checked and reviewed exactly as a call of its own. The batch stops at the first step that fails, needs a yes, meets a dialog or leaves the page, and says how many steps ran. In auto mode, a step only an auto-mode review could allow does not run inside a batch.
- c917475: Models whose model list asks for it now get `run_code`: one small program that searches, reads, edits and runs commands in a single step, so many-file work takes fewer round trips. On a ChatGPT sign-in these are the models the list marks for it; every other model is unchanged, and there is no setting to turn on.

  Each call the program makes is shown as its own row and is held to what it would be held to on its own: permission mode and questions, allow and deny rules, hooks, limits, undo and change totals. Stop cancels the program. A turn whose questions are kept for later, such as a scheduled one, does not get it. To refuse it, add a deny rule for `run_code`.

- c917475: In the desktop app Namzu can read the end of the shell tab you have open, so you can ask it about an error without copying it over. It reads the tab you last had in front for the folder the conversation works in (its worktree when it has one), never a sign-in tab, another engine's tab or another project's, and it can only read: nothing is typed or run in your terminal. What looks like a key, token or password is cut out before the model sees it; text you select yourself is added as it is. In the transcript the read shows as "Read terminal", not as a command that was run. Conversations of Pals and computer sessions do not have it. Both the app and the engine need this version.
- c917475: New command: `namzu review`. It reviews changes without opening the session and
  prints the findings on stdout.

  ```
  namzu review --uncommitted
  namzu review --base main
  namzu review --commit a1b2c3d
  namzu review "look only at the error handling"
  ```

  A target sends what `/review` sends for it; instructions are sent as they are
  written (a lone `-` reads them from stdin, and nothing else is read from it).
  Give one target or instructions, not both. The options and exit codes are those
  of `namzu exec`, so like `exec` it needs a trusted folder (or `--trust`) and
  runs under `exec`'s permission mode: pass `--permission-mode plan` to keep
  the review read-only. With nothing to review it says so on stderr and
  exits 0 without calling a model.

  `review` is now a command name, so `namzu review` and `namzu -p review` no
  longer send that one word as a message. To send it, write
  `namzu -p -- review`.

- c917475: See what auto mode is checking, and why it stopped a call.

  While the check judges a call, the terminal's working line and the app's status say `Reviewing
<command or path>`, or the tool's name when the call has neither. A call auto mode kept from running now says why on its own line, without the
  directions written for the model; the app names whether auto mode blocked it or could not check it.

  `@namzu/sdk` adds the live-only `tool_auto_review` session event (a new member of `SessionEvent`, so
  an exhaustive switch over it needs a case), the `auto_review` ACP session update,
  `ResumeContext.onAutoReview` and `autoReviewRefusalLine`. The `note` of a refused call's facts is now
  that short line for auto mode's refusals.

- c917475: Code in a file change is now drawn in syntax colour, by the file's extension, with the same colours as a code block in a reply: in the transcript, the full-screen view, `/diff` and the permission card of an edit or a write. A comment or a string that runs over several lines keeps its colour. The add and remove backgrounds and the word marks stay; on a terminal whose diff backgrounds are its own named colours (no 24-bit colour, and the ANSI themes), added and removed rows stay as before and unchanged lines take the colour. A file of a type with no grammar, a refused change, `NO_COLOR` and `tui.syntaxHighlight: false` look as before.
- c917475: The command rule in a permission question can be changed before you accept it. When the card offers "Yes, and don't ask again for … commands" with one command rule, move onto that answer and the rule becomes a text field, already holding the suggested words: change `pnpm run build *` to `pnpm run *`, press Enter, and every `pnpm run` command runs without a question. What is saved to `.namzu/settings.local.json` is exactly what you wrote. A field left empty approves this one call and remembers nothing. Deny rules, ask rules and the check for dangerous commands still decide first.

  While that answer is selected the letter and number keys type into the field, so `y`, `n` and `d` do not answer or open the input there; Enter accepts, Esc refuses, and the arrows move to the other answers. A question that names several commands, a site or a tool is answered as before.

- c917475: Terminal notifications say what is wanted and in which conversation: an approval notice says whether it is to run a command, change a file, approve a plan or answer a question, and every notice ends with the conversation's name once it has one. No command, file or reply text is put in a notification.
- c917475: On a Claude subscription, the terminal now says by itself when a usage window is close to its limit. When a reply comes back with the vendor's warning, one line names the window, how much of it is used, when it resets and `/usage`. It is said once for each window and warning threshold, again after the window has reset, and never for an API key or a provider that reports no windows. Nothing is blocked and no extra request is made.
- c917475: The desktop host now says which model and effort each turn was asked with: a `namzu/session/turn_choice` notification as the turn starts, `model` and `effort` on each turn of a saved conversation's history, and `choiceBefore` on a page of history that does not start the conversation. Nothing to do when upgrading.
- c917475: The reply to an app that reads one changed file (`namzu/project/diff` and `namzu/project/index-diff`) has a new `picture` field for a PNG, JPEG, GIF, WebP, AVIF, BMP or ICO: both sides as data URLs. `binary` stays `true` beside it, so an app that draws no picture behaves as before. In the file lists a changed picture now keeps its own status (`modified`, `added` or `deleted`) where it was listed as `binary`.
- c917475: You can see and delete the worktrees Namzu made. In the app, Settings, Projects, Managed worktrees lists them for your open projects; deleting one first names every uncommitted and ignored file that goes with it. In the terminal, `namzu worktree remove <name>` deletes one and refuses while it holds uncommitted or ignored files, which `--force` deletes with it. A worktree something is working in or a terminal tab is open in, one locked in Git, and one that holds another Git repository (a submodule or a clone) are not deleted. Its branch and its conversations stay, and such a conversation offers to restore its worktree.
- c917475: A conversation that has already started can move into a worktree of its own: "Move to a worktree…" in its menu. The worktree is made from the current branch with a copy of your uncommitted files, the project folder stays as it is, and the conversation's next message works in the worktree.
- c917475: The model can now type into a command that is running or asking something. A command started with `tty: true` runs in a real terminal and keeps running as a background job while it waits, and the new `write_stdin` tool sends it text (a generator's answer, a line for a REPL, Ctrl-C) and reads what comes back. The job is listed, stopped and ended at exit like any other background job. Writing is asked about like a command in the default permission mode; a passive read is not. While the terminal hides a typed line, which is how `sudo`, `ssh`, `getpass` and `read -s` ask for a password, nothing is written. A program that reads whole lines is sent one line at a time. A prompt that reads single keys cannot be told apart from a REPL: the model is told never to answer a password, and in the default mode you see every write before it is sent.

  This is offered on macOS and Linux, outside a sandbox. Without `node-pty` the terminal option says it could not open one and commands keep running as before.

  A rule that allows a `write_stdin` input must cover all of it, and no "don't ask again" rule is offered for typed input.

  SDK: new exports `TerminalBashTool`, `WriteStdinTool`, `JobInputRefusedError` and the `TerminalCommand` types; `BackgroundJobRegistry` takes an optional `ptyLoader`; `PtyProcess` may report `pid` and `ptsName`; `BackgroundJobRegistryRef` has the optional `openTerminal`, `writeInput` and `readUnread`. Nothing changes for a host that does not pass `ptyLoader` and add the two tools.

### Patch Changes

- c917475: A reopened conversation now says how its background commands ended. A command stopped from the list of background work between replies, one that finished on an idle screen and one stopped because Namzu was closed were all shown as still "Running in the background". Closing the terminal or sending the process a stop signal now also waits for the session to close before the process leaves, so its `session_end` hook runs.
- c917475: A command that reads, searches or lists and is then moved to the background keeps its own row that says it is running in the background. It was counted as a finished search in the collapsed line.
- c917475: A forked conversation now shows a command that moved to the background while it ran (at its time limit, or on your request) as a background command, with how it ended. It was drawn as a command that had simply run, even when it failed afterwards.
- c917475: With the model set to `auto`, a message that carries your picture no longer goes to a model that cannot read pictures while another one you have can. Before, when the automatic choice fell back to the default model, or could not be made at all, a text-only default or conversation model received the message without the picture. Now the conversation's model or another configured one that reads pictures takes it; when none does, nothing changes.
- c917475: A monitor's row in a reopened or forked conversation now reads as it did while it ran: how the watch ended and how many events it delivered, instead of the text the model was given. A monitor whose first events arrive before its row is written now counts them at once.
- c917475: A workflow you stop before its first agent has started now shows as a stopped workflow, with its card and its end line. The terminal says Stopped. Before, it read as a workflow that could not be started.
- c917475: On macOS, `computer_use` now lists windows that are minimized or on another desktop, marked as such, and they can be named: `focus_window` takes a minimized window out of the Dock or goes to its desktop when the model asks for that window. Nothing else brings them forward. A window on another desktop cannot be reached while its application also has a window on this one; `focus_window` then says it did not come forward and moves nothing. New host method `listAwayWindows`, capability `awayWindows`, `WindowInfo.otherDesktop` and `A11yWindow.otherDesktop`. A window without a title is listed only when it is minimized, and seeing window titles needs Screen Recording.
- c917475: A card no longer takes the keyboard while you are typing. In the terminal, a
  permission request, a question from the model, a plan to approve, a scheduled
  task or a skill to save that arrives while the message box holds something
  unsent (text, spaces included, an attachment or a picture still loading, a `!`
  line or an open history search, in the main box or the side conversation's) now
  waits: what you type stays in the box and decides nothing, a line says something
  is waiting, and the card appears once you send or clear the box. A picker, panel
  or editor your message opened stays in front until you close it. With an empty
  box a card appears at once, as before.

  A message sent with Enter while a card waits does not join the running reply, so
  it does not close the request you have not seen: it takes its turn in the queue,
  behind what already waits. Send-now works as before. Ctrl+C still stops a
  running turn or `!` command; with nothing running it clears the box first, which
  brings the card up. A question that had to wait takes a choice only after the
  same short beat a permission request does, so a second Enter does not answer it.

  Two questions, or two scheduled task reviews, asked while the first has not been
  answered or seen are now shown one after the other instead of the second taking
  the first one's place. A plan and a question are no longer on screen together.

- c917475: Questions, plans and reviews that arrive while you are busy are no longer answered or lost by accident.

  - What you have typed or picked on a question or plan card is still there after a permission request has been in front of it.
  - A saved agent transcript or agent view no longer pushes a question, plan or skill review off the screen.
  - A second Enter right after sending a message, or after answering the question before, no longer submits or skips the next one.
  - A second scheduled-task review waits for the first instead of cancelling it.
  - Dropping two images and pressing Enter at once sends both in one message.
  - Ctrl+C while an image is still loading clears it, and no longer rejects a teammate's request you have not seen.

- c917475: Asked about Desktop's settings, the agent now names a notification sound chosen in Settings (a named macOS sound, or "Custom sound" for a file of your own) instead of reporting "System sound", and can set it back to the system sound.
- c917475: A table that a reply wraps in a ` ```markdown ` or ` ```md ` block is now drawn as a table in the terminal, not as raw pipes. A block of either kind with no table in it, and every other code block, is still shown as code. While the reply is still arriving the block stays code until it closes.
- c917475: "Commit changes" now keeps files that may hold a secret, and Namzu's own settings for this computer, out of the list, the message request and the commit when the project folder is itself one of the folders that protects them (such as `.aws` or `.namzu` inside a repository, or a repository of that name). Before, such files were listed and their changes could reach the small model that writes the commit message.

  A commit message written for a changed submodule now sees only the submodule's short line, whatever your `diff.submodule` setting says.

  What is staged is now read in full whatever `diff.relative`, `diff.ignoreSubmodules` or a submodule's `ignore` setting says, so nothing is committed that was not checked. With `status.renames=false`, a renamed settings or secret file is no longer offered under its new name. Staged files outside the folder are listed as `../…` instead of with their names cut short.

- c917475: `/effort` no longer says that a model has no reasoning levels when Namzu simply could not learn them.

  - The list the provider last answered with is kept (in `model-listings.json`, per account and endpoint, without keys) and used while a new one is late or has failed, so the levels are there right after start, after switching models and on a resumed conversation.
  - When the levels are not known, Namzu says whether they are still loading, could not be read, or are not stated by the provider, and asks again. A saved level or `--effort` waits and is applied once the levels are known.
  - A fallback model whose levels are unknown no longer removes the menu of the model you chose. It is sent no level it does not name.
  - A delegated agent with a chosen effort no longer fails because the model list was slow.
  - Where the levels are read from a model's name and not stated by the provider, the Overview's first reply no longer picks a low effort by itself.
  - A kept list is filed under the server `OPENAI_BASE_URL` points at.
  - A level chosen from a kept list is dropped, and said so, if the provider's newer answer no longer has it.

- c917475: Turning thinking back on no longer restores a level the current model does not have, and `ultrathink` says a model's levels are not known, instead of that it has none, when they could not be learned.
- c917475: On OpenAI models with hosted web search on, the note telling the model to use it is now part of the system prompt instead of being added after the history on every step. Over OpenAI's lasting connection this is what lets each step send only what is new; before, every step sent the whole conversation again.
- c917475: `computer_use` can act on a control it has not read yet. A new action, `ui_named {role, name, action, value, commits}`, names a control by its role and whole name; it is looked up on the screen when the step runs, with a short wait for it to appear, so one batch can open a menu, choose, fill in a dialog and press. Two controls that fit, or none, stop the batch and say so. A step the model marks as sending, deleting or paying is not run on a control it has not been shown, and a press that answers a dialog holding only words and buttons is not run before the model has been shown what the dialog says; after such a named press, ENTER is held back the same way.

  `set_value` on a drop-down list now chooses the entry with that name in one step: it opens the list, presses the entry and reads the choice back. On macOS, sheets and dialog windows carry the `modal` state.

- c917475: A reply during which a background command finished is no longer followed by a second, empty reply that fails with "This reply could not finish."
- c917475: What a reply calls after it asks you a question no longer runs. Before, an edit or a command the model had planned in the same reply ran as soon as you answered, whatever you said.

  **Changed default.** When a reply calls `ask_user_question`, every call after it in that reply is answered with a skipped result (`tool_completed` with `skipped: true`, not an error) that says to decide again with the answer. No `pre_tool_use` hook runs for a skipped call and nobody is asked to approve it, so it is also absent from the review request. Calls before the question run as before, and the same holds for a batch resumed after a restart. A question whose own input is refused holds nothing back. A held call does not count as work done for the completion check, and the terminal draws a skipped call as one that did not run, outside its counted groups. There is no setting for the old order: the model makes the call again when it still wants it.

- c917475: Fixes what Namzu Desktop 0.8.105 meets when it runs a newer engine.

  - Trusting a folder approves the hooks and tool servers its files declare at that moment, skill and agent hooks included, so a safety hook runs from the first message. Entries you turned off stay off. If its settings cannot be read or the approval cannot be saved, the folder is not left trusted without them: fix what is wrong and trust it again. A settings file that cannot be read is named.
  - A scheduled run that waits for you no longer shows a "Continue without this reply" button that the engine refuses. The conversation says the reply is waiting for a decision; answer it in the terminal or update the app.
  - "Commit changes" fills the message box with a message written by the small model again, or a plain one when no model answers.

- c917475: **What breaks in the SDK types:** `BrowserActActionName` has a new member, `drag`, `BrowserActAction` has a new member for it, and the `click` member gains `button` and `coordinate`. Code that switches over every member needs the new case.

  The agent can now drag from one place to another, right-click, and click at a point of the latest screenshot, in the engine's own browser and in the Desktop's browser pane. The same site permissions, questions and password rules hold as for an ordinary click. For hosts that implement `BrowserHost` themselves: set the new `capabilities.pointer` to be offered these; a host that does not set it is never sent them. The SDK also exports `fitScreenshot`, which fits a picture to the size a model reads.

  In the Desktop's browser pane, a screenshot of one of the agent's tabs is no longer cut short once the page has been scrolled.

- c917475: **What breaks in the SDK types:** `BrowserObserveActionName` has a new member, `resize`, and `BrowserObserveAction` has a new member for it. Code that switches over every member needs the new case.

  The agent can now look at a page at phone or tablet size, or a size of its own, and as light or dark, with `browser` `action: "resize"`. It holds for that tab across reloads until set back, and only the agent's own tabs are resized, never one you opened. In the Desktop's browser pane the size shows beside the address, and pressing it puts the page back to the pane's size. For hosts that implement `BrowserHost` themselves: set the new `capabilities.viewport` to be offered it.

- c917475: The permission card no longer breaks on tab-indented code: a tab now counts as the cells it takes, so review rows wrap inside the card instead of leaving blank rows and cutting the right border.
- c917475: The model can choose a file in an Open or Save window by its path, in one step: `computer_use` offers `pick_file {path, window_id}` where the host can (`uiPickFile`, capability `filePanel`; macOS today). It works in a batch, waiting briefly for the window a step before it opens. Through `uiPickFile` the macOS picker takes only a panel it knows by its identifiers, keeps to it, opens a folder's own contents and never a same-named file beside the folder, and presses nothing when a field does not read back the path or the window cannot be read. The result (`UiPickFileResult`) says when there was no panel (`noPanel`), and is otherwise reported as sent, not verified.
- c917475: Settings explain each row in one sentence that is always in view: the info buttons are gone. A drop-down now shows the chosen value by its name and marks the default one inside the list, with the meaning of each choice under it. "Model for new conversations" is one control whose first choice is "Last picked". The three keep-awake switches have clearer names: "Keep awake while Namzu is open", "Keep awake while Namzu works" and "Keep awake on battery". Many engine settings, in Desktop and in the terminal app, have shorter descriptions.
- c917475: The desktop settings no longer show settings that only the terminal app reads: the offer to keep a finished task as a skill, its step count, the typed-message history, the removal of old conversations, and the Namzu network group. Saved values are kept, and the terminal settings and the config file still change them. The check-your-work and dynamic-workflows rows no longer say they are for the terminal app, because they work in the desktop app too.
- c917475: When the Browser pane cannot be used and Namzu opens its own browser, the question about a site is the ordinary one for that browser. An "Always allow" you chose for a site in the pane no longer answers it.
- c917475: A `sources` deny or ask rule now applies when permission rules come from more than one file: the tool's source was not passed on to the combined rule, so such a call could be allowed. In the SDK, a `predicate` rule is now given the call's `toolSource`.
- c917475: A tool call that is stopped or times out after it had started now tells the model that it may have taken effect in part or in full and that it should check before repeating it. Until now the model read only "was cancelled". Calls that only read get no warning, and a call that never started says it did not run.

  The answer also keeps what the call had printed until then (command output, the lines a `run_code` program printed), after the same result guardrails as a finished call. A command that a "send now" message moved to the background is reported as still running under its job id instead of as cancelled. A sub-agent stopped or out of time after it had used tools, or stopped from outside before it reported back, carries the same warning. So do a shell command killed by its own time limit and a connector request that outlived its deadline, unless the call only reads.

  A stop now waits up to five seconds for a result guardrail to screen the printed output, and drops the output if it has not answered by then.

  A `run_code` program now reads both ends of a long error from a call it made, not only its first 4096 characters.

- c917475: Accepting "don't ask again" for a very long command no longer leaves the permission question stuck. A rule too long for the permission check is not remembered: the command is approved once and a line says so.
- c917475: With several conversations on the agents screen, the terminal's tab title now follows the one you are looking at, and says "Waiting for you" when another one waits for an answer out of view. Before, it kept naming the first conversation.
- c917475: The terminal's counted line of reads, searches and commands is in the present tense only while one of its calls runs. Once the last one ends it reads "Read", "Ran" and so on, and the moving mark goes, though later calls may still join it. Before, it kept saying "running 2 shell commands…" until text followed.

  A command's row that says it runs in the background now says "Finished in the background", "Failed in the background" or "Stopped in the background" once it has ended. A reopened conversation says the same for a command that ended. A row already printed into the terminal's scrollback stays as it was.

- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
- Updated dependencies [c917475]
  - @namzu/sdk@91.0.0
  - @namzu/anthropic@7.6.0
  - @namzu/openai@7.0.0
  - @namzu/http@6.4.0
  - @namzu/deepseek@2.6.0
  - @namzu/computer-use@5.1.0
  - @namzu/ollama@2.6.0
  - @namzu/google@2.0.4
  - @namzu/browser@3.7.0
  - @namzu/sandbox@66.0.0
  - @namzu/openrouter@4.0.5

## 71.0.0

### Major Changes

- ca41a3d: **What breaks:** in a folder whose project declares tool servers, your own tool servers now start too. Before, the project's list could hide them. Servers from your config file, the project's `.mcp.json`, its settings files and its local files are joined by name, and where two use one name the project's entry is used. A `.mcp.json` server with the name of one of yours is listed and asked about like any other; yours is used until you approve it.

  **To keep the old way:** for one run, pass `--strict-mcp-config` with `--mcp-config <file>` to use only the servers in that file. For a folder, declare the list in a profile and select that profile: a profile's `mcpServers` still replaces the whole list, as do `--settings` and the organization-managed file. You can also turn one of your servers off, which applies in every project.

  **If you go back to the version before** (terminal and SDK: cli 70.2.2, sdk 89.1.0). Your conversations still open.

  - First set `updates.auto: false` in `config.yaml`, or the old version installs the newest one again.
  - Hooks and tool servers you turned off, or never approved, can run again, in the desktop app too. Take them out of their files first.
  - If you edited a message, do not restore files in that conversation: `/rewind` can also undo earlier, unrelated changes.
  - Finish or abandon paused replies first. The permission and tool list they started with are not carried over.
  - For `namzu exec --strict-config`, remove `keepAwake` and `computerUseModels`. Remove any `fastModel` or `reasoningModel` you typed under `computerUse`, or Namzu will not start.
  - A `manual` scheduled task cannot be read until you update again. A Claude Code or Codex sign-in comes before your Namzu one again, so the account can change.

- ca41a3d: **What breaks:** a scheduled run that waits for an approval nobody gives now declines that step after 2 hours without activity in the run, not 7 days, and goes on to finish without it. This also applies to tasks you already have and to runs already waiting when you upgrade. For a task with a later time due (not a watch, a one-time or a manual task), that time also ends the wait: the older ask is declined and the new run starts. Nothing is ever approved by waiting. A run stopped for a sign-in or another handoff that nobody answers is stopped.

  **To keep a longer wait:** run `namzu schedule edit <task> --approval-ttl 7d`. A time set this way is waited in full, and a later due time does not end it. A stored wait of 7 days follows the new default, also if you typed it yourself, so set it again.

  A waiting run can now be answered from a host such as Namzu Desktop, through the new `namzu/schedule/ask` and `namzu/schedule/answer` methods. The scheduler carries the same run on under the task's own rules and model. A scheduler left running from an older version cannot take such an answer; restart it. `namzu schedule` in a terminal still resumes a waiting run as before. Outside its scheduled card or its terminal resume, a waiting scheduled run can no longer be retried or abandoned as an ordinary paused reply.

- ca41a3d: **Changed default:** a file or folder outside the working folder now goes with your message, contents and all, when you type the `@` yourself and the path says it is outside (`~/`, `/`, `../`). Before, it was left as plain text. To keep such files from being sent, set `permissions.outsideRoot: refuse`; then only folders you added count besides the working folder.

  Text you pasted or brought back, or that a loop, a command or a launch argument wrote, reads nothing outside the folder, and neither does a link inside the folder that leads out of it; a line says so.

  `@` and Tab also find new files, folders and paths. The list `@` offers is read again when it opens, so a file made a moment ago is there; it names folders too, and works outside a Git repository. After `@`, `~/`, `/`, `../` and `./` complete from the disk, and Tab goes into a folder. Tab also completes a path typed without `@`, and in a `!` line any word after the command.

  A folder you mention goes with the message as the list of what it holds; a very large folder is listed in part and says so. `@/` alone in a sentence names nothing.

  Tab never runs a `!` line: Enter does. Outside `!` lines, Tab on a word that already names a file or folder sends or queues as before. A file completed inside quotes closes them. On Windows, `C:\` and backslash paths complete, and in a `!` line the completed path is spelled for the shell that runs it (`/` for Git Bash). A `deny` rule for reading now applies to every `@` file, folder and path, not only to pictures and PDFs, and a refused or unreadable one is named in the transcript.

- ca41a3d: **What breaks:** in the terminal, a finished `!` command no longer starts a reply by itself: `tui.respondToShellCommands` is now `false`, and the model reads the command and its output with your next message. A `!` command also has no time limit any more, and `!` commands are no longer queued.

  **To keep replies to finished commands:** set `tui.respondToShellCommands` to `true` in your config, or turn on "Reply to shell commands" in `/config`. The time limit cannot be restored; `Esc` or `Ctrl+C` stops a command (while a reply is also running, the first press stops the reply and the next one the command).

  Your own `!` command now behaves as it would in your shell:

  - It is no longer killed after 60 seconds or 80 KB of output. Its output appears while it runs; the screen and the conversation keep the end of long output, and the whole of it is in a file whose path is shown.
  - It runs while a reply is being written. One runs at a time: a second one stays in the message box.
  - A pasted line that starts with `!` is sent as text and no longer switches the box to shell mode. Type the `!` to run a command.
  - The output stays with the conversation the command was run in and goes to the model ahead of your next message there. A message sent during a reply takes the output that had finished when you sent it. A `!` command run before the first message saves the conversation, so `/resume` lists it, without asking the model anything. If the conversation was continued without that output, by an older version for example, Namzu says so, keeps it in the conversation's folder and does not attach it to a later message.

- ca41a3d: **What breaks for a program that drives `namzu acp --desktop`:** `namzu/project/commit-preview` no longer asks a model for a commit message (`messageSource` is always `plain`). To get a written one, send `namzu/project/commit` with an empty message and `sessionId`.

  Commit changes now lists the changed files of the project folder, with the ones the conversation edited ticked and the rest unticked. Not offered: local settings files, files that look like they hold secrets, a file staged for removal but kept in the folder, and names that could not be committed back. Each of the two lists, and one commit, holds up to 200 files. It works when the project is a subfolder of a repository, and a renamed file is committed with both its names, so the old one no longer stays behind. The box opens at once: a message left blank is written when you press Commit, from the ticked files only, and is no longer shown before the commit is made. File names are passed to Git literally, so a name like `[id].tsx` cannot pull in another file.

  Commit changes refuses when the branch or its last commit changed while the box was open, when a file became part of a rename, when a ticked name overlaps a staged one (before anything is sent to the model), and when another file has taken a ticked rename's old name without being ticked. It offers no commit while files have conflicts, and takes new files out of the index again when a hook refuses. The box has a Check again button and shows the end of a long hook report.

  `namzu/project/commit-preview` also takes `others: true` to list the folder's other changes, and returns `head` and `keptUntracked`; `namzu/project/commit` accepts `head`.

- ca41a3d: **What breaks:** a hook or a tool server that a folder's own files add or change no longer runs until you approve it. This also holds for unattended runs (`exec`, scheduled runs): they skip it and say so.

  **What to do:** approve it once, when the terminal or Desktop asks, or with `namzu hooks approve [id...]` (`namzu hooks approve --yes` in a setup script). `namzu hooks off <id>` turns one off, and `namzu hooks` shows each id.

  This covers the `hooks` and `mcpServers` of `namzu.config.json`, `.namzu/settings.json` and the local settings files, and the hooks of the folder's skill and agent files.

  - **What you already have keeps running.** In a folder that is already trusted, entries in files unchanged since your first start of this version are taken as approved. A file changed after that is asked about, including entries in it that stayed the same if the folder had not been opened yet.
  - **Trusting a new folder** approves what the screen lists. Anything beyond what it shows is asked about one at a time. Desktop's trust dialog lists the tool servers a folder can start.
  - **In a trusted folder** the terminal asks before the session starts (`y` run it, `n` not now, `x` turn it off). A running conversation asks with a question card, which starts on "Not now", ignores approving keys for a moment, and lets a number key only move to its row. Desktop's Hooks settings have Approve, Turn off and Turn on.
  - **An approval covers the declaration as listed**, not the contents of a script it calls. A different command under the same server name is asked about, and a server that a profile and the default configuration declare differently is approved once for each. Project skills found during a conversation and changed skill or agent files are asked about too.

  Hooks in your own config, the managed file and plugins are unchanged, and so is the approval of `.mcp.json` servers. An older Namzu sharing the same home ignores the new approval records, so it still runs such entries without asking.

- ca41a3d: **What changes in Full access:** a computer action no longer shows an approval card. One that one of your own `ask` rules or a hook asks about is not run, and the model is told why; turn Full access off to review it, or change the rule. A program that drives `namzu acp` gets no permission request for such an action either.

  In the terminal app, the "use the screen" and "click and type in this browser" questions are now answered yes in Full access, for that once, and nothing of them is kept after you leave the mode; turn Full access off to be asked. The question before screenshots go to a model of another provider is still asked. Other tools keep their own rules.

- ca41a3d: **Changed default:** the computer is now kept from idle sleep while a scheduled run is working, on battery too. The display still turns off, closing a laptop lid still sleeps, and nothing wakes a sleeping computer.

  **To keep the old behaviour:** for runs on macOS and Linux, set `keepAwake: { scheduledRuns: false }` in your `config.yaml`; `keepAwake.onBattery: false` limits it to mains power instead. The Desktop app holds the computer by its own switches, which editing `config.yaml` does not change: turn off "Keep computer awake while Namzu works" (it covers conversations too) or "Keep awake on battery power" in its Settings. Those switches also write the two values above.

  A run uses `caffeinate` on macOS and `systemd-inhibit`, where it exists, on Linux. A run on native Windows or in WSL holds nothing itself; on Windows the running Desktop app holds the computer awake while the run works. "Keep computer awake", for as long as the app is open, is a separate switch and stays off unless you turn it on. A project file cannot set `keepAwake`.

- ca41a3d: **What breaks for a program that drives `namzu acp`:** changing an open conversation's model is now refused while any agent is at work in it, not only a project's thread. Wait for the agent to finish, or stop it, then change the model.

  A background agent is no longer cut short when an open conversation would be built again after a sign-in or a settings change: the conversation waits until the agent has finished. Before, only a project's threads were waited for.

  Finished background commands and their output stay listed in Namzu Desktop after such a rebuild or a model change.

- ca41a3d: **What breaks:** a sign-in you made in Namzu is now the one Namzu uses, so if you also have one in Claude Code or Codex, the account in use can change when you upgrade. Before, the Claude or ChatGPT/Codex sign-in borrowed from Claude Code (file or macOS Keychain) or from Codex came first.

  **To keep the borrowed account:** run `/logout claude` or `/logout codex` (or `namzu auth logout claude|codex`), which removes Namzu's own sign-in.

  The terminal and Desktop share this rule. Two exceptions keep the borrowed sign-in first: a Namzu sign-in that has ended and cannot be renewed (including one whose renewal the service has refused; that shows once, and the next start uses the other sign-in), and Namzu Desktop's sign-in read from a WSL terminal. A refused Namzu sign-in no longer moves to another Claude Code session by itself; sign in again, or log out. An older Namzu sharing the same home still takes the borrowed sign-in first.

  Also:

  - After signing in, the conversation keeps its provider and model. It moves to the service you signed in to only when there is nothing usable, and saves that choice. One line says what happened, and an `/auth` account of that service stops being used.
  - After `/logout`, a running session goes on with Claude Code's or Codex's sign-in where there is one.
  - `/login claude` and `/login codex` start that sign-in.
  - `l` also works where Namzu asks you to choose between sign-ins it found.
  - A refused sign-in, key or helper key each say so and name what to do. A sign-in that cannot start or finish because ChatGPT or Claude is offline, slow, busy or refusing says which.

- ca41a3d: **Changed default:** the interactive terminal now sends what is piped into it to the model. Before, a launch passed on only its own message, so a script or launcher that pipes something into `namzu` now sends those contents off this computer. To keep them back, do not pipe into the interactive terminal, or redirect its input from `/dev/null`.

  `git diff | namzu "review this"` opens the session and sends the message with the piped text after it, marked as pasted text; with no message, the piped text is the first message. Input over 10 MB or with a zero byte in it is refused with a line saying so (other bytes that are not valid UTF-8 arrive as replacement characters), as is a launch with no terminal to read keys from. When the launch opens the conversation list (`--resume`), the message waits for your choice; if you choose none it is left in the box, unsent. On Windows, input that sends nothing for five seconds is given up on, and a launch message is then left in the box, unsent; a pipe that carries nothing no longer stops `--worktree` or the conversation list.

  A launch message left in the box is still words: Enter sends it and runs no `!` or `/` command in it. What was pasted or piped stays pasted when you set the draft aside, clear it, or open a picker over it, so an `@` inside it still attaches nothing.

  `@`-mentioning a picture or a PDF now attaches it to the message instead of inlining its bytes as text. A provider or model that cannot read it says so in the transcript. PDFs can add up to 20 MB in one message, permission rules that deny reading a file apply, and a message naming such a file while a reply is running waits for the reply to end. Other binary files are named to the model and not inlined, with a line saying why. UTF-16 files with a byte order mark are now read as text.

  SDK: the warning that a model cannot read a PDF or picture, and the refusal of a picture on a text-only model, now look at the person's message even when the host added its own context after it.

- ca41a3d: **What breaks:** computer use now refuses input it allowed before.

  - It clicks but does not type in VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Use the file and shell tools for what was typed there before.
  - On Windows without the computer driver, the window in front is now read before typing: nothing is typed into a terminal or an editor there, and typing is refused when that window, or the program it belongs to, cannot be read (keys that only move a page still go to a browser that may only be looked at). With the PowerShell backend each click or keystroke takes about a second longer. A `ComputerUseHost` of your own that sets the new `capabilities.frontWindow` gets the same refusals, so its `listWindows` has to name the application in front.
  - A control named by reference is checked even when its window was never listed, and is not acted on when its application cannot be told. On a host that lists no windows, its `ui_snapshot` has to name the application.

  A drag is now checked at both of its ends. With a Denied apps list, a click or drag that follows another step in the same batch is judged again by the window then under it. On a Mac set to another language, an app whose name the system translates is also judged by its file name (with a newly built Mac helper).

  Live voice with Full access has its own, wider rule: it types in Script Editor, Automator and Shortcuts, and in the editor part of VS Code Insiders, Code OSS, Kiro, Trae and Antigravity as it does in VS Code, never in their terminal.

  New in `@namzu/sdk`: `WindowInfo.bundleName` and `ComputerUseCapabilities.frontWindow`.

- ca41a3d: **What breaks:** with computer use turned on and `computerUse.model` not set, screen tasks now run in `decision` mode when you have connected a decision model, or are chatting on a recognized paid ChatGPT plan and have not turned the decision service off or declined it. Before, the conversation model handled every screen task.

  **To keep the old way:** set `computerUse.model` to `same` (`namzu config set computerUse.model same`). A model you had already chosen is still used, with one exception: `decision` is now the name of the mode, so write a model with that id as `provider/decision`.

  In `decision` mode a decision model is given the task's goal and how to tell it is done, and picks which of two models runs the screen steps: a fast one for clearly routine tasks, a stronger one for the rest. Choose both under Computer use in Settings. Nothing is sent to the decision model when there is no separate fast model to use, or when the task's description is over 1,500 characters; the stronger model then runs the task. The one picked sees your screenshots, and Namzu asks before sending them to a different provider. An older Namzu sharing the same home reads a saved `decision` as a model name and, when the service refuses it, says so and uses the conversation model.

  Namzu Desktop now shows a floating indicator for both direct and delegated screen tasks. It shows the app and a short status, keeps Stop within reach and expands for approval. The status omits typed text and the full task description.

  Start a screen task from the message box. In Settings under Capabilities and Computer use, turn on “Show short replies on screen” to see a brief answer near the pointer. This is off by default because others can see the answer over your apps.

- ca41a3d: **Changed default:** signing in to Claude or ChatGPT at a local terminal now opens the browser and finishes by itself, instead of asking you to copy a code.

  **To sign in with a code as before:** press `tab` on the sign-in screen, or run `namzu auth login claude --no-browser` or `namzu auth login codex --no-browser`.

  - ChatGPT: before, you copied a one-time code into the web page. Now the browser opens ChatGPT's sign-in page and returns to Namzu, on port 1455 or 1457. The one-time code is one key away (tab on the sign-in screen, `c` then enter in `namzu auth login codex`) and is still what you get over SSH, without a terminal, with `--no-browser`, and when no browser can be started.
  - Claude: before, Claude showed a code that you pasted back. Now the browser returns to Namzu on a local port. The code page is one key away in the same way, and is still what you get over SSH, without a terminal, with `--no-browser`, and when no browser can be started.

  While Namzu waits for the browser you can also paste the whole address it ended on, or the code. Pasting the sign-in address itself or a stray word does not end the attempt. On Linux with no display, Namzu uses the code way, as over SSH.

  **Not yet confirmed against the real services.** Neither browser sign-in has been tried with a real account from Namzu. In particular, it is not proven that Claude's server accepts a `localhost` return address for this client. If its page refuses, press tab (or type `c`) to use the code page.

  Also:

  - The sign-in address and the one-time code are drawn on their own, outside the frame, as a link where the terminal supports it. Ctrl+X copies the address (or the one-time code).
  - Waiting for a one-time code now carries on through a dropped connection, HTTP 408, 429, 5xx and `slow_down` until the code expires, with longer pauses and a short note. One lost check used to end the sign-in. The final exchange of a code is still sent only once.
  - Escape cancels at every step, and the next attempt starts clean.
  - A ChatGPT sign-in may require device code sign-in to be switched on in your ChatGPT security settings for the one-time code to work; Namzu now says so.

- ca41a3d: **Changed default in the terminal:** the drivers' own read limits of 60 and 120 seconds are raised to 10 minutes, and every data event from the service counts as activity, so a reply is ended after five minutes of real silence. A dead connection can therefore take longer to be noticed, and there is no setting for the old limits.

  The terminal no longer cuts and resends a model that is still working while the service keeps sending events, and it says so plainly when a connection really goes silent: "No data arrived from <provider> in time."

  `@namzu/sdk` adds `ChatCompletionParams.onStreamActivity` and `TurnConfig.streamIdleCountsServiceEvents` (also on the agent config and the compaction options). With it on, every data event a driver reports restarts the stream idle limit, not only the chunks it yields. It is off by default, so `streamIdleTimeoutMs` keeps meaning silence between chunks. A stall now carries `providerCode: 'stream_stalled'`, and `provider_retry` carries `stalled: true`.

  The Anthropic, OpenAI, Google, DeepSeek, OpenRouter, HTTP, Ollama and Zen drivers report their data events; Bedrock and LM Studio do not, so for them silence is still measured between chunks. `@namzu/zen` adds `streamIdleTimeout`, which bounds the silence inside a chat stream in place of the whole-request `timeout`. `@namzu/ollama` now cancels the request on the server from the start, so a retry does not leave the previous generation running.

- ca41a3d: **What breaks:** stopping a reply now ends the `bash` or `powershell` command it was running. Before, an interrupt (`Esc`, `Ctrl+C`, `SIGINT` to a headless run) moved that command to a background job and it kept running.

  **To keep a long command alive:** start it with `run_in_background`, or move it to the background while it runs (`Ctrl+B` in the terminal, `foreground.background()` in the SDK). In the SDK, your own `execHostShell` calls can still pass `adoptOnInterrupt: true`; the two built-in tools no longer set it and have no option to turn it back on. A command that passes its time limit is still moved to the background.

  In the terminal, one `Esc` now stops the running reply or `!` command:

  - Waiting messages come back into the message box, ahead of anything typed there, and nothing is sent by itself. Before, the first `Esc` only took them back while the reply went on, and a message the reply had not read started the next one.
  - Waiting commands stay in the list, held. So does every waiting message when the box holds a `/` or `!` line.
  - A command the reply had moved to the background so that your message could reach the model is stopped too.

  Send now is not a stop, in the terminal (`ctrl+x ctrl+s`) or in Desktop: the reply ends so your message can go first, and a command it was running carries on as a background job. In Desktop this is new, Send now used to end that command; it needs an engine of this version or later. With an older engine, where sending would still end the command, the button says "Stop command and send now". In the SDK this is `new TurnCancelled('user', { keepCommands: true })` as the abort reason, and `keepCommands: true` in the parameters of ACP `session/cancel`.

- ca41a3d: **Changed default:** in an application that shows each thread as it starts, such as Namzu Desktop, starting a thread no longer asks for its own approval in the Ask and accept-edits modes. What a thread then does is asked as before. To keep the approval, add `start_thread: ask` under `permissions` in your settings. Strict and plan modes, an `ask` or `deny` rule on `start_thread`, and the terminal are unchanged.

  A project conversation can now suggest threads without starting them: the suggestion shows with a Start button on each, and one to start them all. Pressing sends your go as an ordinary message.

  `@namzu/sdk` adds a `thread_suggestions` member to `ToolFacts`, sent over ACP and admitted by `admitToolFacts`. The CLI adds the read-only `suggest_threads` tool for project conversations of such applications.

- ca41a3d: **What changes which shell runs your `!` lines:** on macOS and Linux a `!` line now runs in your own shell (`$SHELL`, when it is zsh or bash), with the aliases, functions and options your rc files define. A zsh user's `!` lines follow zsh's rules, where they used to follow bash's.

  **To keep the old way:** set `NAMZU_BASH_SHELL=/bin/bash`.

  The rc files are read once, on the first `!` line, and get five seconds; if that fails, lines run as before. The model's own commands are unchanged and never see your aliases.

  Also, `Ctrl+Z` now puts Namzu aside and returns your prompt; `fg` brings the screen back. It works while the workspaces screen is up too, `namzu workspaces` and `namzu agents` included. Windows has no job control, so nothing changes there.

- ca41a3d: **What breaks:** in the terminal, an approving key pressed just as a question appears is ignored, and `Ctrl+C` no longer stops background agents: press `Ctrl+X Ctrl+K` twice to stop them all, or `x` on a row. There is no setting for the old behaviour. Anything that answers a question the moment it appears has to wait first.

  - A question that has just appeared (a tool permission, a plan, the folder trust screen, saving a skill, creating a scheduled job, the faster model for screen steps) ignores approving keys for 350 ms, and every further key pressed inside that time starts it again. If you are still typing when it appears, pause before you answer. Saying no is still immediate. The faster-model card starts on "Not now".
  - `Ctrl+C` with something in the message box clears it, and `Up` brings it back. It does not count towards leaving.
  - `Ctrl+C` stops no background agent, also not while you read an agent's transcript. The "press again to exit" reminder says how many agents leaving will end.
  - `Ctrl+C` that stops a reply now keeps your waiting messages, held, where it used to drop them.
  - The row after `Ctrl+X Ctrl+K` claims only the agents whose stop was confirmed.
  - `Ctrl+C` keeps waiting messages in the order you sent them, and on the hook review screen leaves the app. A "No" that ends a reply also stops a command the reply had moved to the background.
  - `Esc` closes an open menu or history search before it stops a command, and `/fork` typed in full is not replaced by a longer custom command.

- ca41a3d: **What breaks:** in the terminal, only a `/` command or a `!` line is read as a command, and everything else is sent as written. No setting restores the two shortcuts that are gone:

  - A sentence no longer switches the model. Use `/model <name>` or the `/model` picker.
  - The `#` memory shortcut is gone. A line that starts with `#` is now **sent to the model**. Use `/memory add <text>` to save a note without sending it.

  Also:

  - A message that starts with a file path (`/Users/me/report.pdf summarise this`) or a comment (`//`, `/*`) is sent instead of refused as an unknown command.
  - `/undo`, `/checkpoint`, `/fork`, `/settings`, `/plugins` and `/orchestrate` still work, but the command menu and `/help` list only `/rewind`, `/branch`, `/config`, `/plugin` and `/hypermode`.
  - A pasted text stays in the message box up to 10 lines and 1000 characters (lower in very short windows). Longer pastes are still shown as a chip.

### Minor Changes

- ca41a3d: A delegated agent that stopped because the service could not be reached or kept failing is now called paused, with the cause, instead of failed or still running. The conversation that started it is told that the work is partial and that a message to the agent continues it, and the message does: what the agent had done is kept, also after closing and reopening. A saved agent can be named by the id of the task that started it.

  A paused agent is counted as paused, not failed, in agent summaries, stays paused after the conversation is reopened, reads "Paused subagent" on its row in the desktop app and is left out of its finished work (the list of live agents says why it paused in `pausedCause`). A paused teammate is reported to the lead as paused. An agent that worked in its own checkout is said to be impossible to continue, which was already true. Work given to a finished agent and then cut short is shown and named as unfinished.

  A paused agent also stays paused where its ending used to read as a failure: on its desktop row after reopening, in the desktop app's line about finished background work, in a named workflow's summary, and on a teammate's row in the terminal. A project thread that stops this way is still recorded as failed, and the conversation is now told that it takes no more messages instead of being asked to send one. The engine's delegation facts have a new optional field, `paused`.

- ca41a3d: A size at which older messages are summarised can be kept per provider and model, under the new
  top-level key `autoCompactByModel` of your own `config.yaml`, as tokens or `auto`. It holds for that
  model only, not for delegated agents, and yields to `NAMZU_AUTO_COMPACT_WINDOW`, a managed size and
  `/autocompact`. A size picked for a model also uses the structured strategy unless you chose one, so
  nothing is shortened before it. `/context`, the footer and `/autocompact` report the size in force,
  and `/autocompact` now leaves a size the environment or a managed file fixes as it is. With nothing
  picked, everything behaves as before.

  An older release run with `--strict-config` refuses a config that holds this key, as it does any
  setting it does not know. Upgrade such a run before a size is picked.

- ca41a3d: What a conversation shows now matches what happened.

  - `@namzu/sdk`: a live `tool_call` update carries `skipped: true` for a call a hook skipped, and a number question's facts carry its `unit`. A question longer than 2,000 characters is cut, ending in an ellipsis, in the facts a host draws after it was asked.
  - `@namzu/cli`: the desktop history sends the public text items of a reply that had several (`messages[].textParts`), and keeps the answered questions and decided plans that a shortening removed with their turns (`work.shortenings[].decisions`). An older application ignores both.
  - `@namzu/desktop`: a failed edit, read or web step is no longer counted as done and is flagged on its line; a screen reader hears new failures; a skipped plan review no longer reads as approved; a commentary-only reply is not shown twice; commentary stays after reopening; file cards hang under the answer, not under a progress note.

- ca41a3d: The desktop host offers `namzu/jobs/background`: it moves the commands a conversation is waiting on to the background and answers how many moved. An application that does not call it sees no change.
- ca41a3d: The line under the message box now names the project's branch, also when it has no pull request, and the pull request shows what GitHub says about it: checks running, passed or failed, and merge conflicts. Checks that ran on another commit than the one you have checked out are marked as not current, and an answer kept from before is marked as possibly out of date when GitHub cannot be reached. Fix writes a request into the box under whatever you have typed; nothing is sent, pushed or merged by itself. The terminal footer is unchanged.

  For a program that drives `namzu acp --desktop`: the `namzu/project/pr` reply also carries `branch` and `unread`, and `pr` may carry `checks` and `conflicting`.

  Every check GitHub lists counts, also two with the same workflow and job names, so where an earlier run of the same commit was cancelled no verdict is shown. A verdict is cleared as soon as you commit, a check that cannot be read for the network stops being polled after a few tries, and looking does not keep an idle project's engine awake.

- ca41a3d: The history a desktop application reads is no longer cut to the latest part for good. `namzu/conversations/history` takes an optional `before` position and answers with the page of up to 200 messages that ends there, and reports in `start` how many messages stand before the page. A page now begins at the start of a turn where it can, and no message is cut short only because the page ran out of room.

  The history now holds every message of the conversation, including the ones a shortening took out of what the model reads. Those are marked `shortened`: they can be read, but not forked or rewound from. A message longer than 32,000 characters is marked `clipped`, and the new `namzu/conversations/message` method returns it in full.

- ca41a3d: The Denied apps list is kept in more places. A screen recording (Windows) keeps no picture while a listed app is on the recorded display, and nothing done in that app. While the list cannot be read it keeps no picture and nothing you say, point at or type. It goes on by itself once the list can be read, and the review says why it paused. The list counts for the project the recording was started from and the project of the conversation in front. Without a trusted project, a recording keeps nothing when your own or the computer's settings name a Denied apps list.

  `@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use` exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.

- ca41a3d: In the desktop app, `/` now also lists your own commands and skills, and sending `/name arguments` runs one, by the same files, precedence, hooks and permission rules as in the terminal. Before, the line went to the model as plain text. Picking a row only writes the line; a long paste stays text; a command that cannot run is refused with the reason and your draft is kept. The conversation shows the line you sent, and the model reads the command's instructions after it. `/compact` summarises the conversation on request.

  For hosts that embed the engine: `session/prompt` takes an optional `command` (the typed line `prompt` starts with), announced as `promptCommands`; a `UserMessage` can carry `commandText`, which only the model request and the summary read. Both are additions: an older app sends no `command`, and an older engine that opens a conversation with `commandText` shows the typed line and does not send the instructions again. New methods: `namzu/commands/list` and `namzu/conversations/compact`.

  A command runs only from a `/name` you typed, picked from the list or started with "Try in a conversation", which refuses a name something else owns. A line you pasted, recalled, restored or queued and then rewrote under another name is sent as text, and the app says so. Retry and "Send again" run a command only when the message they repeat ran one. Quoted passages, excerpts and named files are never read as a command's arguments. A plugin's skill run by name is guarded by the hooks it carries, a turned-off plugin lists and runs nothing, and a failed command does not print its shell lines or their output.

  For hosts, also optional: the ACP `initialize` answer can carry `noHostFiles` (set when the sandbox workspace is `ephemeral`, so the app attaches copies), and `InlineShellError` has a `detail`.

- ca41a3d: The Scheduled screen now says what is true about a task.

  - A held task says its saved definition was changed outside Namzu, also after the scheduler has set it back to waiting.
  - A pause made from a conversation reads "Paused by Namzu", not "by you"; a task made with the form is no longer "created in a conversation"; history lines are sentences instead of codes.
  - Names keep letters such as the Turkish dotless i.
  - Run notices follow each task's "Tell me when" switches, one switched-off kind no longer hides the others, the sidebar mark shows a failed last run, and a run notice that cannot open its conversation says why.
  - Cancelling the confirmation that follows the form removes the task again. Delete and Run now messages no longer name places that do not exist.
  - When turning background runs on fails, Settings shows why and offers Repair.

  For hosts: `namzu/schedule/jobs` and `namzu/schedule/job` answer with each task's `notify` switches and, for one task, `made` (`form`, `conversation` or `terminal`); history reasons no longer carry terminal commands. Both fields are additions an older application ignores.

- ca41a3d: Namzu Desktop can sign in to Claude and ChatGPT through the same browser-return flow the terminal
  has. It is offered only to an app that names `namzu/browser-sign-in` when it starts the engine; an
  older app keeps the code page and the one-time code it knows. The engine falls back to a code when
  it cannot listen for the browser. Neither browser flow has been confirmed against the real services.
- ca41a3d: `/diff` now opens a scrollable screen with the whole change instead of printing a cut-off patch: every changed file, the contents of new files git does not track yet, and `n`/`p` to move between files. `/diff turn` (or Tab on that screen) shows what the latest reply changed, from the saved file history.

  Very large files show their first 4 MiB and say how much is left out, and binary files are named. A read that fails or times out is reported; it no longer shows as a clean working tree. `/review` uses the same file list, so it no longer says there is nothing to review when the list could not be read.

  A folder git cannot open is named instead of its new files going unmentioned; a change of line endings or of the final newline is labelled; `/diff turn` after a restart no longer shows an earlier reply's edits as the latest reply's; and a very large deletion opens and scrolls like any other. A very long changed line keeps both its old and new side and says how much is left out.

- ca41a3d: Cancelling the confirmation of a task you just made no longer deletes it when it was confirmed or changed somewhere else in the meantime, such as in a terminal. The task is kept and the app says so. `namzu/schedule/delete` accepts `unconfirmed: true`, which removes a task only while it is as it was created; an older engine refuses the request and keeps the task.
- ca41a3d: A plan waiting for your approval can be edited first. Press Ctrl+G (the key that opens a draft in your editor) in the plan box to open the plan file in VISUAL or EDITOR. The box then shows what you saved, and approving it hands the model, the transcript and the plan file that same text. If the file changes while the box is open, Namzu shows the new text and asks again instead of approving the old one. Without an editor set, you can edit the file in any program and approve. Approving for a new conversation no longer writes over a change you saved while it was being prepared, and a paused planning turn that is continued can show its plan for approval.
- ca41a3d: The desktop app lists every conversation, however many there are. Before, conversations beyond the first 20 saved folders dropped out of the sidebar after a restart, a new conversation could be missing once its tab was closed, and past 256 conversations and projects nothing of the app's state was saved. A conversation nobody has open is now listed from what was saved and starts its engine when you open it; the one folder that conversations of older versions shared still starts with the app. Past 200 conversations and projects the saved state is kept in two files.

  The command line's desktop host answers two new methods, `namzu/folders/search` and `namzu/folders/markdown`, so the app can search and export conversations in folders no engine was started in.

- ca41a3d: Tool servers can be fixed without leaving the conversation: `/mcp reconnect`, `/mcp enable` and `/mcp disable` take a server's name or `all`, and `/mcp login` signs in to one that asks for it, or to each in turn with `all`. `/mcp` and the plugin screen now list plugins' remote servers, the plugin screen can reconnect, sign in and turn a server on or off, and `namzu mcp enable` and `namzu mcp disable` do the same switch from a shell (`enable` is refused inside a running session). No reply starts while a server is being turned on or off, a reconnect after you edit a local server's command starts it once, a plugin you turned on for this conversation alone can be acted on, and signing in to a server named on the command line is not refused because a saved server of the same name is off.
- ca41a3d: When Namzu reaches for a file outside a project's folders, the approval card now offers the folder:
  **Allow once** allows that one request, and **Allow for this project…** shows the usual consent, gives the
  project the folder and allows the request. Work already running reaches the folder at once, so it
  stops asking. A drive, the home folder, a system folder or a hidden folder of your home folder is
  never offered, and no card appears in Full access, where outside folders are refused, or in a sandbox.

  SDK: a turn reads its `additionalDirectories` array as it is at each call, also when it started
  empty, so a caller can add or take out a folder while the turn runs.

- ca41a3d: **What breaks in the SDK types:** `ToolFacts` has three new kinds, `plan`, `thread` and `thread_suggestions`, and a `questions` outcome can also be `unanswered`. Code that switches over every kind or outcome needs the new cases.

  The person's answers and plan decisions are kept as fields, so an application can show them again after a restart.

  - New tool facts of kind `plan`: what was decided (`approved`, `kept-planning`, `handed-over`), the plan text the person saw (cut at 60,000 characters, marked `clipped`), the SHA-256 of the whole plan, the mode picked and any words typed (cut at 20,000). It is a record only; no permission mode is read back from it.
  - `ask_user_question` now reports its questions also when they were skipped, declined or withdrawn, with the outcome `unanswered`.
  - The history a desktop application is sent also carries up to 50 question and plan calls older than the latest 100 calls (in `work.decisions`) and up to 50 from before a shortening of the conversation, and names what was asked (`asked`) when a question was never answered. The session log itself keeps them all. Applications that predate these fields ignore them.

- ca41a3d: Leaving the terminal no longer ends running work without saying so. When a background command, monitor, agent or workflow is still running (a `!` command and agents started from conversations you have since left included), `/exit` and the second Ctrl+C or Ctrl+D list what would stop and offer "Exit and stop" or "Stay"; the archive question lists it too. The "press again to exit" line counts commands as well as agents. With nothing running you leave at once, as before. `/quit` now does what `/exit` does; a command or skill of your own named `quit` still runs instead.
- ca41a3d: The desktop engine (`namzu acp`) serves the desktop app's Computer Use bar and live voice. The terminal gains no new command.

  New methods: `namzu/computer/session` (a private, unsaved conversation for computer tasks), `namzu/computer/screen_voice`, `namzu/computer/live-select`, `namzu/computer/live-input`, `namzu/computer/live-escapes`, `namzu/computer/live-stop`, `namzu/computer/live-end` and `namzu/computer/answered`.

  - `screen_voice` opens a ChatGPT live session with the engine's ChatGPT sign-in, on a paid plan. A live conversation also sends the voice service your standing instructions (up to 4,000 characters) and, when `recall` is given, what was kept of earlier sessions of that account. With `question` it sends that one question about the screen instead, without either. It also takes optional `resume` and `draws: ["ink"]`. Where trying again cannot help it answers `refused: "signin"` or `"allowance"` (with `resetsAt` when known); a first request that finds no usable sign-in or paid plan gets an empty object.
  - `live-input` needs a session opened with Full access. It refuses terminals, remote desktops and denied apps as the input requires, and marks a request refused before sending with `data.notSent: true`; treat any other failure as possibly sent.

- ca41a3d: Live voice keeps working on what you asked for. When the live session is replaced or loses its
  connection, the next one is given the memory of the work that this computer kept (in memory only,
  until you quit, clear the voice history or sign in with another account) and goes on with the
  unfinished tasks by itself. A question or a remark in between no longer ends the request under way,
  typed words no longer report a planned step as interrupted, a command the service takes back no
  longer stops a running task it did not start, and a task you stopped with Escape, Stop or by saying
  so stays stopped. Long sessions keep their context within its limit, also with a very long typed
  message, of which the start and the end are then told.

  Words you type while a text is going out now end it, so that the rest of it, a Return included, is
  not sent. With "Remember recent voice sessions" off, a voice session you start yourself is given
  nothing of earlier ones. Nothing of a lost session is handed to another sign-in, and clearing the
  voice history also clears what a replacing session would be told.

  A desktop app and an engine of different versions keep working together: without the memory on
  either side, a session behaves as before.

- ca41a3d: Choose compatible local transcription models, voices and screen models in the model library. A task typed or spoken in the Computer Use bar can go straight to the screen model you chose when it is from the same provider as the conversation's model. Ollama clients can opt into tool calls with `enableTools`. Existing clients keep their previous behavior.
- ca41a3d: Older conversations stay reachable in the desktop sidebar. Recent conversations now counts only the rows it shows itself, starts with ten and has "Show more", and a project with more than 100 conversations offers "Show more" after its list, which lists the next hundred. A project's "Archive conversations" takes all of its conversations, not only the listed 100, and its count says so. For hosts of the CLI: `namzu/conversations/list` accepts `limit` and `moreRow`; without them it answers as before.
- ca41a3d: A plugin switch in Namzu Desktop now means one thing wherever it is pressed: the choice is saved. Before, the switch in the message box's + menu held for that conversation only and was forgotten when the engine restarted. It now also applies to new conversations, and a plugin you turn on there stays on until you turn it off. Turning a plugin off on the Plugins page no longer asks first. A plugin installed for a project is switched in this computer's file for the folder, never in the file the project shares. The terminal app is unchanged.

  For a program that drives `namzu acp --desktop`: `namzu/plugins/set_enabled` takes an optional `save: true`. With it the choice is saved as well as applied, and the request fails, changing nothing, when it cannot be saved; without it the switch holds for that conversation only, as before. Its reply carries the same rows as `namzu/plugins/list`; a row the open conversation has not loaded carries `loaded: false`. `namzu/plugins/enable` also writes this computer's file for the folder when another file there would otherwise still decide.

- ca41a3d: A reply that a network outage stopped now continues by itself when the connection comes back or the computer wakes. Before, after about three minutes offline it waited for you to press Try again. It goes on once, the same way Try again would, and only where that is safe: not after you stopped it, sent another message or continued without it, not while it waits for you to do something, not where the service had already run a tool in the cut reply, and not in a project with "Continue automatically" turned off. While you are waiting the card says so. `namzu/sessions/retry` accepts `afterOutage`.
- ca41a3d: A message added to a running reply now keeps track of the text you pasted into it, as an ordinary send does, so the model reads it as pasted material and not as your own instructions. `namzu/conversations/input` takes an optional `pasted` list of ranges, and its status answer says `pasted: true` where the host takes it.
- ca41a3d: A connector defined by one of your profiles is shown as that profile's, without Edit and Remove. Before, Remove on it deleted your own connector of the same name, which is a different definition. The tool server listing has a new `profile` field on such rows.
- ca41a3d: A project's further folders now reach its threads and other helper agents, which are also told about
  them. A folder added to a project arrives in open conversations with their next reply, and one taken
  away leaves at once, also for work already running. Approval cards no longer call a file in one of
  these folders outside the project, show the change to it, and the schedule tool counts them too.

  The terminal's helper agents now reach the folders added with `/add dir` or `--add-dir` as well.

  SDK: `QueryAgentConfig` takes `additionalDirectories`, passed to each run.

- ca41a3d: Fixes to project threads.

  - Threads now read the project's goal, as the project conversation does.
  - Changing the model is refused while a thread works or waits to continue; before, it could close the engine under a working thread.
  - Taking a folder away from a project pauses the working threads and ends the commands they left running. Each thread can be resumed.
  - A thread or background agent whose turn came back failed, or stopped short of an answer (a usage, token or step limit), is now reported as failed or waits for the provider's limit. It was reported as finished, and threads waiting for it started.
  - A thread's final answer reaches the project conversation even when it sent a progress message first.
  - A message or restart for a finished thread is refused while another thread is changing the same files in the same folder, in a Git folder too.
  - Pausing a resumed thread a second time now stops its work, and Stop on a paused thread stops it for good.
  - A thread's approval previews the file in the thread's own worktree.
  - The terminal and the app no longer overwrite each other's saved threads, and each works only on the threads of its own project. Saved threads are also kept in `thread-records.json` beside `threads.json`, so an older version running in the same folder cannot remove them.
  - Saved threads are found when the project conversation works in a folder that was given to the project.
  - The `namzu/project/threads/list` reply can carry `waitingOn` on a thread that waits for another one's files.
  - A paused, waiting or failed thread is no longer started again by a teammate's message or task. The message waits until the thread carries on.
  - Restarting a failed or stopped thread is refused while another thread is changing the same files.
  - `namzu/project/folders` answers once a removed folder is out of reach (threads paused, background commands ended), with `whole: true`.

- ca41a3d: The pull request number under the message box now opens a panel that lists the failing checks by name and the review comments that are not resolved, with their files and lines. Fix writes the ones you choose into the message box; the words other people wrote go in as a block of their own, marked to the model as material and still so after a restart, and nothing is sent, replied to or pushed. Such a message is sent from the app even where the terminal is chosen. A message that comes back to the box ahead of newer words keeps every quoted and pull request block marked. The panel closes when the branch changes, and comments already read are kept when reading further ones fails. "Open in browser" moved into the panel. It needs the GitHub command line tool, signed in, as the pull request chip already did.

  New engine method: `namzu/project/pr-review`.

- ca41a3d: Opening a conversation whose last reply did not finish, because the program was closed, killed or crashed, or because the reply was paused on a service failure, now says so in one line and offers to go on: Enter (or a bare `/resume`) continues, Esc only takes the offer away, and a message starts a new reply. Nothing runs by itself. While the message box holds something, for example a message that was still waiting when the program closed, the line says how to go on without sending it; a message that had come back to the box stays saved while it is set aside with Ctrl+S.

  A reply whose program is gone is continued from the whole saved conversation: tool calls made shortly before the end and anything you added while they ran are kept, a call that had recorded its result keeps it, and a call with no recorded result is marked as having an unknown outcome so that it is checked before being made again. The continued reply has only what was left of the first one's limits (model calls, tokens, time, cost); when one of them is used up nothing is continued, and a new message starts afresh. A reply paused on a service failure that you had added something to after its last saved step is continued the same way, so what you added is not lost.

  Only the reply you were offered is continued: if the conversation went on meanwhile (in another window, say), nothing is continued and the conversation is redrawn as it is now. A scheduled run's cut reply is left to its task. `/resume` with an id, search words or a pull request opens that, without continuing the current reply first.

- ca41a3d: `namzu acp` accepts a prompt that replaces the last message you sent and its
  reply, and announces it with `promptReplaces`. The replaced version stays in
  the conversation log and is left out of the history, the conversation title,
  exports and restore points. It is refused for a message that is not your last,
  one added while a reply was running, or one the conversation was shortened
  after. Files changed by the replaced reply stay as they are. An older Namzu
  still opens such a conversation, but may show less of its earlier tool activity,
  and its export still includes the replaced message and its reply.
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

- ca41a3d: `/resume` now searches everything you and Namzu said in this folder's conversations, older ones included, and shows the line that matched; before, it only searched the title and the first and last message of the 50 most recent. `ctrl+x` twice deletes a conversation for good, with its saved file history.

  Deleting is refused, with the reason, while the conversation or one of its agents or threads is being written, while a `!` command or one of its background commands runs (here or in another Namzu), while a scheduled task returns its results to it, or while another Namzu has it open. A conversation whose reply was cut off, or that has a paused turn or thread, can be deleted: its threads and agents lose their conversations with it. Messages taken back in Desktop are not found by the search.

- ca41a3d: A scheduled run that fails before it does anything is now tried again after 5, 15 and then 30 minutes, when the cause may pass: no sign-in for the provider, a network or provider error, or a tool server that is not there. A run that called any tool, one you started by hand and one with a changed folder or settings are not retried. A waiting retry is dropped when the task's next time comes first, or when the task is switched off or changed.

  The run and its retries count as one failure toward the automatic pause, and are told once. History marks the retries and says when the next one was set; the task shows when it will try again, and Run now does not wait for it.

- ca41a3d: A code review can be asked for from the app. `/review` in the message box, or "Review…" in the Changes view, offers the uncommitted changes, a branch or one commit, also on the new conversation screen; `/review` followed by your own words sends those words, with the lines and comments you added to the message. In the reply to such a review, a `file:line` link to a changed file, one removed or renamed since included, opens it in Changes on what was reviewed, at that line. In any reply, a name without an extension given with a line, such as `Dockerfile:12`, now links to the file when there is one.

  `/review` in the terminal and in the app now asks for each place to be written as `path:line` in backticks. The host gains `namzu/project/review`, which returns the message a review sends or the reason there is nothing to review.

- ca41a3d: Run now starts a task that is switched off or finished, as long as it is still confirmed and not past its end date. It runs once and the task stays off or finished. `namzu schedule run <job>` does the same, where it used to refuse.
- ca41a3d: Approving a scheduled run that waits can now also allow the same thing in later
  runs of that task. The terminal asks after the approval (the default keeps it to
  this run), and lists the rules it would save first.

  A saved rule holds for every later run of that task, and some are broad: one
  command line; one file (to read, write or change); listing or searching one
  folder; every page of one web host; **every web search, for anything**; and
  **one connector tool with any input**. A rule never gets past a deny or the
  safety floor, and is not offered for browser or screen use. `namzu schedule
disallow <job> [<number>]` and `/schedule disallow` list the rules and take one
  back, and `schedule show` lists them.

  A relative file path in a job's own permission rules is now read from the job's
  folder in every process, not only in the run.

- ca41a3d: The desktop engine can change a scheduled task from a form: new methods `namzu/schedule/edit/review`, `namzu/schedule/edit/save` and `namzu/schedule/edit/drop`. Only the fields sent change; the task's own rules, script, check, budget and end date stay. Task details also carry the schedule line and end date, a held change says when it no longer applies, and conversations made by scheduled runs are listed with `scheduled: true`.

  `namzu schedule edit` no longer relabels a task's permissions as custom when the edit leaves them as they were.

- ca41a3d: A scheduled task can have no time: `namzu schedule add <name> --when manual`
  (or asking for one in a conversation) saves a task that runs only when you run
  it. Its job file is written in a new format: an older namzu that shares the
  same home says it cannot read that one file and leaves it unchanged.
- ca41a3d: In a conversation you can now ask for a scheduled task to be run now, or how it
  has been going. A run is asked for on screen first and leaves the task's
  schedule as it is. What a run said is shown only for tasks of the
  conversation's own folder.

  "Run it now?" for a task the model wants to run starts on "No", and "Also allow it in later runs?" starts on "Only this run".

- ca41a3d: Look at, edit and follow scheduled tasks without leaving the conversation.

  - `/schedule show <job>` and `/schedule history <job>` print what `namzu schedule show` and `history` do, with the command that opens each run.
  - `/schedule edit <job> --when "every 2h"` (and the other `schedule edit` flags) shows the change on the same review screen a new task uses, and saves only what you accept. `--pending` holds a change until the run in progress ends; `/schedule pending show|apply|drop <job>` deals with it.
  - `/schedule confirm` now pins a watched tool server as it is now, so a watch held because its server changed can be put right there.
  - Tab completes job names after `/schedule` commands.

- ca41a3d: `/schedule` in the terminal app now opens a screen of your scheduled tasks. Before, it printed the list; `/schedule list` still does.

  - Move through the tasks of this home and of the background service: what needs you, what is running, next and last run.
  - Switch a task on or off, run it now, read its details and runs, open a run's conversation (one that waits for an answer is asked about there), edit it, remove it, and apply or drop a held change.
  - Every change is still shown on the review screen before it is saved, and a confirmation is still asked wherever it was before.

- ca41a3d: A scheduled task made in a conversation now posts its results into that conversation in the Desktop app, as the task's card says it will. Results already waiting show too. Each row says how the run ended, with its summary or reason and a button that opens the run. The rows are not part of the conversation's record and the model never reads them.

  `@namzu/cli` adds the desktop host method `namzu/schedule/results`.

- ca41a3d: Scheduled tasks: fixes for waiting runs, Run now, retries and permissions saved for later runs. Nothing stored is rewritten; new fields are ones an older Namzu ignores.

  - A waiting run takes one answer. A terminal answer is used only if the run still waits on exactly what was shown and nobody answered it first (Desktop, the scheduler or another terminal); otherwise nothing is saved or continued and you are told why.
  - A decline is recorded as yours, not as a rule's block. A wait that ends unanswered is said where it happens: notifications, the task card and the terminal, which also says when a waiting run will be declined.
  - Run now is written down before it is confirmed to you, is refused for a task that changed or whose folder settings changed, and no longer runs beside a waiting retry. A task edited before the run starts is not run, and its history says so. A task changed to run only by hand starts nothing that was already due.
  - When the scheduler does not answer a Run now in time, you are told that it is not known yet whether the run was queued, instead of that nothing is running.
  - A waiting Run now or retry is kept where an older Namzu neither starts nor drops it; it starts when this version schedules again.
  - A scheduler that lost its turn while the computer slept writes nothing more over the one that took over.
  - Retries: a run whose check command already ran is not tried again, a task edited since is not retried, notes you left are kept for the next try, and the last failed try is announced.
  - The terminal shows a task that is switched on but cannot run as blocked, with the way on. `schedule confirm` releases a watch whose server changed.
  - Desktop: each new request of a waiting run is notified, old history entries of a moved task open in the folder they ran in, the computer stays awake while the app's own scheduler runs a task, and a clock set back no longer silences notifications.
  - The desktop host's job list, history and service answers carry three new optional fields (`activeRun.since`, `folder`, `scheduling`).

- ca41a3d: A host can now see why a scheduled task is not doing its work, and have the person confirm it again.

  - `namzu/schedule/jobs` and `namzu/schedule/job` add `blocked` (`settings`, `watch` or `gate`, with a one-line `detail`) and `form` (a task made with the app's form that waits for its first confirmation). An older application ignores both.
  - The desktop confirm review also opens for a task whose folder's Namzu settings changed, and lists the changed files. Confirming accepts the settings as they are then.
  - Confirming in the desktop application no longer switches on a task that was switched off. It is confirmed and stays off; resume it to run it.
  - A task switched off before anybody confirmed it is reported as `pending-confirmation`, not `paused`, because confirming is its only way on.

- ca41a3d: The desktop app no longer offers "Allow for this conversation", which answered most later questions, deletions and commands included, with nothing on screen to say so or to undo it. A card now offers only what it names, such as commands starting with `git commit`, pages on one site, one connected tool, or all file edits (which switches the conversation to "Edit automatically"). What was allowed is listed in the conversation details with Remove, lasts until Namzu closes, and is never written to a settings file.

  The engine adds `namzu/session/conversation-allows` and, on each permission request, what would cover a call. A desktop app with an older engine offers no standing yes; an older desktop app with this engine works as before. The terminal is unchanged.

- ca41a3d: Searching conversations now finds what you typed yourself: your messages, the guidance you sent while a reply was running and your goals, not only replies and tool output. Nothing is re-indexed or rewritten; the words are read from the conversation logs, so an older Namzu running beside this one is unaffected. The first search after a start reads each conversation once and can take longer on a large history. Each search result now carries the conversation's name and date, so the desktop app lists it by name. What the agent's own search of past conversations returns is unchanged. The SDK now exports `readSteeringNote`, the inverse of `formatSteeringNote`.
- ca41a3d: Settings and searches in conversations served to the desktop app now do what they say.

  - A removed permission rule stops authorizing calls at once, instead of up to a second later.
  - "Files outside the project: Refuse" and newly denied applications apply to conversations already open. Browser-window and take-the-screen settings only tighten during a reply; loosening waits for the next one.
  - When a changed setting cannot apply because background work is running, the app is told.
  - A conversation in Full access marks its screen and browser questions so the app can answer them without a card.
  - Conversation search ignores case, accents and Turkish dotless i, searches whole long messages, leaves out withdrawn messages, and says whether a match is in a message (`findable`).

- ca41a3d: In the Desktop app, a changed setting now reaches an open conversation at your next message, not
  only new conversations: permission rules, sandbox, web and browser, memory, skills, hooks, tool
  servers, reply style and the rest of what a conversation is built from. A reply that is running
  keeps what it has, except that a permission you take away stops at its next step. While something
  in the conversation is still working in the background (a command, a monitor, a workflow or a
  thread), the change waits for it to end. The terminal app is unchanged.
- ca41a3d: Where a long conversation is shortened, one quiet line now stays in the transcript with the sizes before and after, and it is still there after reopening. Before, the note disappeared at the next step. The engine's `namzu/conversations/history` reply carries the places in a new optional field, `work.shortenings`; an older app ignores it, and an older engine sends none.
- ca41a3d: After you sign in again from Namzu Desktop, or from a program that drives `namzu acp`, an open conversation is rebuilt and answers under the new sign-in from your next message, side questions included. Before, it could keep using the account it was opened with, including one borrowed from Claude Code or Codex. A reply that is running keeps what it has. While work started under the earlier sign-in is still running, a new message is refused until that work ends or you stop it.

  The engine request `namzu/providers/refresh` accepts an optional `signedIn: true`. Nothing has to change for callers that do not send it.

- ca41a3d: Settings, Models now has Sign out for a Claude or ChatGPT sign-in that Namzu holds, and it says which other sign-in or key is used afterwards. A sign-in that belongs to another program says whose it is and is never removed. Open conversations stop using a removed sign-in at their next message.

  For a connected app: provider rows carry `ownSignIn`, and `namzu/providers/signin/signout` now also takes `anthropic` and `codex`.

- ca41a3d: The Changes view can stage, unstage and revert a single file or a single block of it. "Unstaged changes" and "Staged changes" are two new views beside "Uncommitted changes". A revert can be undone from the same view, and a new file that Git does not track yet goes to the system trash instead of being deleted. A write reaches only the file named, and is refused when that file changed since it was shown, when something else now stands in its place or on the way to it, while a file’s removal under or above its name is not staged yet, or while a reply is running in that folder.

  "Commit changes" can now commit what is staged, so a block you left unstaged stays in your file; it still commits whole files when you choose that, and says so when a ticked file is only partly staged. What another program stages while you confirm is not taken into the commit, nor shown to the model that writes a blank message, and a change a commit hook made never replaces something staged meanwhile; the commit says so when it left something as it was (`note`, new on the answer of `namzu/project/commit`). Committing a rename that only changes the case of a name (`Button.tsx` to `button.tsx`) no longer fails with "will not add file alias".

  The host gains `namzu/project/index-changes`, `namzu/project/index-diff` and `namzu/project/change`, and `namzu/project/commit` takes an optional `staged` value.

- ca41a3d: A `session/prompt` that is stopped before its turn starts now answers `notSent: true` beside `stopReason: 'cancelled'`, so a front end can keep the message instead of treating it as part of the conversation. The field is new and optional; a client that ignores it behaves as before.
- ca41a3d: A turn that a model provider stopped now says why in typed fields. The ACP `turn_ended` update has an optional `failure` (`AcpTurnFailure`: the classified code, the driver's kind, the provider, the HTTP status, whether a resend could work and how long the provider asked to wait), and saved history sent to the desktop app carries the same. `toAcpTurnFailure` is exported. Clients that do not read the field behave as before.
- ca41a3d: The branch under the message box is now a menu: switch to another local branch, or create one and switch to it. Uncommitted files are counted before a switch and are never stashed or discarded; git does the switch without force, its refusal is shown in its own words, it is refused while a reply is running in that folder, here or in a terminal, and when files changed after the menu listed them. A Namzu terminal counts from the start of its turn to its end, a wait for your approval included, and not while it sits at its prompt; the terminal's progress indicator now shows paused during that wait, where it was cleared before. Another engine's terminal that was given something to do counts until it has been quiet for a minute. Your checkout hooks run. A folder with no branch checked out now says "Detached HEAD" there instead of showing nothing.

  New engine methods: `namzu/project/branches` and `namzu/project/switch-branch`. `namzu/project/pr` may answer `detached`.

- ca41a3d: The desktop host's context report now follows the settings: the window is the size in force, turning
  automatic summarising off or setting a percent shows in the buffer and the threshold, and the usage
  notices and reopened conversations use the same window. Where a size may be picked the report carries
  `autoCompact.setting`, and the new method `namzu/session/set-auto-compact` keeps the pick for the
  conversation's provider and model. A host without the method offers nothing new.
- ca41a3d: `/usage` shows how much of a signed-in subscription's 5-hour and weekly limits is used and when they reset, `/status` shows the same for the conversation's subscription, and a status line command receives `rate_limits` once they are known. A conversation on a second account is shown that account's limits, with the usual sign-in listed apart. A read that fails says so beside the last numbers, in the terminal and on the app's Usage page; the terminal adds their time, and the app does once they are more than a few minutes old. `/usage` is yours alone: the model cannot run it, and a `/status` it runs carries no account readings. No message is sent to measure anything, and a provider that reports no limits is said to report none. A command or skill of your own named `usage` keeps the name.
- ca41a3d: A thread's request for approval now reaches you even when the project conversation is not replying. The card
  in the project conversation says which thread asks and can open it, stays up after the reply ends or is
  stopped, and Namzu notifies you. **Allow for this thread** on that card covers that thread only; a
  project conversation's own card now says that its standing yes covers the conversation and its threads. A later thread that takes the same name is asked again.

  SDK: `ACPServer` gains `askSessionPermission`, which asks the person of an open session outside any
  prompt, and the `teammate` of `session/request_permission` may carry `title`, `sessionId` and
  `detached` (type `AcpPermissionTeammate`). Older clients ignore them.

- ca41a3d: A thread can now ask you a question. When the desktop app shows threads, each one has the
  `ask_user_question` tool: the card names the thread and offers to open it, the thread reads
  as waiting for you, and it stays open when the conversation's reply ends. Writing to the thread
  instead closes the question. The terminal app and other agents are unchanged.

  For hosts of the engine: the `namzu/session/question` notification may carry `teammate`
  (who asks, with `detached: true`). Answer it as any question; it can arrive while no turn
  is running.

- ca41a3d: In a project conversation, every thread your request started now shows under it as a card with its name, where it stands and what it is doing; click it to open the thread.

  `@namzu/sdk` adds a `thread` member to `ToolFacts` (`name`, `title`), sent over ACP and admitted by `admitToolFacts`. The CLI's `start_thread` reports that fact, and `namzu/agents/list` rows of threads carry an added `threadName`.

- ca41a3d: A thread that worked in a Git worktree of its own can be found again. Its record in
  `threads.json` keeps the worktree and branch (up to 8), and the desktop app shows the
  branch on the thread's card and, in the thread's panel, the files that changed, whether
  they are committed and already merged, and the command that brings them in. Nothing is
  merged or removed for you. A thread that is resumed in a new worktree is now told where
  its earlier work is, instead of only that its changes are still in the files.

  For hosts of the engine: `namzu/agents/list` thread rows may carry `branch`, and
  `namzu/agents/read` may carry `copies`. Both are optional.

- ca41a3d: A client that offers the `namzu/project-threads` capability now gets project threads that run apart
  from the reply of the project conversation: the reply ends when the conversation is done, threads have their own
  turn, budget and time limit, and what they end with is kept until a reply carries it, through a
  restart too. `namzu/work/ended` says in a new `news` field which thread finished, failed or wrote.
  The new method `namzu/project/threads/open` lets waiting and resumed threads start before the conversation
  has replied. Other clients and the terminal behave as before.
- ca41a3d: In an application that runs a project's threads apart from the reply, you can now write to a finished, paused or interrupted thread and it carries on. What it needs a yes for is asked in the project conversation, and after a restart your message opens the thread again with its last report. A thread that cannot take a message says why: it was stopped or failed, it has not started, it waits for the provider's limit, the project is paused, another thread is changing the same files, or it worked in a worktree that is closed. `namzu/agents/list` rows of threads carry an added `takesMessages`. The terminal is unchanged.
- ca41a3d: `namzu acp` no longer refuses a conversation because a tool server did not answer, for a client that offers the `namzu/tool-servers` capability: the reply runs with what works, the client is told which servers are missing (`namzu/session/tool-servers`) and the model is told their tools are absent. Every other client, `namzu exec` and scheduled runs behave as before. A server that failed for an open conversation also shows as failed in the tool server list.
- ca41a3d: A tool server can now be turned off without being removed. The switch belongs to where the server is defined (your own settings, one of your profiles, your private servers for one folder, one project's settings, one project's `.mcp.json`, or one plugin installation), so turning `files` off in one project leaves every other `files` alone. A server in your own settings is one definition for every project, and so is its switch. A turned-off server is not started by the terminal, `exec`, the app or a scheduled watch, and nothing about its configuration changes. An open conversation picks the change up at its next message, once it has no background work.

  The switches are kept in a new file, `mcp-switches.json` in the Namzu home; your settings files are not rewritten. An older Namzu that shares the home does not read that file and still starts the server. If the file exists and cannot be read, none of the servers you can turn off starts until you fix or delete it; servers your organization manages, and ones given at launch, still start.

  `namzu mcp servers`, `list`, `get` and `/mcp` say which servers are turned off and where to turn them on; `test` and `login` still work on one by name, and `test` now also works on an approved server of a plugin. The engine adds `namzu/mcp/set-enabled` for the app.

  Saving a server from the app refuses an address whose query names a key or a token (`?api_key=`, `?token=`, `?access_token=`, `?client_secret=`), and the app never shows such a value again: give it as a header that reads an environment variable instead. `namzu mcp add` and a server already in your file are unchanged.

  `LoadedConfig`, what `loadConfigWithProvenance` returns, is now exported. It has a new optional field, `toolServers`: every configured tool server, the switched-off ones included.

- ca41a3d: A reply that did not go as asked is now described truthfully. A reply lost because the app or its engine stopped unexpectedly says it was interrupted, instead of "You continued without this reply". While the conversation cannot be saved (a full disk, a used-up quota, a read-only folder) a line says so, and says afterwards if anything was lost. When a model declines, a line names it and what is being tried, and only says another model answered once it has. A connection that breaks part way through a reply says the connection was lost, not that the service could not be reached.

  SDK: the ACP turn failure (`AcpTurnFailure`) has a new optional field `cutOff`, set when part of the reply had arrived before the connection was lost.

- ca41a3d: Opening Home or Scheduled no longer starts engines for conversations you have not opened, searching message text starts at most a few at a time, an export waits until every saved conversation is listed, and unopened conversations show the date they last changed. The engine adds `namzu/folders/dates` and searches several folders at once.
- ca41a3d: The activity notification Namzu sends the desktop app has two new values: `tool-input` (a tool call has begun to be written) and `attempt-dropped` (a fallback threw the attempt away). An older desktop app ignores them. A delegated agent's own steps are no longer reported as the conversation's.

  Thoughts are reported as they happen: a thought Claude Code redacts now shows as a thought, without its data being read; Codex thought summaries are no longer repeated (each new piece was sent together with everything before it); and a Microsoft 365 reply that holds its answer back while tools are on ends the thought when the answer starts.

### Patch Changes

- ca41a3d: While a model works in silence the terminal now says `Working`, with the time and the token count, and no longer turns red or says "no reply for …": many models send nothing for minutes while they think. The desktop app says `Working` where it said "Waiting for the model reply", and after thirty quiet seconds "Still waiting for a reply". A connection that really stops sending is still ended after five minutes, and the screen says so.
- ca41a3d: Changing the reply language or reply style, or adding or removing a folder, no longer rewrites the system prompt. The model is told in a note in the conversation, once, and again only when something changed, so the next reply starts from what the provider already has.

  - A folder that was taken away, and a language or style that was cleared, are said in words.
  - A folder removed while a reply is running is withdrawn at that reply's next step.
  - Why computer use could not start is a note too.
  - A run with `--system-prompt` is not told the language, style or folders.
  - A resumed turn now starts with the same system prompt as the turn it resumes.

- ca41a3d: When you went on with a paused reply and it started or continued another agent, that agent was cancelled as soon as an earlier agent of the same reply finished. Each now runs to its own end and reports.
- ca41a3d: A reply that had been continued and was then cut off, by a crash or a kill, left the conversation refusing every new message in the desktop app. It is now closed like any other cut reply, its messages stay, and the next message goes through.
- ca41a3d: **In the terminal, a paused reply that you continued (Enter, `/resume` or an automatic try) never asked you anything.** In the default permission mode, edits and commands that need your approval ran without it, and a question from the model got no answer. A continued reply now asks like any other reply.

  A continued reply now has what a new reply has, and keeps what it was begun with, in the terminal, the desktop app, headless runs and scheduled runs:

  - Your effort, fast mode and hypermode apply, messages you type while it runs reach it, and background commands, monitors and workflows are offered. A long standalone `sleep` is refused.
  - It keeps its time, spend, token and response size limits, its auto-continue and Stop-hook limits, a Pal's reasoning limit and the text hooks added. Your `turn_start`, `user_prompt_submit` and `subagent_start` hooks are not run again when a paused reply is continued. Changed project instructions are read.
  - A message delivered during the reply, and a tool call waiting for approval, stay in the history.
  - In the terminal, the plan and a "Worked for" line for the whole reply are printed at its end.
  - Enter after a pause goes on from the saved step, also after file, task-list and background tools. A paused reply under a spend limit can be continued. Messages queued behind it run once it has continued, also if the first try failed.
  - `namzu drain` continues a reply under the permission mode and tool list it was running with, not in auto mode. When that mode has since been turned off (`permissions.disableAutoMode`, `disableBypassMode`, or bypass as root), only preapproved calls run; when the conversation's log cannot be read, or another turn starts as the pass begins, the pass stops with exit code 1. Replies recorded before this upgrade are still continued as before.
  - A scheduled run continued in a terminal keeps the job's rules, mode and tools, also through further pauses and for its agents, and follows a permission change made while it runs. A terminal leaves a reply the scheduler is still working on to the scheduler. Opening a conversation in plan mode no longer answers or declines a waiting run.
  - In the desktop app, Retry keeps the model Auto chose and a narrowed tool set, and is still offered after a restart. It updates usage, context and the title, and does not repeat a notice about finished background work.

  A reply whose tools leave out `web_search` no longer uses the model service's own web search. This applies to new replies too.

- ca41a3d: A scheduled run that was answered and continued in a terminal, and whose terminal then crashed or was killed, stayed waiting for good, and the desktop app refused every new message in its conversation. The scheduler now ends such a run as interrupted once nothing runs it; its messages stay.
- ca41a3d: The kernel now records where the conversation lost content, and `historyContentShed` sees all of it: besides summaries and cleared results, a shortened reply, a picture taken out, a rich tool result cut to a preview, and messages a context reducer dropped with nothing in their place. A message carries the new optional field `contentShed`; an older version ignores it.

  A `ReminderSource` may now have a `restate` function. When a compaction cuts the conversation after the reminders were read, the kernel calls it and the request being built carries what it returns, instead of waiting for the next one. The CLI uses it, so the permission mode, plan mode, the environment, memory and skills are in the first request after a cut.

- ca41a3d: A reply cut off by the connection is no longer sent again on its own when the service may already have started a web search in it. In the terminal, `exec --wait-for-provider`, scheduled runs and the desktop app the turn waits for you and says why. A reply that is written again is no longer left looking doubled, and a tool call cut before its arguments arrived is reported as cut off instead of running with none.

  For SDK users: `ProviderErrorInfo` adds `replayRisk` (`'hosted_tool'` or `'shown_text'`), so a host that resumes paused turns by itself should not resume `hosted_tool`. `collectChatCompletion` drops a failed attempt's text, reasoning and tool calls when it starts over, and adds up the usage. A fallback chain no longer moves on after a finish reason. The `provider_retry` update carries `resumed`. `@namzu/http` closes each Anthropic-dialect tool call as soon as it is complete, and `@namzu/openai` ends a Responses reply at its closing event.

- ca41a3d: A damaged task file in a team's list made that task disappear from Activity as if it had been removed. The list now reports that it could not be read, and what was shown stays. `FileTaskStore` gained `listStrict()`, which rejects a record it cannot read, one without a required task field and one whose id is not that of its file; `list()` reads as before.
- ca41a3d: A file a page offers in your own tab can now be saved: a save dialog asks where, the pane shows the progress and then Show in folder, and a download that breaks off is shown as failed. Before, the file was refused without a word. Tabs Namzu drives still save nothing, and Namzu is now told which file was not saved.
- ca41a3d: A conversation whose program was killed or crashed can be used again at once. Until now it was refused as in use for up to five minutes.

  `isLeaseLive` now reads a lease as free when its holder is a turn holder (`turnHolder`) written in this place (`currentPlace`) and no process has that id any more; claiming, the running or interrupted state of a turn and every listing follow. It takes an optional third argument that replaces the process probe. A holder from another machine or container, one written by an older version without a place, another kind of holder name and a process id that is in use again wait for the expiry, as before. On macOS and Windows the place now includes the machine's own identity (the hardware UUID, the machine GUID), so two computers with the same name sharing a folder are told apart; holders written before this, and by a machine whose identity cannot be read, wait for the expiry. A writer judged gone that writes after all is still refused by its fence. If you hand a lease named by `turnHolder()` to another process, keep the process that claimed it running while the lease is used.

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

- ca41a3d: `query()` takes `compactionConfigForModel`, asked for the compaction settings of the model a step
  runs on, so a `prepareStep` stage that moves a turn to another model can move its settings too. The
  terminal uses it: after `/model` during a reply, the size picked for the first model no longer holds
  for the second.
- ca41a3d: Renaming a new conversation in the first moment of its first reply no longer fails with "Couldn't rename the conversation". The name is kept and written when the reply ends.
- ca41a3d: A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded, puts that tab in front of you and then says so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

  The Browser pane opens on that tab, also when you had closed it, and in a narrow window it lies over the conversation. The window is not brought over another app. A tab you have taken over or are typing in stays on screen, and so does a pane you are typing in that the Browser pane would cover or replace. In a conversation you are not looking at nothing moves: the tab is the one selected there.

  A tab Namzu opens now stays behind the one in the pane until it is asked to show it, so pages the model only reads for itself do not come forward. The first tab it opens in a conversation still opens the pane, as before. With several windows, that tab goes to the window that has the conversation.

  The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers. With computer use on and the Browser pane, an open browser window of yours is the target only when it is the one you mean, and a reply without the browser tool is no longer told how to use it.

  In `@namzu/sdk`, the `browser` tool's `tabs` call takes an optional `show` with `op: 'select'`, which a `BrowserHost` receives to mean the person should see the tab, and its one-line summary now says that it shows pages and reads them (for a browser with no window: opens and reads them).

- ca41a3d: A pane no longer opens with panes left over from other work: opening a file, a page or a task while no
  pane is showing shows that one pane. With "Auto-open files Namzu writes" on, a page, picture or PDF
  opens when the reply ends, once, and a file handed over opens as it arrives. A Markdown file is no
  longer opened by itself, and neither is a generated picture. Nothing opens by itself in a narrow
  window, after you closed a pane during the reply, over text you have not saved, or while you are typing
  in the pane it would cover. The engine tells the model that Desktop may open such a file.
- ca41a3d: A size picked for a model now holds on the paths that went past it: a fallback takes the size of the
  provider and model that run, the trimming done after the prompt cache lapses waits for the size, and
  a reopened conversation on a custom endpoint keeps its own.
- ca41a3d: In the desktop host, a reply that ends after a size was picked no longer puts the old window back on
  the ring, and saving a pick answers without waiting for every conversation's saved cost to be read.
- ca41a3d: A scheduled run no longer stops before it starts when the system refuses to start the program that keeps the computer awake. The run goes on without holding the computer awake, as it already did when that program was missing.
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

- ca41a3d: In the terminal, a reply that paused again after you went on with it is kept until you act: an agent finishing no longer starts a new turn that drops it. An agent's answer that arrives while you are switching conversations is no longer given to the one you switch to.
- ca41a3d: In the terminal, a reply that cannot reach its provider now waits for the network instead of using up its ten tries: the working line reads "Waiting for the network", Esc stops it, and the reply goes on by itself within 30 seconds of the connection returning. `namzu exec` waits the same way inside its `--wait-for-provider` budget, which its agents and the waits before a resume share. Once the next try begins the line says it is trying again, since only an answer shows whether it arrived. A model server on your own computer or network (one named by `ANTHROPIC_BASE_URL` too), and a chain with fallback providers, keep the counted tries.

  The engine has a new optional setting, `retry.connectionWait` (`{ maxDelayMs, allowance? }`; `allowance` is a `{ remainingMs }` object that every wait is taken from, so turns handed the same one share it, type `ProviderConnectionWait`): a request that never left the computer is waited for rather than counted, and its `provider_retry` event carries `waiting: 'connection'`. Without the setting nothing changes.

- ca41a3d: A request that could not connect at all (the name did not resolve, or no connection opened) no longer counts against a token budget, and is retried like any lost connection. Before, with a budget set, one failed connection stopped the reply as if spend were unknown. A connection that drops after the request was sent is counted as before.

  `ProviderRequestError` has a new `neverSent` mark for such a request, and `ProviderRequestErrorInit` a matching optional field for a custom driver that knows nothing was sent. A Google sign-in that cannot be renewed while offline is now reported as a lost connection rather than as refused credentials.

  The Zen and generic HTTP drivers keep the mark when they rewrite an error. A Microsoft 365 reply that has already sent a message is not sent again from the start when a later message of it cannot connect.

- ca41a3d: A reply that is resumed (by Enter, `/resume`, the automatic try after a pause, or `namzu exec --wait-for-provider`) now retries as a new one does: up to ten tries instead of three, and on the screen a reply cut after some text starts over instead of pausing again. The desktop app's Try again and automatic retry, and resumed scheduled runs, follow the same rule.
- ca41a3d: Being unable to renew a Claude or ChatGPT sign-in because there is no answer (offline, a time limit, a busy service, or another Namzu window still renewing) is now treated as a lost connection: the reply starts, and each of its requests tries the renewal again, instead of failing at once. A sign-in the service really refuses still asks you to sign in again, and a refusal that is not about the grant no longer looks like a network problem.

  The same holds for a saved additional ChatGPT account, which no longer keeps a session from opening, for a model chosen for an agent, and for a renewal whose answer is cut off on the way back.

- ca41a3d: A project thread that carries on keeps its conversation. After Namzu restarts, writing to a finished or cut-off thread, or resuming it, continues the same conversation with what it had read, run and been told; before, a new conversation began that knew only the task and the last report.

  A thread saved before its conversation was recorded is matched to it when only one can be meant. While a Namzu that was killed still holds a conversation, which lasts a few minutes, nothing is sent and you are asked to try again. In the terminal, `/overview resume`, `restart`, `pause` and `stop` now work on saved threads right after a restart. A thread continued in a new conversation is listed once.

  When the conversation cannot be continued (the thread worked in its own copy of the folder, or its saved log does not read), a new conversation starts with the task, the last report and your words, and the thread says it started afresh. A finished thread with its own copy now takes a message and starts again in a new copy instead of refusing it. Stopped and failed threads take nothing, as before.

  A thread another run of Namzu is working on is left alone: resume, restart, pause, stop and messages say so and change nothing. Threads that waited for a provider limit keep waiting after a restart instead of starting when the first control opens them. In Desktop, Resume now shows why a thread cannot carry on yet.

  SDK: `RestoreChildOptions` has a new optional `interrupted` flag for a host that cut a child's turn itself or lost the process running it: a cancelled turn is then not read as a stop, and a turn that never ended is closed as abandoned with its messages kept. Without the flag restore behaves as before.

- ca41a3d: Delegated agents that were still working when Namzu closed or crashed no longer look as if they were still working. Opening the conversation again says how many did not finish, the assistant is told with your next message, or as you go on with an unfinished reply (in the desktop app only the assistant is told, not you), and asking to go on continues them with what they had done; nothing starts by itself and a command that was running is not run again. An agent with a role of its own, or in its own checkout, cannot be continued and is named as such. The engine's `restoreChild` takes a new `closeUnfinished` option for this. What is noticed in one conversation is never told to another one you switch to.

  An agent cut by a crash is recognised when the conversation is reopened at once, without waiting for its hold on the saved conversation to run out. Asked about saved agents, the assistant is given how the newest work of each went, not its first assignment's answer.

- ca41a3d: Sub-agents, teammates, threads and workflow agents now retry a failed model call the way the main reply does (ten tries, starting a cut reply over) instead of three tries within a few seconds, after which the agent ended as failed. In the terminal, an agent that cannot reach its provider waits for the network like the reply itself: its row stays running, marked "waiting for the network", and it goes on from where it was when the connection returns. Once the next try begins, the mark is dropped. `namzu exec --wait-for-provider` lets its agents wait out of the same budget as the reply. The desktop app gets the ten tries, not the wait.
- ca41a3d: A background agent that was still working after its reply ended could fail with "Cannot replace or remove an existing token budget account" when something small was counted to that reply afterwards, such as the suggested next message. It is now counted on the same record the agent writes.
- ca41a3d: The task list of a conversation could switch back to an older plan after you turned teammates off and on and then edited a team task. The list whose tasks were written most recently is now the one shown, and an empty list does not replace one that holds tasks.
- ca41a3d: **What breaks in the SDK types:** `BrowserObserveAction` has two new members, `read_console` and `read_network`. Code that switches over every member needs the two new cases.

  The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

  What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

  For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither.

- ca41a3d: Fixes for the terminal and one-shot runs:

  - A computer-use question that appears on its own (turn computer use on, use the screen, click in a browser window, send screenshots to another provider) now starts on the refusing option. A number only moves to a row, and keys pressed as the card appears grant nothing.
  - Signing in or out no longer sends the messages you stopped with Ctrl+C.
  - A queued command waits while a question is on screen, instead of starting behind it and leaving the terminal unable to answer either.
  - When a reply fails before anything is recorded, such as after a sign-in was removed, your `!` command output is kept and your message goes back in the box.
  - `/resume` now runs a conversation on the account it last used, as `--resume` does, so signing in records the change.
  - `namzu exec --continue` and `--resume` send the waiting `!` output with the first message.

- ca41a3d: The code index now works when packages are installed through a store that links them, such as pnpm with `enable-global-virtual-store`. Its parsing child was not allowed to read the parser's native binding there, so `code_analysis` answered that the parser could not be loaded and `namzu doctor` reported the code index unavailable. An npm install was not affected. Where the parser's package manifest cannot be read, the child stays under Node's permission model. Nothing to change on your side.
- ca41a3d: With computer use switched on, a message no longer waits for the computer helper, and no longer starts it. The tool is in the first request as before; the helper starts at the first action that needs it, and "Starting the computer helper" shows only while an action is waiting for it. What only a start can tell, such as a missing permission or why the helper could not start, is said in that action's result. A helper that cannot start is therefore found at the first action, not when the conversation opens; switching computer use off and on tries again, as before.

  The tool's description is now written from what the computer is expected to have and does not change when the helper comes up, so the start of a request stays the same for the whole conversation. An action this computer turns out not to have is refused when it is called.

  `@namzu/computer-use` adds `planComputerUseHost()`, which describes the host this machine is expected to have without starting anything.

  Stopping the action that is waiting for the helper, closing its approval request or closing the conversation now gives the start up, and a later action starts it again. The first action keeps the usual two-minute limit once the helper is up. Before the helper is up, a computer action counts as one that shares the screen, so the screen question is asked first. When a screen task cannot take its last picture, the result says why.

  `@namzu/computer-use` also adds `initialize({ signal })` on `SubprocessComputerUseHost` and an `onProgress` notice option (in `windows`, and on the macOS helper functions) for messages that only matter while a build or download runs; without it they still go to `onNotice`.

- ca41a3d: Switching computer use off now stops a task that is already running: its next look, click or key is refused, also after a wait inside a batch. `namzu exec`, `namzu drain` and scheduled runs read the switch and the Denied apps list again while they run, so turning computer use off or adding an application there applies to them too.

  Stopping a turn, closing an approval request or stopping a voice input ends the wait for a starting computer helper, also while it lists the windows. A start that nobody waits for any more is given up: the Windows downloads, the macOS signing and launch and the last checks of a Linux start end with it.

  A `cursor_position` call made before any screenshot exists returns one, so it is now counted as a call that shares the screen and the screen question is asked first.

  On Windows with the pinned driver turned off and no native helper to fetch, the tool no longer offers double-clicks that PowerShell cannot do. When a start finds that the computer takes fewer clicks than the tool described, the first result says so.

  `@namzu/computer-use` adds the `allowed` option of `SubprocessComputerUseHost`, `ComputerUseOffError`, and an optional `signal` on `resolveManagedNativeHelper`. A given-up Windows start launches neither the computer driver nor the PowerShell fallback.

- ca41a3d: **What breaks, on macOS:** `type_text` and `key` for the screen now go through the Namzu helper app instead of AppleScript. The helper needs its own Accessibility permission, and it has a new name and bundle id, so macOS has not given it that permission yet. Until it has, typing and keys do not work; macOS may ask for Screen Recording again too.

  **What to do:** allow "Namzu Computer Use" in System Settings, Privacy & Security, Accessibility. To type through AppleScript as before, create the host with `a11y: false` or set `NAMZU_COMPUTER_USE_A11Y=off`; that also turns off the helper's window list, window capture, control tree and scrolling. Where the helper cannot be built, AppleScript is used as before.

  Stopping now also reaches input that is already going out. A stopped reply stops the text, key, scroll, click or drag the helper is sending, and the result says how many characters went out instead of letting the rest arrive. Text and keys sent by the helper are reported as delivered but not confirmed. Where there is no helper, the AppleScript or `cliclick` program is ended when the call is stopped. `SpawnOptions` takes an optional `signal`.

- ca41a3d: Computer use texts now promise only what happens. The app access card says which steps it asks before and that this is no guarantee. Turning computer use on says the Computer Use bar has Full access and acts without asking there, and the bar says so before a task. On Linux nothing claims that your window is put back, and a run without a terminal screen says Ctrl+C stops it.
- ca41a3d: A conversation read back for the desktop app now includes what each connected server's tool was asked, bounded in size and with secrets hidden.
- ca41a3d: A connector's change now reaches what is already open. At its next message a terminal conversation closes a connector that was removed, changed or switched off, and connects one that was added or turned on; a model change no longer starts a switched-off one, and `--mcp-config` entries stay in force. An uninstalled plugin's connector is closed. A queued reconnect or a waiting watch update is not acted on once its connector is switched off, removed or changed. A plugin's connector whose name your settings or another plugin already use is listed and started under a numbered name.
- ca41a3d: For a program that drives `namzu acp`: a plugin switched for one conversation only is now decided before plugins start when that conversation is built again. One you switched off does not start again. One you switched on has its commands and skills, and if it no longer starts it stays off and says why while the conversation opens.
- ca41a3d: **What breaks:** with a non-empty Denied apps list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are. A `ComputerUseHost` of your own has to implement `listScreenAreas` or `listWindows` to keep taking such pictures.

  Applications on your Denied apps list are now kept out of pictures and shared screens, not only out of clicks and typing. Their windows are black in pictures of the display, no picture is taken of their windows, and the activity record keeps no screenshot while the list is not empty. In Desktop a shared screen is sent as black while one of them shows on it, and the Computer Use bar says why. Changes to the list apply without a restart. With an empty list nothing changes.

  On Linux under Wayland the whole picture is black while a listed application has a window that is not minimised. A newly built Mac helper also covers menus, floating panels and tooltips.

  New: `WindowCaptureOptions.record`, a fourth argument of `ComputerUseHost.freshWindowFrame`, the optional `ComputerUseHost.listScreenAreas`, `ScreenArea` (with `bundleName`), `UiSnapshot.bundleName`, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`.

- ca41a3d: When Namzu has a faster model to suggest for screen steps, a screen task no longer waits for your answer: it runs at once on the model already set, and the question comes after it. Nothing changes without your yes. In `decision` mode there is no question, because the model is picked for each task.
- ca41a3d: In the desktop host, a summary made by hand now updates the context figures at once, and a reopened
  conversation keeps the smaller size. Before, the ring and the panel showed the old count until the
  next reply.
- ca41a3d: A Claude or ChatGPT sign-in is no longer lost while Namzu renews it, and it is renewed during a long reply too. The sign-in is checked before every request, a Claude one is renewed five minutes before it ends, and one the service refuses early is renewed once and the request sent again. Two windows no longer renew at once, a lock that a crash left on the same system is removed, and a fallback provider with a sign-in of its own no longer receives the main provider's.

  Closing Namzu now waits for a renewal to be saved: usually a moment, about 40 seconds when the service does not answer. `namzu auth login`, `/login` and `/auth` stop before opening the browser when a sign-in cannot be stored. A renewed ChatGPT sign-in that names another account is refused.

- ca41a3d: **What breaks:** the computer tool (`createComputerUseTool`) no longer answers with a picture of the whole display when the window it works in cannot be captured or was closed. It says so instead, and the display is shown when the model asks for it with `display_reason`, which a host can put to the person. There is no option for the old fallback: a caller that wants the display passes `display_reason`.

  What the person allowed, refused or removed now holds for the whole reply.

  - `looksBeyondWindows` also reports an action that would end in a picture of the display.
  - An application denied while a batch runs is refused before its next input. A window another application opens during a batch is counted, not named.
  - `BrowserWindowAnswer` accepts `allow-once`: a yes for the call that asked only. Full access answers browser questions that way, so it leaves no approval behind. A host that switches over this type should handle the new value.
  - `query()` and agent configs accept `outsideRootRefused`, asked at every call, so "Files outside the project: Refuse" chosen mid-reply applies at once. A browser or screen setting tightened during a reply stays tightened until the next message.
  - Removing an application or an allowance while an approval card is open, or while an earlier request is still being handled, no longer brings it back or widens what the card says.

- ca41a3d: Fixes for conversations opened by an app. A plugin turned on during a conversation now lists its commands and skills, and a plugin skill's `${NAMZU_PLUGIN_ROOT}` is filled in. A resumed reply waits for a plugin's tool server before saying what is missing. A plugin switch that cannot be saved in both settings files leaves both as they were. An application taken off the denied list is allowed again from the next message, also in a computer session. A quoted secret in a refusal is redacted, and a GitHub rate limit no longer causes a second pull request question.
- ca41a3d: Reopened conversations read as they happened: no sentence is shown twice, stopped and delegated replies keep their progress notes, and searches and decisions stay in their places. Copy and Read aloud take the whole final answer. A plan with no saved decision is not called approved, a very long saved question is shortened (also by `admitToolFacts` in `@namzu/sdk`), and a file's chip no longer appears above the message that asked for it.
- ca41a3d: Scheduled tasks: what is refused or fails after you answer a waiting run in the terminal now counts in its history; a wait that has run out of time can no longer be answered; runs recorded by an earlier version open in the folder they ran in; and setting the clock back no longer silences run notifications.
- ca41a3d: In the terminal, a pasted block stays a paste when your message comes back to the box, so an `@name` quoted in it does not attach a file.
- ca41a3d: Project threads: an earlier conversation of a resumed thread no longer shows the current one's questions; approval previews use the right folder inside a linked Git checkout; a result the thread already sent to the project conversation is not reported twice; and a failure is no longer hidden because the thread's name reads like a usage limit.
- ca41a3d: Waiting work in project conversations and scheduled tasks:

  - A half-written answer or note stays on its card while you look at another request.
  - A scheduled run you already answered no longer asks for you, one that waits is counted on the app icon, and its conversation opens up again once it finishes. A rerun of a finished task that waits shows under Needs attention.
  - Quitting on Windows, and restarting to update, check for scheduled tasks that are still running before they go on.
  - Writing to a finished thread no longer hides the steps of the work it then does.
  - Project conversations left open no longer keep their idle engines awake.
  - Scheduled results keep their place among later thread reports, and a folded line no longer counts the threads shown as cards.

- ca41a3d: On macOS, the computer tool reaches message boxes nested more deeply and captures a window at its own display scale. Protected fields no longer expose their values or accept direct writes. With `requireFocusedWindow`, a batch stops after `type_text` or `set_value` when a click, invoke or Return follows: check the draft first and send it in a separate call.
- ca41a3d: Asked who it is, live voice and the typed question about the screen now answer with the app's own
  name instead of another product's.
- ca41a3d: Live voice that shares your screen sees all your screens: the one you are working on large, and each screen as a small numbered picture. It can bring another screen up, and it follows your pointer from one screen to another. You are asked before anything of another screen is sent, and can keep it to the screen the bar is on ("This screen only"). The Denied apps list holds on every screen.
- ca41a3d: The terminal app loads less before its first screen. The libraries for Microsoft 365 Copilot's
  socket, image generation, a saved MCP OAuth sign-in and computer use are loaded when they are first
  used, and Node's `http` module no longer loads its HTTP client just by being imported. The saved
  provider's driver is loaded in the background once the first screen is drawn. The terminal app now
  asks the network for the Zen model list only after that first screen; the saved copy is still read
  at launch.
- ca41a3d: Loading a tool in the middle of a conversation no longer makes Claude re-read the system text and the history. On Anthropic's own endpoint, with Claude 4.5 and newer, the command line now declares the tools that load on request up front, held back from the model, and a load refers to the tool instead of adding it to the list. Other endpoints, gateways and other providers get the same requests as before. If the service refuses the form, the request is sent once more the old way.

  For SDK users: `ChatCompletionParams.deferredTools`, `ToolResult.revealNote`, `ToolMessage.revealNote` and `ToolMessage.toolReferences` are new and optional, and a driver that ignores them behaves as before. `AnthropicProvider` takes `deferredToolLoading`, off by default. `search_tools` results and labels read as before.

- ca41a3d: Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

  For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

  On Windows the default driver shows the primary display only, so the others are shown and clicked by the native helper, or by PowerShell without one. The x64 Desktop installer carries the helper. The npm packages do not, so there it is PowerShell unless you point Namzu at a helper yourself; the list of displays is read once, behind the start of screen control. A helper is downloaded only where a release pins one. With the pinned driver the list is refreshed in the background, so a display plugged in during a session may be named one screenshot later. On macOS, making another display the primary one during a session no longer leaves clicks on the old display's scale. The Mac helper now tells its connections about every change of the displays; it has to be rebuilt to give displays their own names and to announce changes; an older one lists them as "Display 1", "Display 2" and keeps the list it first gave until a picture no longer fits it.

- ca41a3d: A `namzu exec` or `-p` run on a Mac now says Ctrl+C stops it, not Esc. The "Use my keyboard and mouse" setting no longer promises a question on a Mac. The suggestion to use a faster model for the screen appears only after a turn that used the screen.
- ca41a3d: `createEvidenceRecallStep` has a new option, `onlyAfterLoss`: it searches the conversation's history only once something has left the context. The default is unchanged. The CLI turns it on, so a follow-up in an intact conversation no longer waits for a second model call that planned a search for what the model was already holding.
- ca41a3d: The terminal no longer shows a reply as running, or carries its lines over, once it is over. A reply continued with Enter starts without the count of the one before it, and Esc stops it without a second row for the call it cut off. Esc now also works while the files and server resources a message names are still being read: nothing is sent and the message is back in the box. `/new`, `/resume` and a rewind no longer bring along the previous conversation's task list or the closing line of its background agents.
- ca41a3d: An older Namzu Desktop keeps working as it did with a newer engine. After it signs in, a conversation that was already open is built again at its next message, so it does not stay on the account before. Its plugin switch in the message box's + menu changes that conversation only and saves nothing. A new app saves the switch, and says it holds for this conversation only when the engine cannot save it.

  For a program that drives `namzu acp --desktop`: an engine that can save a plugin switch answers its plugin lists with `saves: true`. After `namzu/providers/refresh`, an open conversation whose sign-in or keys changed is rebuilt at its next message, unless the request says `signedIn: false`.

- ca41a3d: When the first thing Namzu does with your screen names the window it works on, the desktop app now asks once, "Allow Namzu to see and use that app", and says the picture goes to your model provider, instead of asking for the screen and then again for the app. Listing windows or looking at the whole display still asks on its own, as before. The terminal is unchanged.
- ca41a3d: Scheduled tasks pause, resume and end the same way on every path.

  - `/schedule pause|resume` and the model's `schedule` tool now follow the same rules as `namzu schedule pause|resume`: only a paused task can be resumed, a finished task cannot be switched on again, and resuming drops resource updates that waited while the task was off.
  - A task whose end date has passed, or a one-time task whose time has passed, cannot be resumed. A task past its end date cannot be run with Run now either.
  - Confirming or saving such a task leaves it `expired` and says so. A task no scheduler has looked at yet counts from its last change, so what came due before you confirmed or resumed it is not run.
  - A one-time task no longer stays `active` with no next run: one already stuck like that becomes `expired` at the scheduler's next look, and one that ran for its time becomes `completed` even if it was switched off meanwhile.

- ca41a3d: A reply cut off by the network is explained once, also when a tool run by the AI service was in progress, and a retry that succeeds no longer credits the model that refused the earlier attempt. `ProviderErrorInfo` adds the optional `textShown`.
- ca41a3d: A conversation is called a conversation. The side chat is now the side conversation and a
  project's chat is the project conversation, in the terminal, in the messages about threads, and in
  what a project conversation and its threads are told. Commands keep their names (`/btw`,
  `namzu pal chat`); only words changed.
- ca41a3d: The CLI's system prompt no longer says things that are not true where it runs:

  - The memory note names only the memory tools that really wait behind `search_tools`, not the three that are already loaded.
  - The line about the `command` tool is sent only to a session that has that tool.
  - The `namzu mcp add` advice is sent only where a person types at a terminal session and there is a shell.
  - In the desktop application, the model is told to suggest giving the project access to a folder on its Environment page, not `/add dir` or `--add-dir`.
  - A run without the browser tools gets a `web_fetch` description and error texts that do not send it to a browser.
  - The reply language rule now yields to a stated language preference.

  New in the SDK: `createWebFetchTool({ browserTools: false })` builds `web_fetch` without any mention of browser tools. `WebFetchTool` is unchanged.

- ca41a3d: A long conversation opens in the terminal much sooner. Nothing about it changes: the same rows, in the same order, and the model is sent the same history.

  - Fullscreen lays out the end first. The rest follows a moment later, or at once when you scroll, search or click. The log is also read fewer times on the way in.
  - With `tui.fullscreen` off, the start no longer draws every row of the conversation before printing it, so the box takes input sooner. `/resume` shows the end first and prints the history above it.

  Measured on one Mac with a conversation of 400 turns (3.4 MB), with `namzu resume <id>`: in fullscreen the end was on screen after about 0.8 s instead of 1.1 s, and the start was done after 1.0 s instead of 1.4 s. With fullscreen off, the start was done and the history printed after about 2.8 s instead of 5.3 s.

- ca41a3d: Plan mode is now told to the model in one way on every path, as a note in the conversation:

  - `namzu exec --permission-mode plan` was never told it was in plan mode. It is now: it reads, gives the plan as its reply and stops.
  - In a client without a plan approval screen, and on a resumed turn, the plan instructions no longer sit in the system prompt, so switching the mode no longer rewrites it.
  - A resumed turn with a plan file gets the same plan-mode notes as the turn it resumes.
  - Leaving plan mode is said once.

  What may be written in plan mode is unchanged.

- ca41a3d: The desktop plugin list no longer says "No plugins are installed for this project." above plugins it is showing. A plugin installed from a marketplace or a file is added to the list after the folders are read, and the sentence is now written to match what is listed.
- ca41a3d: A folder removed from a project now stays removed. Conversations opened afterwards no longer get it
  back, a conversation already open drops it before its next reply starts, and removing it in Edit
  project stops the work set to run in it. A project that is paused or not connected is no longer
  overwritten by the New project form when its folder is chosen again. Desktop also asks the engine
  about a project's threads again, so it no longer sleeps or quits over working threads without a word.
- ca41a3d: The line at the top of a conversation saying that some model source is not available is gone. A
  conversation speaks only when its own model cannot be reached, in a note above the message box that
  names the case: a local program that cannot be reached, a sign-in that no longer works, a source that
  is not connected, or the removed free models. A sign-in is offered only where signing in helps. A
  program started or a sign-in made outside the app is picked up when you come back to it, or at the
  next send.

  A send, a retry, a review or a terminal run on a model that cannot answer is refused and keeps what
  you typed, and a scheduled run whose service is missing does not go on with another model unless you
  pick one. Words added to a reply in progress still go.

  The notes about a replaced default model, a scheduled run that cannot go on and unconnected tool
  servers moved from the top of the window to the same place. Opening a conversation shows a spinner
  instead of a line of text, and what still stands at the top follows the width of the conversation.

  The CLI no longer reports a replaced default for a scheduled run that goes on with its own model.

- ca41a3d: A last message you edited no longer comes back. The history a desktop application reads keeps the replaced message and its reply out, also after the conversation was shortened, and search no longer finds them.
- ca41a3d: **What breaks in the SDK types:** `CODING_AGENT_WORKING_DOCTRINE` has the same text, but its type is now `string` rather than the text itself.

  The instructions for how a reply reads are now given once, and for a run with nobody to ask they now say not to take a step that needs a person's yes. These are instructions to the model, not a block: permission rules are what enforce a limit.

  - Replies: one short line before the first tool call, a plain question answered in a few sentences, no headings or labels, a close of one or two sentences with what could not be checked. The same topics were before said up to three times and disagreed. The instructions take about 500 fewer tokens.
  - `namzu exec`, scheduled runs, drained turns and sub-agents are told to leave a purchase undone, to delete, send, submit or publish only where the task asks for exactly that, and to say what they left. Where `hand_back_task` is offered, the task can be handed back. A scheduled run is no longer told that this overrides every rule to ask.
  - A thread that can ask you a question is told to ask before a purchase.
  - The browser guidance no longer tells an unattended run to decide instead of asking.

  `closingSummary: false` now leaves out the whole closing sentence.

  New in the SDK: `CODING_AGENT_WORKING_SECTIONS` holds the parts of `CODING_AGENT_WORKING_DOCTRINE` one by one, and `CODING_AGENT_DEDICATED_TOOLS_RULE` the rule about file tools and the shell.

- ca41a3d: `/restore` names a checkpoint by what you typed also when your message had an `@` file. It was listed under the file's text.
- ca41a3d: Trying a reply again now goes by what the message box shows at that moment. If you switched from Full access to Ask first, the retry asks, and a mode changed while a reply is still being made ready applies to that reply. Messages queued during a retry start when it succeeds and stay waiting when it fails, and Send now works during it. Pressing Stop also holds back a follow-up that was still on its way. Retry and Send again keep what you pasted marked as pasted.

  Switching to Full access now answers a Computer Use question already on screen. After you replace or remove a saved API key, an open conversation uses the new one from its next message; one with background work still running changes once that work ends.

  An update no longer restarts over an unsent screen recording, copied document, large picture or half-edited waiting message. Editing a long last message after a restart brings its pictures back. A token limit written for a workflow, such as `+500k`, inside an attached file is no longer taken as yours.

- ca41a3d: Repairs to notices, Quick Entry and forms. A conversation behind a maximised pane notifies, turning a kind of notification down withdraws what was waiting, a scheduled run that asks is told once, and a reply's words are not shown on a locked screen. Quick Entry keeps a message that could not be sent, with its files, until you send or discard it, and never moves it to another project unasked; a message with files goes from Desktop even when new conversations open in a terminal. Add folder no longer throws away a half-filled new project form, Go to file no longer takes the keys from an answer you are typing, and a plugin switch shows the saved value.
- ca41a3d: `namzu schedule` help now lists `--watch`, `--watch-resource`, `--watch-min-interval` and `--watch-max-events`, which `add` and `edit` already accepted.
- ca41a3d: `/schedule add` and `/schedule edit` keep the spaces and line breaks you typed, so a quoted file name with two spaces in a row names that file.
- ca41a3d: The review you read before confirming a scheduled task now says that it runs only while the computer is awake.
- ca41a3d: A scheduled run you approve and finish in a terminal now hands its closing answer on, as one finished by the scheduler does. A hand-over to an open terminal that was interrupted halfway is completed while that same terminal is still running, without arriving twice.
- ca41a3d: Confirming or waiting no longer loses a scheduled run or a choice of yours.

  - Confirming a one-time task while its run is still queued or going keeps that run, and confirming a task that was switched off keeps who switched it off.
  - An approval time of exactly two hours that you set before upgrading is kept as your own choice.
  - Confirming from a desktop application pins a watched tool server as it is now, so a watch whose server changed can be put right there.
  - A check you removed or replaced is no longer reported as unable to start, and history lines shown to a host carry no terminal commands.

- ca41a3d: A scheduled run that starts more than 20 minutes after its time is now told it is late and when it was due, so "today" and "since last time" are read from the current time. A run started by hand is told that too.
- ca41a3d: The two screen models of `decision` mode, `computerUse.fastModel` and `computerUse.reasoningModel`, are saved in `config.yaml` as `fast` and `reasoning` under `computerUseModels`. An older Namzu that shares the folder ignores that, where it would not start on a `computerUse` key it does not know. An older version run with `--strict-config` refuses the unknown `computerUseModels` section; remove it for that. A file that has the two under `computerUse` is still read, and saving either one moves both; if you write them by hand, use `computerUseModels` to keep an older version starting.
- ca41a3d: The agent that operates the screen for a conversation now compacts its context as the conversation
  itself does, and not at all where compaction is off, so a long screen task no longer runs out of
  context and forgets what it was doing.
- ca41a3d: Conversation search now finds accented words in replies the way Find does, so `calisma` matches `çalışma`. It no longer returns a reply that was replaced by editing a message that held only attachments.

  SDK: evidence search takes two new optional fields. `foldText` ignores accents, the dotted and dotless i and the length of white space, and checks every part without index narrowing. `sources` limits the search to the named sources. Both are off by default.

- ca41a3d: The terminal app opens faster, and most other commands start sooner too: each part of the app is loaded only by what uses it, and there are fewer files to read before the first screen. What you see and how keys are taken are unchanged.

  The shipped JavaScript no longer carries indentation, so the line numbers in a crash log are not comparable with those of earlier versions. Function names are kept, and the source maps next to the files lead to the original lines.

- ca41a3d: A tool server switched off or removed while a task waits is no longer used when the task goes on. This covers automatic and manual retries in the app, a conversation kept open for work still running, and the wait for a provider in `namzu exec` and scheduled runs. A server named with `--mcp-config` stays.
- ca41a3d: A tool server turned off in another window is not used by a paused reply that resumes. Asking for one conversation's usage limits asks only its provider. Clearing the reply language or time zone takes effect in the app, and a conversation without a project is no longer told to open a project page.
- ca41a3d: Screen actions in the terminal are quicker to start.
- ca41a3d: The app's context panel shows the model's own window where a saved size is larger than it, keeps
  room around a long system prompt when it says where summarising starts, and a size is written only
  if it would be offered at that moment.
- ca41a3d: The desktop host's context report keeps the same room for a reply as the engine does on a model with
  a small output limit, and no longer counts part of a nearly full conversation as free space when the
  reserve in force is smaller than the usual one.
- ca41a3d: The terminal's footer and `/context` follow the trigger in force: the size picked for the model,
  `autoCompactPercent`, the provider's own limit, the switch, and a change by `/autocompact` before the
  next reply. The idle summary no longer runs below a size picked for the model. `analyzeContextUsage()`
  takes an optional `bufferTokens` for a host that knows where summarising starts.
- ca41a3d: The terminal now shows a reply that is moving without printing anything: the token figure keeps rising while a tool call's arguments are written, and reasoning that is over or belonged to an abandoned attempt is no longer left on screen.

  `@namzu/openai` adds `CodexConfig.reasoningSummary: 'auto'`, which asks for a reasoning summary on a request with no effort and no `thinking` setting when the model's listing allows it; the CLI turns it on. A summary of several parts is now one reasoning block, closed when the reasoning item ends (it was closed after each part), with the parts separated by a blank line.

  `@namzu/anthropic` adds `eagerToolInputStreaming`, sent only to the vendor's own endpoint; the CLI turns it on.

  `@namzu/ollama` and `@namzu/http` (OpenAI dialect) now report a model's streamed reasoning (`message.thinking`, `delta.reasoning_content` or `delta.reasoning`) as reasoning instead of dropping it. A host that sets a reasoning cap will see it apply to these routes too.

- ca41a3d: The plan card of a conversation whose teammates are on (a project's own conversation always is) no longer disappears when the reply ends: `namzu/tasks/list` now answers with the list the reply wrote, the team's, instead of the conversation's empty one.
- ca41a3d: A project's working threads now count as running work in Namzu Desktop. It no longer puts a project's engine to sleep, restarts it, switches engines or installs an update over a thread that is working or waiting to go on, and quitting asks first. Pausing a project pauses its threads so each can be resumed; removing a project or archiving its conversations stops them, and the question says so. A finished thread that a message wakes again shows as working.
- ca41a3d: Two windows open on one folder no longer let two threads work on the same files: one that starts while another claims them waits, or takes its own worktree in a Git folder, and writing to a finished thread sees what the other window started.
- ca41a3d: Threads are now told what the project remembers: the curated memory files and the index of stored
  memories, the same text the conversation that started them gets, at every request of the thread.
  This adds that text to each thread's token use. Ordinary helper agents are unchanged.
- ca41a3d: Two Namzu windows in one folder no longer step on each other's threads. A thread one run is working, or has queued or waiting for a usage limit, is shown as held by another Namzu and is not marked interrupted, started again or changed from the other one. After a restart, `/overview stop` or `/overview pause` acts before any queued thread starts. A thread resumed from a different conversation than the one that started it is no longer begun again without its memory: Namzu names that conversation and says to resume it there, or to start it over with `/overview restart`. Closing one window no longer undoes a stop another window recorded.
- ca41a3d: A tool's rules now arrive with the tool, so the first request of a session is smaller.

  `@namzu/sdk` adds two options and changes no default: `createBrowserTools(host, { notes: { browser, browserAct } })` adds a host's own working rules to the two tool descriptions, and `buildAskUserQuestionTool({ description })` replaces the built-in description.

  `@namzu/cli`: how to work the browser is said in the browser tools' descriptions, and the system prompt keeps only which way to read a page, who types passwords and what needs a yes. The rules of the question card, no passwords or secrets included, are in the question tool's description, and the advice on delegating is in the `Agent` tool's description. The rules of the history tools are sent only once something has left the conversation's context. The note about computer use is shorter.

- ca41a3d: The desktop app's log now says why a reply failed, not only that it did: a short code such as `network`, `rate_limit`, `auth` or `server_error`, the service's HTTP status, and how often the engine had retried. A reply that a provider failure paused is logged too. The log still holds no message text, and nothing on screen changes.

  `@namzu/sdk` adds an optional `stopDetail` (`code`, `status`, `retries`; type `AcpStopDetail`) to `AcpSessionPromptResult`, and to the `data` of a failed prompt's JSON-RPC error. A client that does not read it needs no change.

- ca41a3d: Two texts of one reply no longer run together. Where a search, a tool call or a thought lay between
  them, or they came from two messages, they are now separate paragraphs, while the reply arrives, after
  it is reopened and when it is copied. No line is added where the sentence runs on or inside code.
- ca41a3d: The usage limits panel beside the model leads each account with its service's mark, makes the share used stand out, and writes a warning in words as well as colour. Plan names read "Pro Max" and "Pro Lite" instead of "Promax" and "Prolite".
- ca41a3d: Usage limits no longer wait on sign-ins you did not ask about. `/status` answers from its own provider while another is slow, `/usage` right after it does not ask that subscription twice, and a question about one provider no longer opens the other providers' credentials.
- ca41a3d: The note that tells a desktop conversation which project folder to work in no longer says that you
  chose the folder: the app now also names it when you did not. The terminal app sends no such note.
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
- Updated dependencies [ca41a3d]
  - @namzu/openai@6.0.0
  - @namzu/sdk@90.0.0
  - @namzu/http@6.3.3
  - @namzu/browser@3.6.0
  - @namzu/zen@6.1.0
  - @namzu/google@2.0.3
  - @namzu/computer-use@5.0.0
  - @namzu/anthropic@7.5.0
  - @namzu/ollama@2.5.0
  - @namzu/deepseek@2.5.8
  - @namzu/openrouter@4.0.5
  - @namzu/sandbox@65.0.0

## 70.2.2

### Patch Changes

- bbb4fb3: On WSL with Claude Code signed in on both Windows and Linux, Namzu now uses the Claude session that is valid now instead of the first one found, and falls back to the other session when a request with the chosen one is refused. `namzu doctor` shows which session was chosen and why.

## 70.2.1

### Patch Changes

- d5457a1: The "Through your subscription" choice for the decision model now appears when your ChatGPT plan is connected through the Codex app's sign-in too, not only through a sign-in Namzu stored itself. Nothing to change on your side.

## 70.2.0

### Minor Changes

- 77bba67: Connect a decision model through your OpenAI API key. The connect flow lists "OpenAI (your API key)" under "Through an API"; it reuses the key from `OPENAI_API_KEY` or the one already saved for the openai provider and asks for one only when there is none. A ChatGPT plan sign-in is never used. In config: `decision: { provider: openai, model?, apiKeyEnv?, timeoutMs? }`. Existing decision blocks are unchanged.
- 77bba67: Quick decisions can now run through the ChatGPT plan you are signed in with, with no extra key and nothing to download. `@namzu/decision` adds a `subscription` provider that takes an injected `complete(request)` (the package still holds no credential) and asks a small model for a strict JSON answer; the questions of one moment about the same text travel as one call. An answer now says how far it can be trusted: the `calibrated` field of an answer is `'logprobs'`, `'self-reported'` or `false` (absent still means measured by a decision service), so a caller that tested `calibrated === false` keeps working, and one that treated any other value as measured should check for `'self-reported'`.

  In the CLI, `decision: { provider: subscription, route: codex }` connects the plan (optional `model`, and `maxCallsPerSession`, default 60). A saved connection wins, then a signed-in subscription (the one your chat model already runs on first), then an OpenRouter key, then this computer, then off. When the plan is the one your chat already uses it connects without asking, with `memory` only recording; otherwise it asks once. Only `notify`, `skill`, `goal` and auto routing act on a named confidence, and only when the model says it is sure; `memory` acts on measured probabilities only and `pick` never asks a subscription. The route is offered only when Namzu holds its own stored ChatGPT sign-in; a sign-in seen only in another app's files is not offered. It says what is sent ("Short excerpts of your chats are sent to your ChatGPT plan to answer quick questions about them.") before the first decision call, tests the plan before saving, and sends nothing for `memory` in shadow mode. Calls are counted per conversation, every request to the plan counts (model listing and retries included), and a 429 pauses decisions for that conversation for 10 minutes, shown in `/status`. Quick decisions wait up to 4 s on this route (5 s for the `decide` tool and the connection test), and a model the plan lists for decisions or classification is preferred over the smallest chat model. To keep the old behaviour do nothing: nothing connects unless you answer the offer or add the block.

## 70.1.0

### Minor Changes

- ee7cba0: You can now run the decision model on your own computer, through Ollama, LM Studio, llama.cpp or vLLM, and it answers every decision point (notify, memory, skill, pick, goal, auto routing and the decide tool). Set `decision: { provider: local, url: 127.0.0.1:11434, model: <name> }`; `wire` (`auto`, `decision` or `chat`), `timeoutMs` and `apiKeyEnv` are optional. With `auto`, models built to decide are asked on `/v1/systemone` and answer with real probabilities; a general model is asked on `/v1/chat/completions`. The address may be a bare `host:port`, and an `https://` address or one on this computer may carry a key (a key for a plain `http://` address elsewhere is refused). An answer whose probability is only a stand-in (`calibrated: false`) never changes what a point or auto routing does; the decision log records it as `uncalibrated`. The connection test works for it, and for an address on this computer the privacy note says nothing leaves it. Existing `azure` and `http` blocks keep working as before.
- a4a0d81: The first time computer use runs with no decision model connected, Namzu now offers once to check this computer and set up a small helper model on it that chooses where to click without a trip to the internet: Yes, Not now (asks again after a day) or Don't ask again. Yes looks at the graphics card, memory, free disk and the model servers on this computer, suggests a model, and downloads only after a second yes that shows the size. Computer use keeps working as before throughout. Turn the offer off with `computerUse.offerLocalDecision: false` (on by default; a project file can only turn it off) or `NAMZU_NO_DECISION=1`. The answer is kept in `computer-use-decision-offer.json`, apart from the offer after a model pick. The "On this computer" decision setup now reads memory and free disk too, and says so when a computer is too small for a model and the API is the better route. The Desktop engine gains `namzu/decision/offer` and `namzu/decision/offer_answer`, and its decision read now carries a one-line description of the computer.
- a4a0d81: Computer use can now run its screen steps on the provider's fast model while the conversation model keeps planning. Nothing changes until you choose it: `computerUse.model` stays `same` (the conversation's own model) by default, and the first time the screen is used in a conversation Namzu offers the fast model once, in one line (Claude Haiku 5.5 on Anthropic, GPT 5.4 Mini on OpenAI, Gemini 3 Flash on Google, DeepSeek Flash on DeepSeek, Haiku 4.5 on Bedrock, and for OpenRouter, Zen and other providers the cheapest priced model that takes images). Say yes, or set `computerUse.model` to `auto` (Settings, Computer use, "Model for computer use"), and the conversation model hands a screen task over in words with a new `computer_task` tool; an operator on the fast model does the looking and clicking, asks you before it acts in an app as before, and returns what it did plus one picture of the screen that goes through the same screen-sharing question as any screenshot. Set it to a model name, as `provider/model`, to choose your own; when that model belongs to another provider than the conversation, Namzu says before the first step that screenshots go there and keeps the steps on the conversation model if you decline. If your account cannot use the fast model (not found, not signed in, not allowed), the next listed model is tried and then the conversation model, and Namzu says so once. Turn the one-time offer off with `computerUse.suggestFastModel: false`. A project file cannot set either setting. Runs with nobody to ask (`exec`, scheduled jobs) and Pals are unchanged.
- a7a37dc: New setting `computerUse.smallScreenshots` (Settings, Computer use: "Smaller screenshots"), on by default. With it on, the terminal app and Desktop send the model computer-use screenshots as JPEG when the picture is large and the JPEG is smaller, so each computer-use step uploads less; set it to `false` to always send PNG, as before. Computer use also tells the model in plain words ("The screen did not change after this click.") when a click, double click, drag or scroll changed nothing on the screen.
- a7a37dc: The engine host now answers four questions for the Desktop app's Decision model settings: `namzu/decision/read` (where the decision model runs, its points and, on this computer, the servers and curated models found), `namzu/decision/set` (through an API, on this computer or off, and each point's switch), `namzu/decision/test` and `namzu/decision/get` (a download through Ollama, only after the app sends the person's confirmation). An app that does not list these methods keeps the settings row that points at the config file. Choosing Off in the app records the same "do not ask again" answer the terminal's Off does. A key sent here goes to the private credential store and is never returned.
- a7a37dc: Connecting a decision model now starts with "Where should the decision model run?": Through an API (OpenRouter, Azure AI Foundry or your own server, as before), On this computer, or Off. On this computer, Namzu looks for Ollama, LM Studio, llama.cpp and vLLM on 127.0.0.1, lists the models already installed (the recommended ones first), and picks by your machine: an NVIDIA card with 8 GB or more gets Kev 4B (fast, good for every point) and Perplexity Decider Flash (more accurate, a bit slower); 16 GB or more with llama.cpp adds Clef Flash; with no such card it says plainly that only the click choice gets faster here and offers the API. If Ollama has no recommended model it offers the download, shows the size and licence, and downloads only after you say yes. For LM Studio and llama.cpp it shows the one command to run. A model on this computer is loaded before the connection test, so the test measures a warm answer. `/status` now says where the decision model runs and which model. Off records that you do not want one, and "Not now" and "Don't ask again" work as before.
- 354a64f: The first computer-use offer has a new choice, "Set it up for me", when no model server is found on this computer, the computer is big enough for a local decision model and you have not turned the decision model off. It opens a new conversation titled "Set up the local decision model" whose first message is a prepared one with this computer's facts. The conversation always asks before running a command, whatever your default permission mode is, and adds no allow rule. Namzu then watches its own read of this computer, not the agent's reply, and when the recommended model appears on a local server it connects it, tests it and says one line, "Ready: Kev 4B on this computer, answers in about 50 ms." If you connected another decision model meanwhile, nothing is replaced: you are asked "Found Kev 4B on this computer. Use it?". If the model connects but its test does not answer, the line says it is connected and to try the test again in Settings. The watch stops when you leave the conversation, when the conversation ends without the model, and after 30 minutes. If the conversation ends without it, you get the reason and "Nothing was changed in Namzu"; the offer is asked again tomorrow and "don't ask again" is never written for you. The Desktop host gains `namzu/decision/setup` and `namzu/decision/setup_check` (with an optional `use` flag), and the decision model read gains `setupRecipe`. Nothing existing changes.

### Patch Changes

- a7a37dc: `namzu exec --browser` (and `exec --json --browser`) lists the browser tools in the first model request instead of behind `search_tools`, which saves one model round trip per run.
- a7a37dc: Computer-use frames shown in Desktop are sent as JPEG only to an app that says it can show one (`namzu/computer-frame-jpeg`); an older app keeps getting PNG frames. The SDK computer-use tool takes a new optional `observationFormat` for the picture its `onObservation` receives; it follows `screenshotFormat` when absent, so nothing changes for existing callers.
- 354a64f: The two computer-use setup prompts now take fair turns. The "Computer use steps run faster on <model>" suggestion keeps its own answer (Yes, Not now, Don't ask again; Not now asks again after a day, Esc counts as Not now) and is never asked once `computerUse.model` is set. When both prompts are due in one session, the decision-model offer comes first and the suggestion waits for a later session, so the decision offer is no longer shut out.
- 354a64f: "Set it up for me" now agrees across the terminal and the app: a decision model reached over HTTP at an address on this computer counts as running on this computer in both, the app takes its waiting limits from the engine instead of keeping its own copy, and cancelling the job while a check is running saves nothing and leaves your decision model as it was.
- Updated dependencies [a4a0d81]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
  - @namzu/sdk@89.1.0
  - @namzu/computer-use@4.14.0

## 70.0.0

### Major Changes

- f3325f4: The extension and brand-pack publisher is now "namzu": its key is `namzu-2026` and its ids start with `ai.namzu.` (`ai.namzu.brand.` for brand packs). The previous publisher key, name and id prefixes are no longer trusted, so an extension or brand pack signed with them is refused as coming from an untrusted publisher. To keep using one, ask its publisher to re-sign it with `namzu-2026` under an `ai.namzu.` id, then add it again. A signed brand pack now reads "verified by Namzu", and the terminal header and the agents screen read "Namzu vX" with no byline. No command, flag or setting changes.

### Minor Changes

- c30aa13: Adds the `namzu/usage/report` method to the desktop host: spend over the last 7, 30, 90 or 365 days by day and by model, conversation or project, read from the same record as `namzu cost`. A price that is not known is `null` and is never reported as zero. Nothing changes for existing callers; an older app does not call it.

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- 6d35043: `namzu exec --help` said `--max-iterations` defaults to 50. The default is unlimited, as it has always been; the help now says so.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/browser@3.5.1
  - @namzu/computer-use@4.13.2
  - @namzu/files@1.1.6
  - @namzu/anthropic@7.4.1
  - @namzu/deepseek@2.5.7
  - @namzu/google@2.0.2
  - @namzu/http@6.3.2
  - @namzu/ollama@2.4.2
  - @namzu/openai@5.0.4
  - @namzu/openrouter@4.0.4
  - @namzu/zen@6.0.1
  - @namzu/sandbox@64.0.0
  - @namzu/sdk@89.0.0
