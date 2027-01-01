# @namzu/desktop

## 0.8.128

### Patch Changes

- d71fab1: The app's engine is ready sooner: it reads about a quarter of the files it read before a conversation is open. What screen control and signing in to an MCP server need is read when it is first used, and the "/" list and the terminal are prepared after the conversation is back.
- d71fab1: When Namzu could not close cleanly and stayed open, the next quit asks about unsaved work and running replies again. Before, it quit without a question.
- d71fab1: Namzu opens a window when you start it again right after quitting. A start that came while the last Namzu was still finishing showed nothing and ended by itself about a minute later. It now waits for the last one to end and then opens, with the file you started it with. When a running Namzu does not answer at all, the question whether to end it is shown again.

  When you quit, every window closes from view at once and the remaining work is done out of sight.

- d71fab1: A folder you trust is trusted with the automatic settings it had when Namzu asked you. If they change after that, Namzu asks you about the folder again before it works there.
- Updated dependencies [d71fab1]
  - @namzu/sdk@94.2.1

## 0.8.127

### Patch Changes

- ccace34: Pressing a project's name while it still connects shows its new conversation with the message box at once. What you type goes into the conversation the project opens, without losing a letter, and a message sent with Enter goes by itself once the project is there.
- ccace34: On Windows, closing a terminal yourself after its program has ended now closes its console as well. A program that was left running on that console (started with `start /b`, say) ends then, as it does when you close a running terminal. Where the console host Windows ships leaves once its input closes (Windows Server 2025; not Server 2022), the `conhost.exe` that the ended terminal left behind goes with it. An ended terminal that is let go of without you closing it ends nothing: when the limit of 16 terminals forgets an old one, when a finished update closes its own tab, or when a project or worktree is removed.
- ccace34: On Windows, a terminal whose program ends by itself no longer leaves a thread behind in the engine. Before, each one kept a thread until the engine stopped.
- ccace34: Enter pressed in the moment a project's conversation takes over its message box sends the message. It could be lost without a word, with the text left in the box.
- ccace34: A project or conversation that finishes opening no longer takes the keyboard from where you have gone since: a menu or dialog you opened keeps it, and so does the row you right-clicked once its menu closes, or whatever you reached with the keys.
- ccace34: What you type right after choosing a conversation, a project or New conversation goes into its message box from the first key, also before that box is on screen. That holds for what you paste and for the keys that take a word or a line out again, and the box you are leaving stays as it is. Words typed for a conversation that is open in another pane go into its box there.
- ccace34: On Windows and Linux, starting Namzu no longer holds the window while it asks the computer's own Node for its version. The question is asked beside the start, and the first engine has the answer when it needs it.
- ccace34: Going to another place while a conversation or project is still opening is steadier. A tab and New conversation can be pressed meanwhile; a project that has just connected goes back to the message you had not sent there instead of an empty conversation, with its words; New returns to the conversation you chose last; and a first message that could not start leaves you on the project it was written in.

  A comment you are still writing stays with the conversation it is in, and a quote can be added to the message you are already writing for the next one. Quick Entry sends what you pressed Enter on: words or files you change while a file is still read wait for your next Enter, which the box now says, and an Enter held down sends nothing by itself. What you add after the message has gone stays in the box without the words already sent.

- ccace34: When a project opened right after a start turns out to have its own chat, the chat no longer takes the place of what you are doing: it stays away while you write in another pane, after you pressed New conversation, and while you dictate, have a menu open or chose another model or effort. If the chat cannot be made, the new conversation stays, without an error. Where the chat does open, no empty conversation is left behind as a tab.
- ccace34: Quitting Namzu on Windows no longer waits for a check of the Pal computer's Linux machine on a PC that never had a Pal or set a Pal computer up. Where there may be one, an idle machine is still stopped when you quit.

## 0.8.126

### Patch Changes

- 6c562df: Each automatic permission check in Auto mode now leaves one log line when it ends, with how long it took, how much of that went on reaching its model, what it decided and which model that was, so a long wait can be explained afterwards. Stopping the turn while a check is still reaching its model now ends the check at once. The app keeps those figures in its diagnostics log. Neither holds the command or the conversation.
- 6c562df: A long conversation on Claude Opus 5.6 or Sonnet 5.6 whose instructions or tools changed along the way now goes on instead of being refused. Only the earlier thinking that no longer fits is left behind, and new thinking and its summaries keep coming.
- 6c562df: The 90 second limit of an automatic permission check in Auto mode now includes getting hold of the model that checks. A check whose model never becomes available (a sign-in that does not answer, for one) ends as any check with no verdict does, and the turn goes on.
- 6c562df: On a Mac that is set to show none of Namzu's notifications, the Notifications page now says so and
  opens that setting in System Settings. The choices on the page stay usable. Once they are allowed,
  on a Mac or on Windows, the open page says they are on instead of dropping the row.
- 6c562df: A web search run by an OpenAI or Codex model now asks the service which pages it used, so the opened
  step lists them as links and its line counts them. If the service refuses to be asked, the request
  is sent again without that and the search works as before.
- 6c562df: On Windows, a command run from its box in a reply now shows what it prints under the box. The terminal opened for such a command is started with the console host that the terminal binding carries instead of the one Windows ships, which passed the marks around the output on ahead of text it had not drawn yet, so the box showed nothing or only part of it. Where the carried host does not start (a missing file, or a machine that refuses to run it), the terminal starts on the Windows one and the engine logs it. Every other terminal is unchanged.
- 6c562df: A command run from its box in a reply now shows what it prints under the box, with a Stop button while it runs and a way to its terminal. The button is also offered on Windows where the terminal is PowerShell, and on a plain text block that holds one command. The command is handed to the new terminal's shell instead of being typed at its prompt.
- Updated dependencies [6c562df]
- Updated dependencies [6c562df]
  - @namzu/sdk@94.2.0

## 0.8.125

### Patch Changes

- 9ac8604: When a project reconnects, its archived conversations are now listed as it reports them: one unarchived or renamed meanwhile no longer stays in the Archived view under its old state until you switch the view again.
- 9ac8604: The conversation on screen can be read and answered sooner after a start, with one project and with several: its project starts before the window is drawn, and the conversation is asked for while the project still connects.
- 9ac8604: At a start the conversation you had open is on screen in full as soon as it is read. Until now only the words of its last messages stood there, without the steps behind them, until the models and the message box were ready too. Sending, editing and the actions on a message still wait for that, and the place you scrolled to stays.
- 9ac8604: At a start the conversation you had open no longer waits for its engine to be ready before it is read: the engine reads it first of all and the app shows it while the rest still loads. You notice it when an engine takes long to start, as the first one after an update does. What you send meanwhile goes once the project is connected, as before, and an older engine starts as it did.
- 9ac8604: A process that ends while it is still asking your login shell for its `PATH` now takes that shell with it, including when it ends by SIGINT, SIGTERM or SIGHUP. Before, a shell whose startup or exit hooks hung could stay running for hours.
- 9ac8604: A message you send while `/model <name>` is still being looked up now waits for the answer and goes to that model, also when you have already removed the `/model` line from the box. Before, it went to the model you had before. The Send button shows that it is waiting, and Escape or Stop takes it back. It does not go by itself if no model has the name, or if you change the words, the files, the model or the permission mode meanwhile: the words stay in the box. A `!` command and a message added to a running reply are not held.
- 9ac8604: While a picture you sent is still being read, its place in the conversation is as large as the picture, so the messages around it no longer move when it appears.
- Updated dependencies [9ac8604]
  - @namzu/sdk@94.1.1

## 0.8.124

### Patch Changes

- 07d3314: A conversation that waits for you can be answered from the card that opens on its sidebar row, without opening it: Allow once or Deny for a step, or the question's own options. Move into the card with the pointer, or focus the row and press Tab. A plan, a schedule, a skill to save, and anything whose yes lasts longer than once are named there with a button that opens the conversation.
- 07d3314: New: the desktop release can build Namzu for Mac, for Apple silicon and Intel, beside the Windows installer. It needs macOS 13, and macOS 14 for screen control. It installs from a disk image, offers to move to Applications when opened from there, and updates itself from inside the app. Its screen control helper comes built, so Apple's developer tools are not needed. The agent's commands run the Node, npm and git you have in your terminal; the Node and npm inside the app only fill in what is missing. A Mac package is published only when it is signed and notarised, so there is none to download yet. Nothing changes on Windows.
- 07d3314: A message the pull request watch sends is one line in the conversation, naming the news (checks failed, merge conflict, review comments); press it to read the whole text. The model is given the same words as before. The engine keeps the mark with the saved message: `UserMessage.notice`, and `notice` on an ACP prompt. Messages saved earlier are drawn as before.
- 07d3314: The working line says "Running Stop hooks…" when the hooks that run at the end of a reply are still running after a second, until they end.

  For a host of the SDK: `AcpSessionUpdate` has a new kind, `stop_hook`, with `running` true when such a hook begins and false when it ends; nothing else of the hook is carried. An exhaustive `switch` over the kinds needs a case for it. The events of a `turn_end` hook (`plugin_hook_executing`, `plugin_hook_completed`) now reach the query's reader while the hook runs, not after it.

- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
- Updated dependencies [07d3314]
  - @namzu/sdk@94.1.0
  - @namzu/computer-use@5.5.0

## 0.8.123

### Patch Changes

- bd5ece6: A dictation that is cut off says what became of the words. A microphone that stops is named, with whether what was said is in the message box; a failure of voice input says whether the end of it may be missing or nothing was added.
  A speech model that fails while you are still talking is now said at once, not only when you stop.
- bd5ece6: A background task or workflow whose stop fails no longer stays on Stopping: its row offers Stop again. A tasks pane opened while a stop is on its way shows it as stopping.
- bd5ece6: Going elsewhere while a new conversation is being made no longer pulls you back to it, on its first message, a Pal opened for the first time or a change of engine. It waits as a tab.
- bd5ece6: A file that is no longer there says it may have been moved or deleted. Where a link in a reply led to such a page, picture, PDF or video, a button asks Namzu to find it.
- bd5ece6: Closing the app waits until its last save is done and its temporary file is put away, so none is left behind in the app's data folder.
- bd5ece6: At a start, the engine of a project that is not on screen is no longer put to sleep and started again at once to say what is archived.
- bd5ece6: The folded summary of a finished group of steps names two skills, not only one, and the named skills come first in the line. Where a skill call of the group did not finish, the skills are counted.
- bd5ece6: A project that does not answer no longer keeps a tab from closing after "New conversation to the right", and the worktree setup command opened while a project connects is read once it has.
- bd5ece6: The window comes sooner when Namzu starts. The app's own program used to be read from about 1,900 small files at every start; it is now a few.
- Updated dependencies [bd5ece6]
- Updated dependencies [bd5ece6]
  - @namzu/sdk@94.0.0
  - @namzu/computer-use@5.4.1

## 0.8.122

### Patch Changes

- c097b75: The effort levels Anthropic's Models API lists for a model are now read. `listModels` rows carry `reasoningEffortLevels`, and once the list has been read the listed levels stand over the built-in table, both in what `reasoningEffortLevelsFor` answers and in which `effort` the provider accepts.

  Breaking: `AnthropicProvider.reasoningEffortLevelsFor` now returns `readonly ReasoningEffort[] | undefined`, where it always returned a list. It answers `undefined` for a `claude-` model this version has no entry for, until the list has been read; it answered an empty list there. Code that reads the answer as a list must handle `undefined` (`provider.reasoningEffortLevelsFor(model) ?? []` keeps the old meaning). `/effort` then asks the list and offers what it names, instead of offering nothing.

- c097b75: When a project's automatic settings changed while its engine slept, Namzu asks you to trust the folder again as soon as the engine wakes, and once more for every later change. Before, messages were refused while the folder still looked trusted, and a second change of the same setting was not asked about.
- c097b75: With several projects, the conversation on screen is ready sooner after a start: the other projects start once it is read. They start at once when you click, press a key that types nothing or open Namzu from outside its window, and after eight seconds at the latest. Until then they are shown as connecting, with their conversations in the sidebar.
- c097b75: While a reply is running you can now change how long the model thinks and the speed: with `/effort high`, with `/effort` and its slider, with the keys you gave to effort, or with the speed button. The next message you send takes the new ones, also when it is added to the running reply. Before, `/effort high` typed during a reply was sent to the model as a message.

  `/model` followed by a name chooses that model, during a reply too; the line stays in the box until the model is chosen, and a name that is not in the lists is said. A command that cannot run yet, such as `/fork` during a reply, stays in the box and says why instead of being sent.

- c097b75: `/effort` with a level the model does not have now says so, with the levels it does have, as the line goes back to the message box. It used to come back without a word.
- c097b75: After you choose another model for a reply that stopped and press Retry, the messages waiting behind it no longer say they start after it with that same model, and one added to the reply brings its effort and speed.
- c097b75: Desktop: a conversation, terminal, project or number key pressed while a Pal or a scheduled run is still being opened now takes over at once. Before, the Pal or the run could still come to the front afterwards.
- c097b75: Desktop: a message you add to a running reply now takes the effort and speed chosen when you send it. A faster speed than the reply began at starts with the next one, and while another model is chosen the running reply keeps its own settings. For protocol clients: `namzu/conversations/input` takes optional `effort` and `speed` (`null` for the default) where the live input status answers `settings: true`.
- c097b75: A message you send while the app's browser runs several steps in one go now stops the steps that are left: the running step finishes, the message is read, and the work goes on from there. For package users: `ToolContext` and the query parameters have a new optional `operatorWaiting`, a look at whether a message is waiting that takes nothing from the queue. Where a host passes it, a `browser_act` `steps` call ends early, successfully, and the other browser acts of the same model response are not run.
- c097b75: Clicking a notification opens its conversation or scheduled task also when no Namzu window is open, while a window is still opening, and when its project is still connecting, unless you press something else meanwhile. An older run of a scheduled task opens from its notification too. Before, the click did nothing or led to the Home page.
- c097b75: Ollama models that state their thinking levels can now be given one. The server names them in its model information, and until now the provider refused every `effort` while `/effort` and the app's effort menu said the provider does not say which levels the model takes.

  `effort` is sent as `think`, `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` answer once the model's information was read, and `listModels` rows for the configured model carry the levels. `none` is offered where the model lets thinking be switched off. A level the model does not list is sent as the nearest one it does. A model whose server states no thinking levels still refuses `effort`.

- c097b75: The conversation on screen is ready sooner after a start, also with a single project: Namzu's own engine, which keeps settings, Pals and scheduled tasks, starts once that conversation is read. Opening Settings, Quick Entry or a notification starts it at once. A scheduled task that is due while Namzu starts can begin a few seconds later.

  When status marks are turned off in the settings, they no longer appear for a moment after a start.

- c097b75: A compatible endpoint whose model list names effort levels in a `reasoning` object (`supported_efforts`, `default_effort`, `mandatory`, `default_enabled`, the shape OpenRouter publishes) now has those levels on its `listModels` rows, so they can be chosen. The levels its list names are also what `reasoningEffortLevelsFor` answers once the list was read, so a level the model does not have is moved to the nearest one it does.
- c097b75: Reasoning levels that OpenRouter lists for a model are now offered. Until now `/effort`, `--effort` and the app's effort menu said the provider does not say which levels a model takes, although its model list names them.

  `listModels` rows carry `reasoningEffortLevels` and `reasoningEffortDefault`, and the provider answers `reasoningEffortLevelsFor` and `reasoningEffortDefaultFor` once the list has been read. A model that cannot switch reasoning off is not offered `none`; a model whose reasoning is off unless asked for has `none` as its default. A model the list describes as having no effort choice answers with an empty list.

  A level the model does not list is now sent as the nearest listed level below it (or the lowest one when none is below), where it used to be sent as given.

- c097b75: A project opens on its own chat when "Project overview and threads" was turned on while the app was closed. Before, choosing it soon after the start opened a new conversation instead. If you write or send something in the project before the app has read that setting, it stays in front in a conversation of its own.
- c097b75: After a start, a Pal's conversation has the Pal's own message box from the beginning. Before, it could show the model and permission mode of an ordinary conversation until the Pals were read.
- c097b75: A plan can be changed in the app before it is approved: press Edit under it, change the text, and approve. The changed text is saved to the plan file and the model is told to follow it. The engine marks its plan card as editable and accepts the changed text with the answer; an app working with an engine that does not offers no Edit button. A change that was not approved, after keeping on planning or writing a message instead, is there again when the same plan is shown again.
- c097b75: Trying again after a reply ended in an error no longer risks doing finished work twice. When that reply had already run a step, the model is now told, for that attempt only, that what was done stays done and that a call with no result has to be checked before it is run again. The note is not shown and is not part of the conversation. The desktop app also drops the line that warned Try again would send the message again: it goes on from the saved conversation, and the button's tooltip now says so.
- c097b75: At a start, the conversation on screen is opened once. When the window was busy with its first drawing, it could open the conversation, clear it and open it again a moment later. Giving a project another name no longer reads the conversation again either. After a lost or restarted connection it is still read again.
- c097b75: Stop all in the Background tasks pane now asks before it stops anything. It is offered when two or more commands run, and development servers are no longer among them: they keep their own stop in the preview menu. A command that is already stopping is not counted or asked again.
- c097b75: A project's chat shows the cards of the threads it started as soon as it opens after a start, instead of "Started 2 threads" until the settings have been read.
- c097b75: What you type after choosing a conversation right after a start now goes to that conversation, also while its project is still connecting. Before, a message written in those moments could be sent to the conversation that was still on screen. Where a Pal is chosen before the Pals are read, such a message stays unsent in the box it was written in.
- c097b75: What you do with a project that is still connecting is now done in that project, once it is connected:

  - Pinning, archiving or moving several conversations in the sidebar works for each of them, one by one or selected together, not only for the last one.
  - New conversation, also beside the open one, a Quick Entry message and a project chosen under the message box stay with that project, and attached files go with it.
  - Reopening a closed tab, pinning or removing the project and archiving its conversations work instead of failing.
  - The project's settings show what was saved, and can be edited, its name and icon included, once they have been read.
  - The archive says that it is empty, and lets you delete everything in it at once, only when every project has answered.
  - A data export goes on when a folder does not answer, and names the conversations it had to leave out.

- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
- Updated dependencies [c097b75]
  - @namzu/sdk@93.6.0

## 0.8.121

### Patch Changes

- d442057: Desktop: a passage quoted, a comment or lines added to the message right after a project's name is pressed now go to that project's chat with the words typed there. Before, they stayed in the conversation that was in front, and the message could be sent without them.
- d442057: Desktop: pressing a project's chat tab while the project is still opening takes what you typed there, not back to the conversation you left.
- d442057: Desktop: with "Project overview and threads" turned off, pressing the name of a project that is still connecting opens a conversation in it once it is ready. Before, the message box could stay off until something else was opened.
- d442057: Pressing Enter on a command (a "/" or "!" line) while a conversation is still being read no longer sends it to the model as ordinary words; it stays in the message box to run once the conversation is there.
- d442057: Desktop: a file dropped while your first message is still starting its conversation is no longer left out. It goes with the next message, also when you had already pressed Enter on that one.
- d442057: Desktop: a message typed right after a project's name is pressed no longer sends by itself without a file you dropped or chose meanwhile, or together with a file the project's chat already held.
- d442057: At a start with more projects open than are started at once, the project of the tab in front is started before the others.
- d442057: Desktop: pressing a conversation, a terminal, a project's name, a number key or the keys for a new conversation always takes over at once from what the pane was still opening, which is no longer opened in between, also when the pressed conversation's project is still connecting or a new conversation is still being made. Pressing the conversation in front goes back to it.
- d442057: Desktop: letters typed right after a project's name is pressed are no longer lost while the app is still opening its last conversation, nor in the instant the project's chat takes over the box; an Enter in that instant no longer sends the other conversation's draft.
- d442057: Desktop: words you add to a message while Namzu checks whether its missing model is back are no longer lost or sent without another Enter. The message stays in the box as you left it and says that it was not sent.
- d442057: Desktop: words that moved to another box are no longer also saved in the one they left.
- d442057: Desktop: pressing the name of a project whose chat cannot be opened, or is open in another pane or window, no longer leaves this pane without the conversation it was opening.
- d442057: Desktop: "New conversation" makes a conversation in the pane it is pressed in when the project's empty one is open in another pane or window. Before, the pane was left with a message box that takes no words, or with an error.
- d442057: With the conversation tabs hidden, the message box of a new conversation is usable as soon as it shows: the conversation it replaces now closes behind it.
- d442057: Desktop: a long text pasted right after a project's name is pressed, or pasted into a box whose words then move to another conversation, is still sent as pasted material. Before, the model was told that you had written it yourself.
- d442057: Desktop: a Quick Entry message whose files are still being added is no longer sent, or run as a shell command, once you have changed it in the message box or taken one of its files out. It stays there until you press Enter.
- d442057: Desktop: what you type or paste while a waiting message is on its way back into the message box is no longer lost: it stays after the message that came back. A message brought back this way is also no longer sent by an Enter you had pressed for a file alone.
- d442057: After a start the message box of the conversation that comes back can be written in at once, with its unsent words in it, while the conversation is still being read. Enter pressed meanwhile is sent once it has been read.
- d442057: After a start the conversation that comes back is read without waiting for the conversation lists of your projects, so with several projects and many conversations it is ready sooner. With only a few conversations on a slow computer it can be ready slightly later than before, because the message box is drawn first.
- d442057: Going back to another conversation no longer redraws the long one you are leaving as if it were loading again, which sometimes made the switch take half as long again.
- d442057: The app's window appears sooner from the second start on: the compiled form of the app's own program is kept in its profile folder and read back instead of being compiled again.
- d442057: Desktop: pressing a key that queues a message (Tab, Ctrl+Enter or Cmd+Enter) on a "!" command line while a reply is running no longer runs the command. A command runs when you press Enter or Send, since it never waits: the send button no longer says "Queue message" for one, and touch screens no longer offer "Send after this reply".
- d442057: Desktop: words typed ahead of a chat whose box holds a quoted passage or a named file are added to your own words, not inside the quote or the path.
- d442057: Desktop: a "!" line or a command such as "/compact" typed right after a project's name is pressed no longer runs, or reaches the model, by itself. It runs as a command when you press Enter in the chat. A message that only starts with a path, such as "/usr/bin is full", now sends.
- d442057: Desktop: words typed right after a project's name is pressed can no longer be run as a command because of a "!" typed in another pane or window.
- d442057: Desktop: quitting while words typed after a project's name is pressed are still on their way to its chat now warns about them.
- d442057: Desktop: a message waiting to send, also one kept while you were offline, no longer goes by itself once you go elsewhere or change its box, and is no longer dropped without a word. It stays in its box and is marked as not sent.

## 0.8.120

### Patch Changes

- bc2ef21: Background agents are no longer cancelled when the reply beside them pauses or fails (server errors, overload, a lost network with a fallback model, a refused key). They go on working; the resumed reply, or your next message, gets their results. Stop still stops them, also while a paused reply waits to try again. In the desktop app, an agent or workflow that needs your yes after its reply has ended still asks you, also when the question was already open. Picking another model or signing in again ends the agents that were kept this way, as before. An agent that Namzu ends now says it was stopped by Namzu, not by you.
- bc2ef21: Enter pressed while a conversation is still being read now waits until the read is done. Now and then it was answered with "Still getting ready. Press Enter again in a moment." and nothing was sent.
- bc2ef21: Pressing a conversation number shortcut while another conversation or a project's chat is still opening now shows the one you asked for last, also when it is the conversation you were leaving. It used to be ignored.
- bc2ef21: Letters typed right after you press a project's name now all go to that project's chat, in the order you typed them. They could be split between two message boxes, joined on two lines, or lost. Enter pressed before the chat is there sends the message once it is; if you have typed on since, nothing is sent and all the words stay in the box. Nothing is sent either if you have pressed the name of another project, and Escape takes that Enter back without stopping a running reply.
- bc2ef21: Words typed right after Restore conversation are no longer replaced by the restored message. The restored words now go first, then a blank line, then what the box holds, and Undo rewind takes out only the restored words if you have typed nothing since they arrived.
- bc2ef21: Closing a second window no longer records an error in the app's log.
- bc2ef21: In live voice, a task whose steps went out and that then ended by itself is no longer told to the voice model as failed, so it is not asked for again as a whole, also where its answer says in words that it did something. A task with a computer call that failed or was refused after its last step is not told as succeeded.
- bc2ef21: A file you save while a reply is running is no longer listed under Outputs as if Namzu had made it. In a project folder, or a folder you added to it, a file counts when the reply wrote it, handed it over, or ran something and named the file in a command or in its answer. What a command only prints does not name a file, so a listing or a status check no longer adds your files, and a script that writes a file without ever naming it is no longer listed by itself. A reply that ran nothing adds no files, and a file saved after a reply ended is not counted for it, also while a command it started is still running.
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
- Updated dependencies [bc2ef21]
  - @namzu/sdk@93.5.1
  - @namzu/computer-use@5.4.1

## 0.8.119

### Patch Changes

- 77189df: Opening a long conversation shows its words sooner and is ready to use much sooner: its history is read once for everything the screen asks, the saved cost among it.
- 77189df: Showing a new conversation in a Git project no longer reads every branch and walks the whole work tree for changed files. The Worktree switch needs only to know that there is a commit, which takes one `git` call. The list is read when the branch menu opens, as before.
- 77189df: Coming back to a long conversation is quicker: what it shows besides its words (the context figure, the goal, whether the last reply can be retried) is answered from what the engine already read, instead of reading the whole history again for each. If the history changed in the meantime, it is read again before anything is answered.
- 77189df: Right-clicking a project behaves properly now.

  - A second right-click, with a menu still open, gives the keyboard to the new menu. Enter no longer pressed the row behind it.
  - On a Mac, a right press held for more than half a second no longer loses the menu when the button is let go in place.
  - A press beside an open menu only closes it. It no longer also folded the sidebar, closed a panel or wrote a suggestion into the message box.
  - A right-click on a project's hover card reaches the row under the card, which is the one aimed at, instead of opening the menu of the project above it.
  - No second, identical menu from a right-click inside a menu, and no system "Copy" menu from a right-click beside a row.
  - "Reveal in Finder" or "Open in File Explorer" is left out for a folder that is not trusted now.
  - A card on the Projects page, and a project whose folder is gone, have the menu too.
  - After Pin, Move up, Move down, Reset order, Move to section, Reveal or Remove, the keyboard stays on a project row, and closing a menu no longer raises the hover card.
  - On a Mac, Shift+F10 opens the menu of a focused project or conversation.
  - "Move to section" > "New section" keeps the keyboard in the name field, so typing and Enter no longer go to the row behind the dialog.
  - A right-click made while another menu is open (the message box's "+", "More options" and the like) gives the keyboard to the menu it opens.
  - A right-click on the button of an open row menu no longer puts a second copy of the menu on top.
  - On a Mac, a pointer that slips during a quick right-click no longer picks a menu item.
  - Closing Project settings from the keyboard, or coming back to the window, no longer raises a project's hover card.
  - A project moved into a folded section, and a conversation pinned from its menu, no longer leave the keyboard nowhere or on another row.

- 77189df: On Windows the app no longer starts PowerShell while its first window is loading. Whether the connection is metered is asked once the first screen is up, still before anything the app downloads by itself is looked for.
- 77189df: On Windows the app no longer checks at every start what this PC needs for a Pal's computer. That check ran `reg`, `sc`, `wsl`, `wslc` and PowerShell, eight processes in all, and could take many seconds, also for someone with no Pal. It now runs when a Pal, the Pals page or an offer to start a Pal is on screen. A Start pressed while it is still running is carried out when the answer arrives, unless you press "Not now" or go somewhere else meanwhile. Until then the Pal panel does not ask you to get Docker.
- Updated dependencies [77189df]
  - @namzu/sdk@93.5.0

## 0.8.118

### Patch Changes

- 8183a44: Starting the app on a new conversation shows it sooner: its screen, with what you had typed, no longer waits for the list of all conversations to be read. You can type straight away; sending opens when the engine is ready, and the sidebar fills when the list arrives.
- 8183a44: Going back to a long conversation you had scrolled up in no longer shows a place further down for a moment before the one you left, when the replies below that place are long.
- 8183a44: The window now rests while a background task panel is open or something runs in the background. The list of tasks is read every two seconds, and an answer that says the same as the last one no longer redraws the window.
- 8183a44: On Linux with the accessibility service, Computer Use no longer types or presses into a password field on a screen picture either: before a key or a press, the focused control and the control under the pointer are read, and a password field is answered "not delivered". Where the service does not answer, nothing is sent. A program that does not speak to the service is not protected: where no window reports being in front, input is sent as before. In a window too large to read to its end, the window is asked what is at the point, and where it cannot say, or does not say where it is, nothing is pressed; text is typed there only when the control with the keyboard was read. Under Wayland, where a window does not say where it is, a press is also held back while the window in front shows a password field; its other controls can still be used by ref. Without the accessibility service nothing changes.
- 8183a44: On Windows, Computer Use now knows a password field by the system's own mark instead of by words in its name, and neither types nor presses into one. A press on it, or a key that would write into it, is answered "not delivered"; a text with a Tab or a new line in it is checked again before each part. Tab, Shift+Tab, Escape and the keys that move about still pass. Where the window that would take the keys cannot be read, or a running host does not list the windows, nothing is sent. A window with more controls than one read lists is still answered for. A field that takes writing and does not say whether it takes a password is treated as one.

  Package users: `A11yNode` has a new `secure` field, and the native helper's snapshot nodes carry it. A Windows read that is cut short by `maxNodes` or `maxDepth` now also lists, past the limit, a control that has the keyboard or is a password field.

- 8183a44: In a desktop conversation, a helper, teammate, project thread or workflow agent that loses the network now waits for it and goes on with what it had, as in the terminal. It gave up after about three minutes and was marked failed or paused, and a project thread stopped that way could not be continued. Its row reads "Waiting for the network". Stop and closing the app still end it at once, and a model server on this computer or the local network keeps its counted tries.

  The desktop host's lists of live agents and of workflow agents have a new optional field, `waiting`, set to `"connection"` while a running agent has no network.

- 8183a44: In a desktop conversation, a reply that loses the network now waits for it and goes on where it was, as in the terminal, and its line reads "Waiting for the network". It stopped after about three minutes, and stopping ended the background agents still waiting beside it, shown as cancelled. Stop ends the wait at once. A model server on this computer or the local network, and a conversation with a fallback provider, keep their counted tries.

  The protocol's `provider_retry` update has a new optional field, `waiting`, set to `"connection"` for a try that is waiting for the network, and those tries are no longer counted in a failed reply's `stopDetail.retries`.

- 8183a44: A local page without web access that Namzu opens in its own Browser tab can no longer reach a server through a WebRTC connection made from a frame of the page. If such a page tries to make one, its process is ended and the tab shows that the page crashed. The page otherwise loads as before, and whoever is driving the tab stays on it.
- 8183a44: A project's engine is no longer put to sleep while a background agent of one of its conversations is still running, which ended that agent.
- 8183a44: Typing, pressing and switching do less work, most of all with many conversations or long ones. The search box's list is now made only while the box is open, the sidebar is measured only when it changes, and the times in a transcript are written without being set up again at each redraw.
- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
- Updated dependencies [8183a44]
  - @namzu/computer-use@5.4.0
  - @namzu/sdk@93.4.0

## 0.8.117

### Patch Changes

- ab52de9: A folder given to a project while its engine was still connecting is now told to the engine. It showed in the project's settings, but the replies of that project did not know about it until the next change of its folders or the next start.
- ab52de9: Setting descriptions are one sentence each. In the Desktop app, a setting with nothing saved now shows its default inside the empty field, and the line under the row that repeated the default or the allowed range is gone; a number outside the range is still refused with the bound it must meet.
- ab52de9: Type `!` into an empty message box to run a shell command in the conversation's folder, as in the terminal. The command and its output stand in the conversation and are sent to the model, which answers. Stop ends a command that is still running, also one run while a reply is being written: no reply starts for it, and what it printed waits in the list above the box. A command line takes only what you typed: quoted passages and files stay for your next message. It stays a command line over a restart, and with the Worktree switch on it runs in the worktree. A pasted or recalled line that starts with `!` is still an ordinary message.
- ab52de9: Three commands can be given a key in Settings, Keyboard: Raise effort, Lower effort and Toggle plan mode. None has a key until you set one. Each acts on the message box as it stands and leaves what is written in it; the effort stops at its lowest and highest level, and turning plan mode off goes back to the permissions the conversation had before.
- ab52de9: The skills of a tool server whose skills switch is on are listed in the `/` menu before the first message of a conversation, and as soon as the switch goes on. Before, they appeared only after a message had started the server. To list them the server is started once on its own and closed again; a server that asks for approval before use, or whose switch is off, is not started.
- ab52de9: A reply that used web search names its pages once, in the numbered Sources list under it. The row of site names between the reply and that list is gone, and so is the list of addresses the search added under the reply's words, in older conversations too. A list of links that the reply wrote itself stays. In new replies a small site name stands at the end of the passage each page supports. Copy with citations and Read aloud name the pages once as well.
- ab52de9: A conversation picked in the sidebar or from a tab keeps the message box while its history is read. What you type right away goes into that conversation's box, after any words it already kept, and Enter is carried out once the read ends.
- Updated dependencies [ab52de9]
  - @namzu/sdk@93.3.0

## 0.8.116

### Patch Changes

- ccecea6: Opening a conversation for the first time since the app started is quicker: its words no longer wait to hear what can be undone, which arrives a moment later, and its history is read once instead of twice.
- ccecea6: Switching to a long conversation is quicker, and so is the conversation list: the engine no longer reads a conversation's whole log to answer whether it belongs to the project, and a list reads each log once. A conversation whose log is damaged is now listed as far as it can be read instead of making the whole list fail; opening it still refuses.
- ccecea6: Leaving or coming to a long conversation is quicker: keeping the place you were reading no longer measures every message above it.
- ccecea6: A long conversation appears sooner: its last turns are drawn first and the earlier ones join above them a few at a time, so the window keeps answering meanwhile and what you are reading does not move. Searching, jumping to a message or going to the start still reaches every turn at once.
- ccecea6: A project's chat that nothing was sent in yet still leads the project after its engine has slept or was started again. Before, its first message could be answered as in an ordinary conversation, without the project's threads.
- ccecea6: Pressing a project shows its chat at once. Before, a project whose engine had gone to sleep showed nothing new until the engine had started again; the chat is now drawn while it starts, also one that still takes its project's name. A message sent meanwhile goes to the engine as soon as it is ready.
- ccecea6: Switching to a conversation shows its words at once, where you left them, and they can be scrolled while the rest is read. Before, a grey placeholder stood over the whole conversation until the models, settings, attachments and the rest had all answered; it is now shown only while the app, or a pane you split off, starts. Sending stays closed until the conversation is ready, as before.
- ccecea6: Adding a folder is quicker: Trust is offered as soon as the folder has been looked at. Before, the look was started again every time the window drew itself, so Trust could stay off for many seconds while one helper process after another was started.
- ccecea6: A running reply asks less of the computer: when a piece of it arrives, the app works out the look of that piece and what stands around it, no longer of everything in the window.

## 0.8.115

### Patch Changes

- a3c7fb4: While a reply is still working, the steps you open under its line now start past the working mark, and move back to the edge once the work is done. In a window narrower than 640 pixels they stay at the edge.
- a3c7fb4: Four more drawings for the background of a new conversation: Stone viaduct (a tram crosses a town, two sparrows watch from a wire), Balloons (hot air balloons over a sea of cloud), Paper fish (a mobile turning above a workbench) and Whales (a humpback and its calf off a rocky shore). Choose one in Settings, Appearance, "New conversation background". Open dome stays the default.
- a3c7fb4: The text a tool returned is now shown whole in an opened step, scrolling with a fade where there is more, instead of being cut to its first and last lines behind "Show more".
- a3c7fb4: A file written over now has a copy button for its new content in the opened step, live and after reopening. The SDK adds `writtenContent` and a `written` field on the first `tool_call` update of a `write` call, holding the whole content up to 64 KiB; longer content is left out rather than cut. A reopened conversation gives back up to 256 KiB of such content, the latest writes first.
- a3c7fb4: After the app is reopened, a background command's row says how it ended (finished, failed or stopped) instead of only that it was started. A command whose end was never recorded still reads as started.
- a3c7fb4: A finished web search opens to its sources as links, live and after reopening, when the provider says where they are, and so does a search by Namzu's own `web_search` tool, which reports them as `ToolFacts` of a new kind, `search_sources` (a host that switches over every facts kind meets one more). A hosted search chunk may now carry `sources` (`HostedSearchSource`: `url`, `title`), which the drivers fill from what the service reports; the session event, the ACP `tool_call` update and saved history carry them as web addresses only, at most 20. The SDK adds `admitSearchSources`. A search whose provider reports no addresses keeps its count.
- a3c7fb4: `task_create` and `task_update` now report what they did as `ToolFacts` of a new kind, `task_change` (the change and the task's subject); `todo_write` reports it when the list is written empty. A host that switches over every facts kind meets one more.

  In the desktop conversation the line for an earlier reply's task changes says what changed, such as "Completed task · Write the parser", and opens to one line for each change when there are several. A list written whole still reads "Updated tasks", and so does a conversation saved before this.

- Updated dependencies [a3c7fb4]
- Updated dependencies [a3c7fb4]
- Updated dependencies [a3c7fb4]
  - @namzu/sdk@93.2.0

## 0.8.114

### Patch Changes

- f0c3d3b: Choosing a file in an Open or Save window on a Mac is now kept as a step, "chose a file", with neither its path nor the window's words. It was missing from the step trail and from "What I did", and in the computer bar a task that had done only that could be taken for one that had done nothing yet, and be run again.

  `TrailRecorder` has a new method, `filePick`, which the host calls for this.

- f0c3d3b: The Browser pane's start page now works the project's development servers. Where `.namzu/launch.json` lists some, they stand there as rows to run, stop and open. Where it lists none, the `dev`, `start`, `serve` and `develop` scripts of `package.json` are read, which runs nothing and asks no model: each is shown with its command and a guessed port, and Run writes it into `.namzu/launch.json` (creating the file, and keeping the comments of one that is there) and starts it after the usual permission question. The port is a guess by the kind of project; correct it in the file where the server listens elsewhere. The engine answers two new requests, `namzu/dev-servers/detect` and `namzu/dev-servers/add`.
- f0c3d3b: In the computer bar's on-device voice, a sentence you finish after a pause now runs as one request. While the task it started has done nothing but look at the screen, the task is stopped and sent again with the rest of your sentence, instead of the bar asking you to repeat it. A task that has clicked, typed or used another tool is never started again, and nothing is added while a question waits for your answer.
- f0c3d3b: Folders added to a project now appear in Files, "@", Changes and Commit.

  In Desktop, each added folder is listed at the top of the Files tree under its own path, and its files can be opened, edited, added to a message and named with "@". When a project has more than one repository, the Changes scope menu gets a "Repository" choice; the chosen one can be staged, compared and committed, one commit per repository. A project whose own folder is not a repository now shows the changes of an added folder that is.

  For hosts that embed the CLI engine: the `namzu/project/changes`, `diff`, `index-changes`, `index-diff`, `change`, `blame`, `commit-preview`, `commit` and `push` methods take an optional `folder`, which must be one of the folders sent with `namzu/project/folders`, and `namzu/project/repositories` lists the repositories among them. A folder given to a trusted project this way can be committed in, and its Git hooks run as they would for the project's own folder.

- f0c3d3b: An edit of your last message that was still waiting when Namzu closed is now sent in that message's place after the restart. Before, it was added after it as a new message. Editing a message that carries several documents with the same name now brings all of them back, not only the first.
- f0c3d3b: A development server started from `.namzu/launch.json` no longer runs on after its conversation is left. When the conversation has been off screen for half an hour, is not replying and waits for nothing, and no other conversation on the same folder was in use in that time, Namzu stops it, which also lets the project's engine sleep. Looking at its page again starts it on the same port without a new question, provided the entry still reads the same, the folder is trusted and the permission settings do not now deny it, ask about it by a rule of yours or stand at plan mode, and either you said yes to it when it started or the current mode asks about nothing; otherwise it shows as stopped, with Restart. The model is told with its next message. Other background commands are not touched, and they keep the servers beside them running.

  The CLI's host gains `namzu/dev-servers/rest` and `namzu/dev-servers/wake` for this.

- f0c3d3b: A key chosen for Computer Use is no longer registered for another Namzu shortcut (Quick Entry, voice, dictate anywhere or the mini window) on the same keys, so that pressing it to stop a task cannot start something else. Settings says so beside the other shortcut; choose other keys for it.
- f0c3d3b: A reply can be pinned as a chapter with the pin in the row under it. A conversation with a pinned
  reply gets a slim column of marks at its left edge: pointing at it lists the chapters, pressing one
  goes there, and a chapter can be renamed or deleted. Pins are kept when the app restarts.
- f0c3d3b: Messages loaded with "Show earlier messages" offer the same actions as newer ones: Branch and Rewind on your own messages, and "Branch from here" under a reply. Where one of them could not work, such as before the conversation was shortened, it is left out.
- f0c3d3b: With the keyboard on a message, Home and End now go to the first and the last message, and Down on
  the last one moves to the message box.
- f0c3d3b: A small window for the conversations that are running or need you. Press Option+Space on a Mac or Super+Alt+P on Windows and Linux (changeable or removable in Settings, under Global shortcuts), or choose Toggle mini window in the View menu. It stays above other apps, lists what waits for you, what failed, what has an unread reply and what is running, answers a permission request with the same card as the conversation, takes a short follow-up and opens a conversation on a click. It is closed until you ask for it.
- f0c3d3b: Quick Entry can attach a screenshot, on Windows and Mac: of the window in front, or of what you then click or drag over (a window, an area, or the whole screen where no window is). The picture is attached as a file you can remove, and is sent only when you press Enter. Namzu's own windows are left out, and apps on the Denied apps list are not offered and are painted over. On a Mac, Screen Recording access is asked for only when you first choose a screenshot, and Quick Entry now opens over the app you are in, also over a full-screen one, without switching to Namzu.
- f0c3d3b: New keyboard shortcuts, all of which you can change in Settings. A key you had already given to
  another command stays with it:

  - Cmd+Option+Up and Down (Ctrl+Alt elsewhere) go to the previous or next message you sent, reading
    earlier messages in when needed.
  - Cmd+Option+A goes to the next conversation waiting for your answer, then those with unread replies.
  - Cmd+Shift+I opens the model menu, Cmd+Option+M the permissions menu and Cmd+Shift+E the effort
    control.

  What you have typed stays in the message box.

- f0c3d3b: Coming back to a conversation with replies you have not seen now shows where they start, with a
  "New messages" line. If new replies came since you left, the conversation opens at its end; while
  you are reading above the line, the button back to the end says how many replies are new and goes
  to the line first. Where the last message you saw lies further back than what is
  loaded, the line and the number appear once those earlier messages are read in.
- f0c3d3b: The Browser pane can show a development server's log under the page, from its page options menu: the server's name and address, its output in colour with errors and warnings tinted, its last 1,000 lines, followed to the end until you scroll up, and kept after the server ends. The area can be resized, and whether it is shown and how high are remembered. Servers are now started with `FORCE_COLOR=1` so that the log has colours; an entry that sets `FORCE_COLOR` or `NO_COLOR` in its `env` keeps its own choice.
- f0c3d3b: The Browser pane lists the development servers of the project's `.namzu/launch.json`: run one, stop one, open its page, or ask in the conversation for the file to be written. Running one from the pane goes through the same rules, hooks and permission mode as a command the agent runs, and asks where they say so. A server you run this way starts no reply of the agent's when it ends; the agent hears of it with your next message. In Background tasks a server carries its name and address and opens its page.

  `@namzu/sdk` adds `shellLineToolEscalation`, and an `outsideTurn` field on an ACP permission request for a question that belongs to no reply. `@namzu/cli` serves `namzu/dev-servers/list`, `run`, `stop` and `log` to the desktop application.

- f0c3d3b: The Browser pane says why a development server did not start, in place of the page: a command that was not found, a folder that is not there, a command that may not run, a port held by a named program or by another server, a port the computer reserves, or a folder that is not trusted, with the telling line of the output and a button that copies it where the cause does not say it all. From there a start can be tried again or handed to the conversation. A server that has ended shows as stopped, with Restart, unless another server or program now answers on its port: then the page is left as it is. Asking to run a server whose port another program answers ends it and starts it anew. Where a server never answers on its port and listens on another one, its log and the agent are told which.
- f0c3d3b: Dictation can be cleaned up before it is written. Turn on "Clean up dictation" under Voice in Settings, and what you dictate, into other apps or into the message box, is tidied by a small model of your model service: slips, repeats and punctuation are put right, in the language you spoke, and only the words are sent. It is off until you turn it on, because the words then leave your computer and use your plan. If it fails, is cut off before it ends, takes longer than a few seconds or comes back much longer than what you said, your words are written as you said them, and Escape does the same while you wait.

  The desktop host of the command line gains the `namzu/dictation/clean` method.

- f0c3d3b: Edit now changes your last message where it stands: the bubble becomes an editor with Cancel and Send, and what you have in the message box stays as it is, so a draft no longer blocks Edit. Enter saves as it sends from the box, Ctrl or Cmd with Enter always saves, and Escape leaves the message as it was. Where a message cannot be replaced, Edit still puts it back in the box as a new one. If another message goes out before you send the edit, the words you changed go to the message box. An edit that cannot be sent stays in the editor, marked Not sent; Cancel then puts the changed words in the message box, to be sent as a new message. Words you changed and did not send are kept when the app closes.
- f0c3d3b: Code blocks, lists, "> " quotes, inline code, web links and "@" files you type now show as such in your sent message. Headings, bold and tables stay as you typed them, and Copy and the model still get your words exactly.
- f0c3d3b: On a Mac you can also hold a key to speak into any application. Choose it under Settings, Voice, "Hold to dictate" (off until you choose): Right Command, Right Option, Right Control, Right Shift or Fn. Hold it, talk and let go. Tap it twice to keep talking, then press it once to end. Another key pressed while you hold it cancels, so shortcuts that use that key keep working. The keyboard is watched only while a key is chosen, with the Accessibility permission of Namzu Computer Use; no Input Monitoring is asked for, and of other keys it is read only that one went down, never which. While a password field holds the keyboard, macOS hides keys and nothing starts.

  `@namzu/computer-use` adds `watchMacHoldKey`, `MAC_HOLD_KEYS` and the type `MacHoldKey`. The Mac helper is rebuilt on its next use.

- f0c3d3b: The microphone in the message box now writes into the box. Each finished piece of what you say goes in at the caret and nothing is sent. Press the microphone (or the dictation keys) again to end it, or Escape to cancel and take out what it wrote. It also works before the first message of a new conversation, and nothing you say is taken as a command: a "stop" is written like any other word. If you talked hands-free, where each message is sent at a pause, choose "Hands-free" from the small arrow beside the microphone. The choice is remembered.
- f0c3d3b: A project file or folder you name in a message now shows in the sent message as a small chip with its name, not as a heading and its full path. Pointing at the chip shows the path, and a file opens when pressed. What the model reads and what Copy gives are unchanged.
- f0c3d3b: Archiving or deleting a conversation now stops its development servers and goes on; before, a running server made Namzu refuse. Any other background command still refuses it, with the servers left running, and the automatic archive of idle conversations stops nothing. Choosing a worktree before the first message likewise stops a server you ran in the project's folder, instead of refusing the worktree.

  On macOS and Linux each running server is also written down in Namzu's own folder (`~/.namzu/dev-servers`, the process numbers and start times of its process group). When a later Namzu starts and the one that wrote a note is gone (killed or crashed), it ends that group, so no server is left holding its port. It does so only where a noted process is still in the noted group with the same start time, and where the system cannot say, nothing is ended. Nothing is noted on Windows.

- f0c3d3b: A long message you opened now stays open while the app runs, also after you leave the conversation and come back. Copying a message of which only the start is shown now copies all of it.
- f0c3d3b: The computer is muted while you speak into the app you are in, and its sound comes back when you stop, cancel or quit, also where the app or its helper is killed. Sound you change meanwhile stays as you set it, and an output that offers no control is left alone. "Mute other sound while dictating", on by default and shown once a key for speaking into other apps is chosen, turns it off. With "Voice sounds" on, such a take now also starts and ends with a short sound.

  `DictationHelper` of `@namzu/computer-use` has two new optional calls, `quietSound` and `restoreSound`. The Mac helper is rebuilt for them on its next start, and the native Windows helper reports `sound` among its capabilities.

- f0c3d3b: The model's search of earlier conversations no longer quotes words that a rewind or an edit of the last message took out of a conversation. It quotes what still stands there, or leaves that conversation out.
- f0c3d3b: Your own message now has a Copy button in every conversation, including a Pal's chat, the side chat, an agent's or thread's panel, archived conversations and conversations that cannot be branched. A message that is only attachments has no Copy button.
- f0c3d3b: The time under a message now reads how long ago it was in minutes, hours and days, and becomes a date after one week. Before, it said "Past hour" or "Today" and stopped moving after an hour and a half.
- f0c3d3b: Rewind a conversation in place, and undo it.

  In the desktop app, "Restore conversation" now puts the message and its files back in the box and shows the conversation as it will stand. Nothing changes until you send: sending leaves the earlier message and everything after it out of the conversation, and a line marks the place with "Undo rewind" and "Redo rewind", also after a restart. Files are not touched unless you choose to restore them. It was a new conversation before; "Branch" still starts one. With an engine that cannot undo it, "Restore conversation" keeps opening a new conversation.

  For code that uses the packages: a `replaces` prompt may set `rewind: true`, and the session log then records a `conversation_rewind` record beside the edit, marked ignorable so that older readers still read the log. The command line host offers `namzu/conversations/rewind-switch`. Its history rows say why a message cannot be rewound to (`rewindRefusal`), and the SDK exports `turnsLeftByRewinds` and `followCopiedHistory` for readers that work from records.

- f0c3d3b: A picture you sent is still shown after the conversation is shortened and opened again, instead of reading "Preview unavailable".
- f0c3d3b: You can take over a Claude Code or Codex setup by ticking what you want.

  Desktop offers it on the first run, when you add a project that has a `CLAUDE.md` and no `AGENTS.md`, and in Settings under General, Import. Everything is listed before anything is written, and nothing you already have is replaced. It can bring over:

  - instructions, as a line in an `AGENTS.md` that reads the other file (in a project, `AGENTS.md` containing `@CLAUDE.md`);
  - skills, connectors (MCP servers), hooks and saved prompts.

  Sign-ins and conversations are never read. A value written into a connector or hook setting is not copied: the setting is named and left out, and only references to environment variables are kept. Hooks brought into a project do not run until you approve them.

  The terminal now says when a folder has a `CLAUDE.md` that is not being read because there is no `AGENTS.md`, and what to add.

  For hosts that embed the CLI engine: two new methods, `namzu/import/detect` and `namzu/import/apply`.

- f0c3d3b: While you write, fenced code, list marks and web links now stand out in the message box. Inside a fenced block, Enter adds a line; Ctrl or Cmd with Enter sends.
- f0c3d3b: The bubble of a two or three line message you sent is now as wide as its longest line, with no empty strip on the right.
- f0c3d3b: On a Mac you can now speak into any application. Set a key under Settings, Voice, "Dictate anywhere" (none is set), press it, talk, and press it again: what you said is typed at the caret of the app you are in, and into Namzu's own fields. A small pill at the bottom of the screen shows that it listens; it never takes the keyboard. Escape cancels. Return and Tab are never pressed and nothing is sent. Nothing is listened for in a password field. In a terminal, a remote desktop or an app that computer use may not work in, where you moved elsewhere meanwhile, or without Accessibility for Namzu Computer Use, the words go to the clipboard instead and the pill says so. Speech is recognised on the computer with the local voice model; a take ends by itself after two minutes.

  `@namzu/computer-use` adds `createMacDictationHelper` with the types `MacDictationHelper`, `MacDictationTarget` and `MacDictationPlace`, and the Mac helper's `liveText` accepts a `dictation` token that types only into the field it names. The Mac helper is rebuilt on its next use.

- f0c3d3b: Speaking into any application now works on Windows too. Under Settings, Voice, set a key for "Dictate anywhere" (press it, talk, press it again), or choose a key for "Hold to dictate": Right Ctrl or Right Shift (both off until you choose). Hold it, talk and let go; tap it twice to keep talking, then press it once to end. Another key pressed while you hold it cancels; a mouse click does not. The words are typed at the caret of the app you are in, never with Return or Tab, and nothing is sent. Nothing is listened for in a password field, in a field Windows will not describe, or in one that takes writing and does not say whether it is a password field. In a terminal or console window, in a code editor where Windows does not name the control that has the keyboard, in a remote desktop or in an app that computer use may not work in, where you moved elsewhere meanwhile, or in a program that runs as administrator, the words go to the clipboard instead and the pill says so. Windows may ask about Filter Keys when Right Shift is held for eight seconds.

  What is watched, and when: while a held key is chosen, the native helper reads the state of that one key many times a second, with no keyboard hook. Only while that key is down it also reads whether another key is down, so that a shortcut such as Right Ctrl+C is left alone; which key it was is neither kept nor sent. Before typing it asks whether any key or mouse button is still down (yes or no, nothing more). While your words are being typed it counts your keyboard events (never which keys) and looks at the mouse buttons and modifier keys, and stops as soon as you use them. Before you speak and while it types, it asks Windows which window and control have the keyboard, whether it is a password field, and reads at most the two characters before the caret. Asking a browser or an Electron app this turns on its accessibility support.

  `@namzu/computer-use` adds `createWindowsDictationHelper`, `watchWindowsHoldKey`, `WINDOWS_HOLD_KEYS` with the type `WindowsHoldKey`, and the types `DictationHelper`, `DictationTarget`, `DictationPlace` and `DictationTypeRequest`, which the Mac helper satisfies as well. The native Windows helper gains the `dictation.*` and `hold.*` operations and the `dictation` and `hold` capabilities; an older helper does not offer them.

- f0c3d3b: A message that did not go now says "Not sent" in red inside its bubble, with "Send again" beside it while it can be sent, in a Pal's chat too. A message that carried files no longer shows a Send again button it could never use.
- f0c3d3b: Voice input on this computer no longer starts in Turkish for everybody. On a profile with no voice model downloaded and no language saved, it starts in the computer's first language where the model has it, and lets the model detect the language where it does not. The choice is saved with the first download. A profile that already has a voice model or a saved choice is left as it is. If you speak Turkish on a computer set to another language, pick Turkish once in the model library before or after you download. The screen recorder now names the language voice narration is set to.
- f0c3d3b: Names and words can be listed to be spelled your way in dictation. With "Clean up dictation" on, "Words to spell right" appears under it: add one word, several with commas between, or paste lines, up to 200 words of 60 characters. They are sent along with everything that is cleaned up, and only then.

  `namzu/dictation/clean` takes them as `words`.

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

## 0.8.113

### Patch Changes

- e1f9daf: A connected server can now ask you to open a page: the terminal and the app show who asks, the message and the address, and open it only when you agree. When a call is refused for lack of a sign-in, you are offered one and the call is made again. The app shows a line in the conversation while a service asks you something.

  SDK: a resource or prompt tool that fails with HTTP 401 says so in `data.code` (`mcp_sign_in_required`). `MCPClientConfig.onUrlElicitation` answers URL-mode requests; with it set the client declares the `url` elicitation mode.

- e1f9daf: When a connected server offers skills, its page in the app has a switch for them, and the terminal has `/mcp skills <server> on|off`. They stay off until you turn them on.

  SDK: `offersMcpSkills` is exported.

- e1f9daf: A connector's page now lists its tools and lets you set each one, or a whole group, to Always allow, Needs approval or Blocked. A blocked tool is not offered to the model from your next message. A tool you always allow is asked about again, with the reason, when the server changes it. An always allow does not widen a scheduled job's permissions, and a connector set to ask before every use offers none. What you choose is about the connector's own tools, not those of a server a plugin starts under the same name. The choices are kept in `mcp-tool-choices.json` in the Namzu folder; while that file cannot be read every connector tool is asked about and hooks call none.

  SDK: a tool may give `approvalReason`, and a predicate permission rule may give `askReason`; what each says is shown with the question. `mcpToolFingerprint` is exported.

- e1f9daf: A project or a conversation that finishes opening no longer takes the cursor out of a dialog or a menu you have open. Before, what you were typing there, such as a new project name, could land in the message box instead.
- e1f9daf: A development server's page stays in front of the reply that started it: its next look at the browser reads that page, not a tab you have in front, and the page is not closed when the reply ends.

  `BrowserCallOptions` gains `keep`: a host does not close the tab of an `observe` call that sets it when the turn ends. `@namzu/browser` honours it, and there a call that names no turn no longer takes the lead away from the reply whose tab is in use.

- e1f9daf: When you name a skill whose `agents/openai.yaml` lists a connector you have not set up, Namzu offers once per session to add it to your settings, and to sign in if it needs that, or to go on without it.
- e1f9daf: When a development server's port is taken, Namzu starts it on a free one, gives it `PORT`, rewrites a `--port` or `-p` argument to match and says so, so two conversations on one project each get a working page. An entry with `"autoPort": false` is not moved. Neither is one the new port might not reach: its port written in an argument, an `env` value or a package script other than after `--port` or `-p`, a script that only runs another one, or a package manager given an option before the script. Set `"autoPort": true` where such a server does read `PORT`. For an entry that is not moved, Namzu names who holds the port and leaves that process alone.
- e1f9daf: In a project with a `.namzu/launch.json`, Namzu now checks a change to its web files in the Browser pane before it says it works: the page's errors, the server's log, failed requests and the control it changed. Turn it off per project with "Auto-verify changes" in the Browser pane's page menu, which writes `autoVerify` into that file and keeps the rest of it.
- e1f9daf: A background command or monitor that was still running when Namzu closed, or when its process died, is now named in one line when the conversation is opened again, and the model is told about it with your next message so it checks before assuming the command finished. Nothing is started again. After a crash, its row no longer reads as still running. For hosts that speak to the engine: an app that offers the workflows capability is sent `namzu/jobs/cut` with the names.
- e1f9daf: In the built-in browser, hold the Back or Forward button (or right-click it, or drag down from it) to see the pages in that direction and go straight to one. A tab's Back and Forward list is now still there after you restart the app. Only addresses without their query or fragment, and page titles, are kept on your computer for this.
- e1f9daf: The built-in browser no longer keeps every page running. When more than 32 pages are alive off the screen, the ones you have not looked at longest are put to sleep and load again at the same address, with their Back and Forward list, when you show them. A page that is playing sound, loading, downloading, tied to a window it opened, used by the agent, or holding something you typed and have not sent is left running.
- e1f9daf: On a Mac, a two-finger swipe over a page in the Browser pane now goes back or forward in that tab. It
  needs the trackpad setting for swiping between pages to use two or three fingers, and it also covers
  mice whose driver sends the side buttons as such a swipe.
- e1f9daf: The built-in browser remembers the pages you visit. Typing in the address bar offers them, completes the address, and lets you remove one for good. A searchable history list, grouped by day, opens from the page options menu or from Settings > Browsing history, where you can open or remove pages. "Delete browsing data" in Settings can delete all of it. The history stays in a file on your computer and is not given to the model. Pages the agent opens are not recorded, and neither are links that sign you in, such as a password reset link.
- e1f9daf: Links to a server on your computer (localhost and other loopback addresses) have their own setting, "Open local addresses in built-in browser", apart from the one for web links. It is on by default. If you had turned off "Open links in built-in browser", local links keep opening in your default browser until you change it.
- e1f9daf: A local page that Namzu opens by itself (a file it just wrote, or one its own browsing goes to) now has no web access: its requests, links and pop-ups to the web are not followed, and a notice offers "Allow web access". In your own tabs such a page is shown apart from your web browsing, where no connection leaves the computer; the name of a server such a page asks for can still be looked up. "Allow web access" holds for the file as it reads then and until the app is closed: a changed file, and the same file after a restart, asks again. Pages you open yourself load as before.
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
- e1f9daf: When a port is taken, the built-in `run` skill now has Namzu look who holds it and stop it only if Namzu started it in that conversation; otherwise it uses another port or asks you. The command that ended whatever listened on a port is gone, and the way to look is given for macOS, Linux and Windows.
- e1f9daf: When the app-wide engine is replaced (an engine update, or one that stopped answering), the new one now starts only after the old process has ended, so two never run at the same time. The same holds when a fetched engine fails its first start and the built-in one is tried. Closing the app during that second try starts no further engine, and an engine that answers and breaks at once counts as a failed start. Quitting while a sleeping project's engine is waking starts none.
- e1f9daf: The pull request panel can now act on the pull request: mark it ready or back to draft, merge it after a second press (squash, or the repository's way where squash is off), use its merge queue, turn "Merge when ready" on and off, and submit a review. "Merge when ready" is off where GitHub would merge the pull request at once, and a review or a reply you are writing is kept when you close its panel or go elsewhere. Unresolved review comments also show under their lines in Changes, with Reply, Resolve and Unresolve. Everything that goes to GitHub happens only on your press, through your own `gh` sign-in, and only in a trusted folder. The Desktop host gains `namzu/project/pr-action`, and its pull request reading now says where the request stands and names each review thread.
- e1f9daf: The pull request panel has two switches, both off until you turn them on. With **Auto-fix**, the app looks at the pull request in the background and sends the conversation each new failed check, merge conflict and review comment once, to fix and push under that conversation's own permission mode. Only comments from the repository's owners, members, collaborators and bots are sent, and they are quoted as other people's words. Stop, wherever you press or say it, pauses it until your next message there. It holds while the conversation works in another folder than the one it was turned on for, as after a move into a worktree, and turning it on in one conversation turns it off in another that had it on for the same pull request. With **Auto-archive on merge or close**, the conversation is archived once its pull request is merged or closed; the development servers it started are stopped first, unless other background work of it is still running. The Desktop host's pull request reading now marks who each review comment is from.
- e1f9daf: The button to the newest messages now shows only when the end is well out of sight, takes you there at once, and is easier to see in the dark theme.
- e1f9daf: The card of opened steps now sits right under its line.
- e1f9daf: The conversation's scroll bar is no longer painted over behind the message box. Text fades under the top edge once you have scrolled away from the top, and there is more room under the last line.
- e1f9daf: After you press Enter the new message now appears at its place at once instead of jumping there, and the scroll bar no longer leaps. At the end of a reply, its pictures and formulas no longer blink out and push the text up and down.
- e1f9daf: Find in conversation shows one close cross.
- e1f9daf: A work summary, a group or a step you open or close now slides open and shut, with a quick turn of its arrow. What opens or closes by itself still does so at once.
- e1f9daf: One-line notes and the words under a question or plan line now start where the reply's words do, and the date of a later day has the room above it that it was meant to have.
- e1f9daf: The first words of a reply being written now rise a little into place. Nothing moves for a reply you open later, or when you have asked for less motion.
- e1f9daf: Hover tips now wait the same short moment before they open, stay a moment after the pointer leaves, and are narrower. While one is up, the next control shows its tip at once.
- e1f9daf: While a reply is being written, a small scroll up now stays where you put it. The view follows again when you scroll back to the very end, press End or Cmd+Down, or use the button. Opening a step or a group keeps the view where it is; closing it again with the end in sight takes up following again.
- e1f9daf: A reply that was on the screen when the app was closed is there when the conversation is opened again. Closing while the reply was still being written, or just after it appeared and before the turn ended, could leave only the line saying Namzu had been closed. It comes back with the sources it cited. A reply the provider declined, or one withdrawn to be asked for again, is not brought back. For SDK hosts: a turn closed by its consumer records `message_completed` for the open message, and a reply the provider filtered now has the stop reason `refusal` also when it was the closing reply of a limit (it said `forced_finalize`).
- e1f9daf: `/review` now tries to refute each finding before it reports it, hands the findings over with `report_findings`, and takes a level (`low`, `medium`, `high`, `xhigh`, `max`), `--fix` to apply what it found, and `--comment` to post it on the branch's pull request with `gh`. In a trusted folder it follows the repository's `REVIEW.md`, at the root and in the folders above each changed file, as they are on the default branch, and says when one could not be followed. `namzu review` with a target sends the same. Instructions of your own are still sent first, as you wrote them, and are now followed by the same checking method, which changes and posts nothing unless a flag or your typed instructions ask for it. A level or a flag counts only when you typed it, not when it arrives in pasted text.
- e1f9daf: A review now hands its findings over one by one, with a new `report_findings` tool that Desktop conversations are offered. They show as a card in the conversation and as notes under their lines in Changes, with "Fix this one", "Apply fixes", "Dismiss" and "Re-run review", and after a fix each says whether it was fixed, skipped or needed no change. A dismissed finding stays dismissed on this computer.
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
  - @namzu/computer-use@5.2.0

## 0.8.112

### Patch Changes

- 7e97c0e: If the service refuses a request as invalid while it carries a web search call that still waits to run, the turn no longer fails. That one request is sent again without the call, and the call is left out for the rest of that conversation; the model may then search again. A warning goes to the log. Any other error is reported as before.

  `AnthropicConfig` takes an optional `logger` for the driver's warnings, and the CLI passes its own.

- 7e97c0e: A web search asked for in the same reply as another tool call now runs. The service runs such a search on the next request, and it was left out of that request, so the search never ran and the model asked for it again. Finished searches also stay in later requests when the reply's thinking text was left out or the reply wrote no text. The search's activity is reported once, under the step that asked for it. It is still left out, and the model may ask again, when you write during that step, when new project instructions arrive with its results, or when the turn is at its last step.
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

- 7e97c0e: A message left unsent on the new conversation screen keeps its files. Sending the next message, or choosing another project, no longer takes them along and leaves the unsent one with its words alone.
- 7e97c0e: Files and pictures waiting to be sent now sit together in one strip above your words, in the order you added them, wrapping to a new row when the strip is full. A picture's remove button shows on hover or keyboard focus and always on a touch screen, and Delete or Backspace removes the focused file.
- 7e97c0e: The message box's buttons share one shape and picture size, Send fades in where Stop was while a reply runs, and the box's shadow deepens while you are typing in it. With reduced motion, nothing fades.
- 7e97c0e: Long command output now fades at the edge where more is hidden, and a failed command opens at the end of its output, where the reason is.
- 7e97c0e: Pressing Enter while files are still being added, or while your last message is still on its way, is
  now kept: the send button spins and the message goes by itself. Escape, a change to the words or the
  files, or a failure takes it back and leaves your words in the box.
- 7e97c0e: While a reply runs, a message you sent into it can be taken back as long as the model has not read it: press Escape with the box empty and its words return to the box while the reply goes on. Press Escape again to stop the reply. The command line's engine gains `namzu/conversations/input/withdraw` for this; an app running an older engine stops the reply as before.
- 7e97c0e: A fetched page now opens to its answer as formatted text, under the page's address as a link.
- 7e97c0e: While voice input is listening, the empty message box says so.
- 7e97c0e: A saved or updated note's row now opens to the note itself. A note that could not be saved is shown open, with why.
- 7e97c0e: A file read now opens in the conversation to the lines that were read, with their numbers. A notebook change says whether a cell was edited, added or deleted, and opens to that cell. The file name still opens the file.
- 7e97c0e: A command that is still running can be opened at once. It shows the command in its box, with what it has printed inside.
- 7e97c0e: An edited or written file now opens in the conversation to the changed lines, with the file's path and a button that copies the new text. The file name still opens the file or the Changes panel.
- 7e97c0e: A shut group of steps now shows small thumbnails of the last pictures its steps made, with a count of the earlier ones. A generated picture's card is named "Generated image" instead of the id of the call that made it.
- 7e97c0e: A plan you decided on now carries its first heading in its line. Opened, a long plan scrolls inside its box and can be copied.
- 7e97c0e: The Browser pane now closes the tabs Namzu opened only to read a page once its reply ends. A tab stays when you pressed, typed or scrolled in it, selected it or used a control of the pane on it, when Namzu acted on it or asked to show it to you, when it waits for you to sign in, and when it is the one in front in an open Browser pane. Your own tabs are never closed this way.
- 7e97c0e: A message or a file the message box turns down is now said by the box in a short notice, instead of
  as an error card inside the conversation. A lost connection, a sign-in and a fault of the app keep
  the card with its actions and details.
- 7e97c0e: An opened change in a reopened conversation says "Not all of it is shown here" when only a part of it was kept.
- 7e97c0e: Waiting messages can be put in another order: drag a row by its handle, or pick the handle up with
  Space and move it with the arrows. The order is the one they run in and is kept across a restart.
- 7e97c0e: Search results in a step are now grouped by file, with a hit count per file and each line number opening the file there. Where only the first results were kept, the step says how many there were.
- 7e97c0e: Ctrl+R in the message box now searches the messages you sent earlier in the conversation. Type part of one and the box shows the newest match; Ctrl+R or Up goes to an older one and Down to a newer one, Enter keeps it without sending, and Escape brings back what you had written. The key can be changed in Settings, under Keyboard shortcuts. If you had given Ctrl+R to another command, it stays with that command and the search has no key until you give it one.
- 7e97c0e: The Send button reached with the keyboard stays green with a readable arrow, and neither Send nor Stop turns grey while its tooltip shows.
- 7e97c0e: A message sent in the moment a reply is ending is no longer refused with "Wait for this
  conversation's admission to finish". It leaves the box and waits behind the reply like any other,
  and the two other refusals that used that wording now say in plain words that the conversation is
  still busy.
- 7e97c0e: A step you open in a conversation now stays open. It no longer shuts when the reply finishes, when more steps join its group, or when you have opened many others since.
- 7e97c0e: A command you stop keeps what it had printed: its row opens to the command and that output.
- 7e97c0e: An opened step of a command you stopped shows the command again above what it had printed.
- 7e97c0e: "+N more" on the task card now shows the remaining tasks right there, and finished tasks are struck through. It no longer opens the details panel, which had no task list.
- 7e97c0e: With the message box empty while a reply runs, Escape first brings back a message still waiting for the reply to end, and only a further press stops the reply. Cmd+Enter (Ctrl+Enter) on the empty box sends the first waiting message now.
- 7e97c0e: A message waiting for the reply to end no longer has "After this reply" written on its row; a screen
  reader is still told. While a command runs, such a message is not said to wait for the command: only
  a message on its way into the reply is.
- 7e97c0e: Waiting messages now stand in their own card above the message box. One is a single row with send
  now, edit and remove. Two or more fold into one bar that counts them and names the next; open it for
  the list, where each row's actions show as you point at it, and Remove all empties it after asking.
  Send now's tooltip says whether the running reply reads the message at its next step or is stopped
  for it.
- 7e97c0e: When you stop a reply before anything came back and your message stays in the conversation, "Edit message" now stands beside "Stopped." and puts it back in the message box. While it shows, the pencil under that message is left out.
- 7e97c0e: The notice of a failed reply stands in line with the reply's text, as wide as the conversation, and keeps the usual room before your next message. An earlier failed reply no longer shows a Try again button that could not be pressed, and its buttons start at the text instead of the middle of the card. "Stopped." and the other notes under a reply start in the same line.
- 7e97c0e: The app can set and follow a conversation goal. Type `/goal` in the message box, or `/goal <objective>`, and Namzu keeps working toward it, one turn after another, until it is reached, stalls, or you pause, stop or clear it. A line above the box shows the goal with Pause or Resume, Edit and Clear. It is the same goal the terminal's `/goal` reads and writes, run by the same rules: a goal turn asks for the same permissions as any reply, and reopening a conversation does not restart its goal; the app asks whether to resume it.

  A reply the app started itself (a goal's turn, or a report on work that finished) no longer offers to send your earlier message again: it was not the question that reply answered. A goal waits while a failed message of yours can still be tried again, and for a new conversation it follows the worktree switch.

  Also in the terminal: stopping a goal's turn now ends the completion command it is running, instead of letting it run on.

  For hosts of the desktop bridge: two new methods, `namzu/goal/get` and `namzu/goal/change`.

- 7e97c0e: Holding Enter or space down now answers one permission question only: a card that appears under a held key waits for a press of its own, in the conversation and in the control bar.
- 7e97c0e: The Help menu now has Documentation, What’s new and Report a problem beside the shortcuts and support logs. What’s new shows the notes of the version you have installed and only opens when you ask for it; Report a problem opens the issue page in your browser and sends nothing by itself. On Windows and Linux the menu button now reaches Help and Settings too.
- 7e97c0e: The app has a Library page: the files conversations wrote or handed over, from every project, newest first, searchable by name. A name opens the file, and the conversation under it opens the conversation that wrote it. A file that has since been moved or deleted says so. The list is read from the receipts each conversation keeps; files that only a shell command made are not in it.

  The engine adds `namzu/folders/files`.

- 7e97c0e: A screen reader is no longer given an empty announcement region under every copy button: one region now says whether a copy worked. When a reply fails, it reads the reason alone, without the time and the button names after it.
- 7e97c0e: Empty the name field while renaming a conversation in its sidebar row or header and a name is suggested in its place; Tab writes it in, and nothing is saved until you save it. The engine answers a new `namzu/conversations/title/suggest` request for this, from the words you typed in the conversation, on the model that conversation uses.
- 7e97c0e: The buttons under the newest reply stay in view without pointing at it, and so do the buttons under a message whose reply failed before anything came. The time beside them still shows when you point at the row. Under your own message, Edit now comes first, before Copy.
- 7e97c0e: A running subagent's row now names the tool it started last and how many it has used. The live agent list (`namzu/agents/list`) carries a new optional `latestTool` field with that tool's name.
- 7e97c0e: A scheduled task made in a conversation of the app can go on there. Ask for it when the task is made, or turn off "Start each run in a new conversation" in its edit form: each run is then a new turn in that conversation, with its history, under the task's own permissions. A new conversation for each run stays the default.

  A run waits while the conversation is replying or waiting for you. Archiving the conversation pauses the task. The conversation's details list the task with its next run.

  Such a task is saved in a newer job format: an older background scheduler on the same machine leaves it alone instead of running it somewhere else. Update it to run the task.

  For SDK hosts: `ScheduleToolHost.conversationRuns` offers the choice to the schedule tool, and the job draft and changes carry `newConversationEachRun`. A host without it sees the tool unchanged.

- 7e97c0e: On the new conversation screen, Cmd+Enter (Ctrl+Enter on Windows and Linux) now starts the conversation in the background and leaves you with an empty box for the next task; Enter still sends and opens it. Full access chosen for that task is not carried to the next one. It follows your own queue key if you set one, and where Cmd or Ctrl with Enter is what sends, the chord is Cmd+Alt+Shift+Enter (Ctrl+Alt+Shift+Enter).
- 7e97c0e: Summarising a conversation shows as one row among the work: it runs while the summary is being made, then says how far the conversation was shortened, or that it could not be. The "Summarising the conversation…" and "Conversation summarised." notices no longer cover it; they show only when the conversation is not on screen. A summary that failed leaves no row after the conversation is opened again.
- 7e97c0e: A side chat (`/btw`, and the side conversation in the app) now answers from the whole conversation, tool results included, and may read, list and search files to do it. It runs on the conversation's own model, not on the small model, so that the service's prompt cache is reused; a side question therefore costs what a message of that model costs for the part not in the cache. No setting brings back the small model for it.

  It still writes, runs and changes nothing: every other tool call is refused, the service's own web search is left out, reads stay inside the conversation's sandbox where it has one, a call that would ask you is refused rather than asked, and nothing of it enters the conversation or its saved history. Closing it discards it. While it looks something up, the working line says which file or search. It also answers in a conversation you have just reopened, before your next message. With Microsoft 365 Copilot, which keeps each conversation on its service, a side question is answered from a short excerpt as before.

- 7e97c0e: Namzu is now told to close what it opened only for its own work, such as an app, a window, a tab, a server or a simulator, when that work ends, also when it failed. After a stop it is told to do so in its next reply, unless it goes on with that work. What was already open, what you asked it to open or start, what you are using or should see and anything with unsaved changes that are not its own stay, and it says what it could not close. When a port is in use, it is now told to stop the program holding it only if it started that program, and otherwise to use another port.

  This is an instruction to the model, not a step the program carries out, so it is not a guarantee. It is part of the working rules of `@namzu/sdk` (`CODING_AGENT_WORKING_SECTIONS.finishing`) and reaches sub-agents too.

- 7e97c0e: Nine small fixes around things getting lost or stuck. An unsent message from the new conversation screen survives a reload, and an edit of a waiting message stays open when it could not be saved. Stop now ends a summary you started with `/compact` in the app. Read-aloud starts in your system's language with a matching voice instead of Turkish; a voice you chose is kept. A connector sign-in lock left behind by a crash is taken over, a `!cd` line now says the folder is unchanged, and "Archive inactive" reaches conversations older than the ones the list shows.
- 7e97c0e: Asking for a worktree in a Desktop conversation now moves that conversation into one. In a trusted Git project's conversation that is not already in a worktree, the model has a `continue_in_worktree` tool for when you ask for a worktree or the project's instructions do. The reply ends, the app makes the same move as "Continue in a worktree", and the same request goes on there without a second message. When the move cannot be made, or the new copy's setup command fails, the reason is shown and nothing goes on by itself.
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
  - @namzu/sdk@92.2.0

## 0.8.111

### Patch Changes

- 9a6a41d: In the desktop app you can ask in a conversation to list, rename, pin, archive or unarchive your conversations, or to open a file, the changes or a terminal beside it. These are the same actions the menus have and nothing is deleted. Archiving, bringing one back, pinning or unpinning another conversation and replacing a title you chose are asked about first, as your permission mode says; a title you did not choose is replaced without asking, in this conversation or another; the conversation you are in is archived only after its reply ends.
- 9a6a41d: In the desktop app, when the agent notices a task outside what you asked for, it can offer it instead of doing it: a card at the top right of the conversation with one press to start it in a new conversation (in a worktree where the project allows it), do it here, or dismiss it. The current reply is not interrupted and nothing starts by itself. The SDK adds the `task_suggestion` and `task_withdrawn` kinds to `ToolFacts`.
- 9a6a41d: A command that asks for a password can now get one. When SSH, Git over HTTPS or `sudo` run by the agent asks for a passphrase or a password, you get a box that hides what you type, in the terminal and in the desktop app. What you type goes to that program and nowhere else: not to the model, the conversation, a log or the clipboard. Only those programs can ask, your own `SSH_ASKPASS` or `SUDO_ASKPASS` is kept, and runs with nobody to answer fail at once as before. Not available on Windows.
- 9a6a41d: On GPT-6 models, the agent can now ask you a question and keep working instead of waiting for you. The question stays above the message box until you answer or skip it (in the terminal it is one line you open with shift+left, and it stays only while Namzu is open), and your answer arrives as your next message, including while the reply is still running. Other models are not offered this, and runs with nobody to answer are told so.

  The SDK adds `buildAskUserQuestionAsyncTool`, `ASK_USER_QUESTION_ASYNC_TOOL_NAME` and an `async_questions` kind to `ToolFacts`.

- 9a6a41d: The Projects heading in the sidebar has a menu that collapses every project at once, or expands them
  all when none is open.
- 9a6a41d: Plugins: every connector row says where it stands (Connected, Not connected, Needs sign-in, Failed and so on), and one that needs a sign-in has a Connect button on the row. Once it is connected, the keyboard focus stays on the row. A failed connector's row no longer writes out the reason: it is shown when you point at "Failed" and on the connector's page. The Add menu now offers what belongs to the chosen tab; All still offers everything. The "From your marketplaces" section is no longer drawn when it has nothing to show; to add the first marketplace, use the + or "..." menu.
- 9a6a41d: In the Browser pane you can draw on a page: the pencil button (or Cmd/Ctrl+Shift+X) takes a picture of the page to mark with the same tools as an attached picture, and adds it to your message, with or without marks. The page itself is not changed.
- 9a6a41d: Renaming a project whose folder is in use now shows the new name in the sidebar at once. The folder
  still keeps its old name, as the message says.
- 9a6a41d: In the Browser pane you can select an element on a page and send it: the new button beside the address (or Cmd/Ctrl+Shift+S) highlights what is under the pointer, and a click adds a picture of the element and its details to your message. Hold Shift to pick more than one; Escape stops. The page gets no click and cannot see the selection. What was read from the page is marked for the model as data from the web, and what a password field holds is never read or pictured.
- 9a6a41d: When Namzu works on a page you can see where: an arrow moves to the place, a ring marks a click and a short word says what is happening. It does not appear in the pictures Namzu takes of the page. A click is now sent after the arrow arrives, a fraction of a second later than before.
- 9a6a41d: The head of the sidebar has more room. The word Namzu moves out of the button row to a row of its own
  above "New conversation", and no row moves when the sidebar is hidden, peeked and shown again. On a
  Mac, back and forward stand at the right end of the open sidebar and join the sidebar button when it
  is closed, and the traffic lights start on the same column as the word and the row icons. The three
  buttons are round and brighten under the pointer. Their tooltips start at the button and show the keys
  as the menus do (⌘B on a Mac). An arrow with nowhere to go no longer reacts, pointing at the sidebar
  button of a closed sidebar brings it out without a tooltip over it, and it stays out while the pointer
  is in the title bar above it. In a narrow window the sidebar's close button stands at the right end of
  the word's row. Elsewhere in the app, a disabled button no longer shrinks when pressed, and a tooltip
  that replaces a system one appears in place instead of flying in from the window's corner.
- 9a6a41d: New project now opens as a small dialog over what you are doing, with the name and icon, the goal, one box for folders, Cancel and Create project. The picture and the long explanation are gone. Escape and Cancel close it; a click outside leaves it open. "Choose another folder" in the trust question now gives the dialog the other folder; before, the dialog was dropped and the folder was opened as a project of its own.
- 9a6a41d: Settings, Models: each provider row now shows one state word (Connected, Not connected, Key not accepted and so on) and one control. A provider that is not set up has Connect; a set-up one has a "..." menu with sign in again, check again, replace or remove the key and sign out. A connected provider is checked by itself when the page opens, and only a problem is said. A row that says "Key not accepted" is checked again when its key is replaced in another window. A service has the same name here as on the first-run page. After a sign-in is cancelled, the keyboard focus stays on the row.

  While a sign-in waits, the countdown is gone and the long web address is a copy button. The first-run page no longer has an Extras section: the icon badge and computer use are switched on in Settings, where they already were. The text under "Bring in your projects" is one sentence.

- 9a6a41d: Plugins page: "Finish the active work before changing plugins." now goes away by itself when the reply or the background work ends, and the switches work without reopening the page.
- 9a6a41d: Projects page: pinned projects come first under a "Pinned" heading, and pinning moved from a button on every card into the card's "..." menu. An empty page shows only the sentence and "New project"; the project count is gone. In the search box, Down Arrow goes to the first result and Escape comes back.
- 9a6a41d: A waiting update can be told to go now. When the only things in the way are a reply, background work or a thread at work, the notice (in the sidebar and in Settings) says what "Restart now" stops, and the button ends it and restarts. It stops only what was named when you pressed it: anything new holds the restart again. It is not offered while something holds words or choices of yours: a permission request, typed text, unsaved edits, a terminal you used, a commit, a sign-in, a recording.

  The notice after a failed update is shorter: its two buttons ("Close and update", "Restart") stand in one row and it no longer prints process numbers.

  A running workflow now holds a restart as other background work does. Before, it left the count of background work unreadable, so a restart did not wait for it.

- 9a6a41d: Scheduled tasks: the list is grouped into Active, Paused and Completed, and a task that waits for you to confirm it stands under Paused (also in the "Paused" filter). Edit and Delete moved into each task's "..." menu, a task names its project (or its folder's name, with the whole path on hover), and the project, status and sort choices are one button. On a task's page the newest run is the first line of History instead of a section of its own.
- 9a6a41d: Search opens with the conversations that wait for you, then the running ones, and marks each result
  as its sidebar row is marked. Renaming happens in the sidebar row (also by double-click or F2), with
  Enter to save and Escape to restore. New keys: Changes (Cmd+Shift+D), Close pane (Cmd+\), and on a
  Mac Cmd+J for the terminal (Cmd+' still works). The View menu gained Search and a show or hide row
  for each panel.
- 9a6a41d: Pinned conversations and projects in the sidebar can be put in your own order: drag a row, press
  Alt+Shift with the up or down arrow, or use "Move up" and "Move down" in its menu. The order is kept
  across restarts. A project's menu offers "Reset order", and choosing Name under "Sort by" does the same
  for projects.
- 9a6a41d: You can make your own sidebar sections and move conversations and projects into them, from "Move to
  section" in their menu or by dragging. Sections can be renamed, reordered, folded and deleted;
  deleting one keeps what was in it. Moving a pinned conversation into a section unpins it. They are
  kept across restarts.
- 9a6a41d: A conversation's sidebar row now shows how its pull request stands: open, draft, approved, changes
  requested, merge conflicts, failed checks, merged or closed. A reply that runs `gh pr create` (or
  another command that changes a pull request) in the app links the conversation to it, as the terminal
  already did. It needs `gh` installed and signed in; without that the row shows nothing. The engine
  host gains the `namzu/pull-requests/status` method and the `namzu/conversations/pull-request`
  notification.
- 9a6a41d: The tray menu and, on a Mac, the Dock menu now list conversations that need your input, are running,
  are unread, are pinned or are recent, with the rest under "More". Choosing one opens it, also when no
  window is open.
- Updated dependencies [9a6a41d]
- Updated dependencies [9a6a41d]
  - @namzu/sdk@92.1.0

## 0.8.110

### Patch Changes

- 673c8c5: A background search that found nothing reads as finished, not as failed.
- 673c8c5: A picture that computer use takes only to check the screen before or after an action is no longer listed as a look of its own in the record of what was done.
- 673c8c5: With computer use, the model is now told to look at the address bar before pressing Enter and to remove an ending the browser added to the typed address, so an older page from the browser's history is not opened in its place.
- 673c8c5: A web search or a notes search you declined, or a rule refused, still says what it was searching for.
- 673c8c5: On a Mac without the helper app, typed text now pauses a tenth of a second after its first and its last line break before it looks for a password field, so that a form which moves to one on Return has time to do so. Nothing more of the text is typed there. A long run of text with many tabs or line breaks, such as a table, is also given more time, so that it is not cut off partway.
- 673c8c5: While a command runs, a message waiting for the reply to end keeps saying "After this reply". Only a
  message on its way into the reply says it is waiting for the command.
- 673c8c5: Opening a refused or declined step says who refused it: your permissions, a hook, or you, with the
  reason given. A declined change to a file opens to that line, and a refused file change or search is
  still named after the conversation is reopened. A declined search or skill step
  says what it was looking for or which skill it was, and one you declined still reads as declined,
  with your note, after reopening.
- 673c8c5: A skill step opens to what the skill was asked, and a failed skill or search opens to what went
  wrong, while it runs and after the conversation is reopened.
- 673c8c5: A call that never ran because the turn was stopped, or because its question got no answer, is no longer reported as blocked: the app no longer says the action is not allowed, or counts it as not allowed. In the SDK its `tool_completed` event carries no `blocked` failure facts.
- 673c8c5: A command you stopped is headed by its description again when the conversation is reopened, with
  what it had printed still under it.
- 673c8c5: A message sent into a running reply leaves its waiting row and takes its place in the transcript as
  soon as the model is asked with it, not when the next answer starts to arrive.
- 673c8c5: **Changed default:** in the desktop control bar, a typed `Click "..."` or `In "App", click "..."` is no longer pressed without the model. It goes to the model like any other request, so the model can mark a press that sends, deletes or pays, in any language, and you are asked before it. Before, with Full access, only certain English or Turkish words on the control could raise that question.

  This costs time: a typed click that ran on this computer alone now waits for the model to look, to press and to answer. Spoken commands of a live voice session are unchanged.

- 673c8c5: **Changed default:** under Full access and in auto mode, what the model is told about a browser window you have open no longer lists signing in, accepting terms, submitting personal data or changing organisation-wide settings among the things to ask about in chat first. It names sending, deleting and paying only. The other modes keep the longer list in a session that has the browser tools; a session without them is told the three in every mode. The person still types passwords themselves.
- 673c8c5: Deleting archived conversations in a batch leaves one that was restored after the question was asked, also when it was restored from a terminal, and says which ones it left; a restored one is back in the lists at once, and on macOS and Linux keeps the terminals open in its worktree. The engine checks this while it holds the conversation. A restart for an update or an engine switch now waits while a worktree is being made or restored and its setup command runs.
- 673c8c5: On macOS, right-clicking the Dock icon now offers to show or hide the Computer Use bar (stopping
  its work first when there is some), "Stop computer use" (enabled while something uses the computer
  or the bar is busy) and "Settings…". Until the first-run page is finished the first row is
  "Continue setup…" and Settings is greyed out.
- 673c8c5: In live screen sharing, a button held for a drag now stays held while the model looks closer or
  writes an answer, instead of being lifted with nothing dropped. When the engine has to lift it
  because the drag turned into the system's drag-and-drop, or was cut short, the model is told so. A step of a drag that the voice service takes back also lifts the button.
- 673c8c5: Picking a file in a Mac open or save panel no longer takes a field or an entry for the one it wants because of text that merely stands beside it: only the name the application itself gives counts.
- 673c8c5: The row that reports finished background work says how much of it failed or was stopped, and marks
  each such task. A stopped command is no longer counted as finished without a word.
- 673c8c5: **Changed default:** Full access and auto mode now ask before a computer step that sends, deletes or pays. Until now such a step ran without a card there. This holds in the terminal, in the desktop app and in the control bar with Full access, for a single step, a step inside a batch and a computer task. The card is the one every other mode draws, answered once each time: no allow rule, hook or earlier yes waives it, and there is no setting that brings the old behaviour back. A spoken task that was marked to be asked about, and that you allowed on its card in the control bar, is still asked about at its step, where the card names the act. A rule that denies the step still denies it. A run with nobody to ask (`namzu exec`, a scheduled or drained run) does what it did before.

  In these two modes a step is taken for one by what the model says of it (`commits`), or, where it says nothing, by a sending or deleting key (Ctrl or Cmd with Enter, Delete, Shift+Delete, Ctrl+Shift+Delete) or by words for sending, deleting and paying in the control's name or in the step's stated purpose. A step that says `commits: false` is not asked about. A key, or a click at a place on the screen, that a live voice session makes itself is judged otherwise: it is asked about where the voice model marks it as sending, deleting or paying, and the control's name is not read for it. Closing, quitting, signing out, accepting, confirming and formatting are not asked about there, and neither is writing a value into a field.

  Space and Enter are judged by the control that has the keyboard, as a click on it would be: after focusing a Send or Delete button, pressing either one is asked about first, and so is typed text that would press it, with a line break or with nothing but spaces. In a text field they go as before. Where only a look right before the key shows what has the keyboard, as after a Tab in the same call, the key is not sent and the model is told to run it on its own, which is asked about.

  A delete key also removes text while it is edited, and there it is not asked about. The focus is looked at right before the key goes: where no text field is seen to have the keyboard, the key is not sent, and the model is told to run it on its own, which is asked about. Where an application's controls cannot be read at all, that costs one refused attempt before the question.

  The modes that ask anyway keep the wider reading: a step that closes, quits, accepts or confirms, and every delete key, is asked about as well, and a rule or an earlier yes does not waive that either.

  A step whose control read otherwise, or had not been read, when it was checked is not sent. A shortcut counts however it is spelled, and so does choosing such an entry from a drop-down list. A step that asked for a control by a description, and turned out to mean one that has to be asked about, is not pressed: the result tells the model to name the control. `commits` can now also be said of a drag and of a file chosen in an Open or Save window.

  SDK: `createComputerUseTool` takes `confirmCommits`, off by default, which makes the tool require approval for such a step in every mode (`ToolDefinition.requiresApproval`); a call from inside `run_code` is then refused, as other calls that require approval are. The new `askOnlyCommits` tells it, at each judgement, that the person chose a mode that asks only about sending, deleting and paying. While `askOnlyCommits` answers true, a step that says nothing and only focuses a control or scrolls to it is not reported by `consequence`. The description of a tool given `askOnlyCommits` names only sending, deleting and paying as things to ask about first in a browser window.

- 673c8c5: Under Full access the first step of a reply now starts while the rest of the reply is still arriving.
- 673c8c5: On Windows and Linux, text and presses that may already have been sent are no longer sent again, and an answer says what is known: sent, not sent, or not known.

  On Windows:

  - A background `type_text` or key after which the window did not change is no longer sent a second time on the screen. An application that shows input late got the text twice. The result is now `delivered_unverified` and unsafe to repeat; to use the screen, send it with `delivery_mode: "foreground"` after looking.
  - Text that was pasted but not yet shown is no longer typed as well. A box that took `set_value` without showing it is not typed into at a caret whose control cannot be read.
  - A helper that stops answering during a toggle, a row selection, a menu shortcut or a typed message no longer reads as done or as nothing sent, and nothing else is pressed or typed after it; a batch ends there.
  - Typing into a box that is stopped part-way, by the person or a window in the way, is reported as possibly entered, not as nothing sent. A list is read once more before an option is typed into it. A text that could not be read before it was to be changed is reported as not sent. A row selection that fails after it was asked for is no longer called refused.
  - A toggle, expand or collapse that shows no change is no longer called safe to repeat (a second toggle undoes the first).
  - A classic text box that does not answer a write is no longer read as done: a batch ends there.
  - A control press Windows turns away because the window has higher rights is reported as not sent, with that reason.

  On Linux, a press or value an application answers late, or a helper that is stopped after it, is now reported as possibly done instead of "Nothing was sent".

- 673c8c5: On Linux, a control the system reports as a password field is now marked as one in a control snapshot. Until now it was recognised only by its role reading like the word "password"; the refusal to press it or type into it now rests on what the system says about it.
- 673c8c5: Local speech recognition no longer keeps a list of Turkish connecting words to decide whether a sentence is over. A spoken message now waits longer when the transcript ends on a comma, colon, semicolon, dash or trailing dots, in any language. A sentence that stops on a connecting word with no such mark is now handed on after the ordinary pause, so a pause of about a second or more there can split it into two messages. The ordinary pause is unchanged.
- 673c8c5: On macOS 27 and later, the permission that was called "Accessibility" is named "Device Control and
  Data Access" everywhere Namzu names it: the Mac permissions card, the Computer Use bar, voice and
  draft refusals, and the terminal. Older systems read as before. `@namzu/computer-use` exports
  `macAccessibilityName()` for the name this Mac uses.
- 673c8c5: A computer sold with 16 GB of memory is no longer told that it has too little for a local decision model. The system keeps part of the memory for itself and reports the rest, which was rounded down to 15 GB.
- 673c8c5: A password field is no longer pressed. On a Mac, a press by reference, a click or a drag that lands on one is not sent, and the model is told that it is a password field and that the person does this step. Where the Mac accessibility helper is not available, no key or text is sent while a password field has the keyboard, and a click on one is looked for first, which adds a short moment to each click there. A press on a control the application marks as a password field is refused on every system. Focusing such a field still works, so that the person can type into it.
- 673c8c5: On a Mac, the screen helper now looks for a password field again at the moment it types, presses a key or sets a value, not only when the step was planned. A field that got the keyboard in between takes nothing: the answer says nothing was typed, or that only part of the text went out. Tab, Escape and the arrow, home, end and page keys still go.

  A press of a control in a window behind that the app does not answer in time is now reported as possibly done, not as done.

- 673c8c5: Narrowing the window while the keyboard is in the sidebar hands it to the sidebar button. Depending on the moment, it could be left on the page with nothing focused.
- 673c8c5: A switch or check box is no longer pressed back by mistake. A step that toggles one can say how it should stand (`value` "on" or "off"): it is read right before the press, and nothing is sent when it already stands that way. A switch that changes slowly is now read for about a second after the press, without pressing again, so the result says how it ended up. `UiSnapshotOptions` gains `offStates`, which asks a host to mark a switch that is off as `unchecked`.
- 673c8c5: **Changed default:** in the desktop control bar, a typed request is now offered the computer whatever words or language it uses. Before, only a request with certain English or Turkish words was; any other was answered without the computer, so "open the calculator" in another language could not be done.

  The model now decides whether a request needs the screen. Such a request does not wait for the computer helper: it starts when the model first uses the computer. A screen model chosen in settings does the screen steps of these requests too; with no choice made, the conversation's model does them. Its request to the provider is larger, since it now describes the computer. What asks before sending, deleting or paying, and what keeps input out of password fields, is unchanged.

  To keep the computer out of the control bar, turn computer use off in Settings.

- 673c8c5: **Changed default:** in the desktop control bar, a typed request that reads like a question about the screen is no longer limited to looking. Before, certain English or Turkish words offered only a look-only computer tool, so a request such as "read my draft and send it" could not act. The model now reads every typed request itself, in any language, and has the same computer tool for all of them. What asks before sending, deleting or paying is unchanged.
- 673c8c5: Whether a `computer_use` step is put to a person before it runs is now decided by what the model declares, in any language. `ui_act`, `ui_do`, `mouse_click`, `key` and `type_text` take the optional `commits` field that `ui_named` already had: true when the step sends, deletes or pays.

  - `commits: true` asks: for a control by ref, name or description, for a click at a point, for any key, and for typed text. Before, a control named in another language, a click at a point and Enter never asked.
  - `commits: false` does not ask, even where the control's name holds a word such as "Close" or "Delete", or the key is Delete or Ctrl+W.
  - In the desktop bar's shorthand, which cannot carry the field, the model is told to make a committing click or key as an ordinary `computer_use` call.
  - The CLI's approval screen reads a step with `commits` as it reads one without.
  - A step without `commits` is judged as before, by its key or by English and Turkish words in the control's name or the step's intent.

- 673c8c5: The record of what was done on the computer now names a password field only as "a secret field" when the system marks it as one, whatever the field is called. Until now that depended on its role or name containing an English word.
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

- 673c8c5: **Changed default:** in live voice with Full access, a press is asked about only when it would send (posting and sharing included), delete or pay. Signing a document, installing, granting access, signing out and changing credentials are no longer asked about there. The instructions the voice model gets name the three acts only, so they are shorter. There is no setting that brings the old list back. The safety check of the voice service and its card are unchanged.
- 673c8c5: When the safety check of live voice blocks an action and says what it was, the
  control bar now shows a card with the action and the reason. Approve sends one
  typed request that allows that action, and Namzu itself repeats nothing;
  Dismiss sends nothing. The card stays until you answer it, you ask for
  something else, the work moves on to another task or voice ends. Before, there
  was one line that went away and no way to say yes.
- 673c8c5: With Full access, live screen voice now puts dictated text into an editor that an app draws itself without asking first. The card "Insert into … without sending?" no longer comes there: nothing is sent, deleted or paid. A Terminal draft is still shown before it is written.
- 673c8c5: When live voice says its work is done, Namzu now accepts it: held keys and
  buttons come up, the control bar drops the name of the work and the session keeps
  listening. Before, it was told that the command does not exist.
- 673c8c5: Live voice no longer ends the session over words you typed that it has not had
  yet. Its request to hang up is turned down, the session goes on, and it can hang
  up again once it has them.
- 673c8c5: While live screen voice asks before a click that would send, delete or pay, or before clearing a whole field, a ring now marks the place on the shared screen that the question is about. It goes when the question goes, takes no clicks and is left out of the pictures the model sees.
- 673c8c5: Live screen voice on a Mac presses nothing into a password field. A click, a double click, a held button, a drag and a press by name are refused where a password field is at the point, also where the control found there only stands inside one. A drag does not let go on a password field: its button comes up where it went down. Where macOS does not answer the question about the point, the press goes out as before.
- 673c8c5: In live voice, a pause the model asks for is now shorter by the time that has
  already passed since its last key, click or typing for the same request, so
  steps follow each other sooner.
- 673c8c5: In live voice, text that is being typed when a safety check starts now waits for
  the check. If the check allows it, typing goes on where it stopped; if not, no
  more of it is typed. Before, it was thrown away whatever the check said.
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

## 0.8.109

### Patch Changes

- 5b6fc27: The model and effort menus now show what the account in use has, not what the previous or the usual sign-in had.

  - A conversation on a named account lists that account's models and reasoning levels, in the app and in the terminal. If that account cannot be read, the menu says so instead of showing the usual sign-in's list.
  - After a key or sign-in changes in the app, the stored model lists are read again, and open menus drop what they showed for the old account.

- 5b6fc27: A shortcut that steps to another conversation or tab is no longer lost when it is pressed just after the last one. With the tab strip hidden, the conversation you stepped to is on screen while the one before it is still closing, and a second step pressed in that moment did nothing. It now runs as soon as the close has finished.
- 5b6fc27: A model released after your version of Namzu is now described by what the service says about it, not by its name alone.

  - **OpenAI with an API key:** for a newer model (one Namzu has no price for, and either no window or a version from 5.6 on) it now reads OpenAI's model catalogue for that model's context window, compaction threshold and fast mode. That catalogue is served from `chatgpt.com`, so your API key is sent there as well as to `api.openai.com`, for those models only and only when you use OpenAI's own endpoint (never with `OPENAI_BASE_URL` or a custom base URL). If it does not answer, the model is treated as before, and `/fast` says Namzu does not know rather than that the model has no fast mode. The catalogue states no price multiple for fast mode, so none is shown.
  - **Anthropic:** the context window the service's model list states is now used before the built-in table, so a new model is no longer treated as a 200k one. A refusal of fast mode for a model Namzu knows nothing about says so.
  - **Terminal:** `/fast` no longer stays at "has not loaded yet" after a model list failed once. The command asks the list again.

  Prices of newer models stay "not known": no model list states them.

- 5b6fc27: On the first screen, an open model menu is no longer drawn over its own button for a moment when a bar, such as a lost engine connection, appears above it.
- 5b6fc27: Each step line in a conversation now says what happened to it. A step that failed, was stopped or was skipped keeps the words of the attempt ("Running a command", "Using tracker: delete board", "Searching the web for …") with one status word beside it, and only a finished step is told in the past. A search that simply found nothing is no longer marked as unfinished: its line says "no matches found" and its output carries the same note. A refused or declined step names what was refused on its line. A failed or stopped helper says so, a background command ended by a signal reads as failed, a background command says what its job is doing beside its command, and a step for a tool that does not exist names it and opens to what was asked.

  Screen, browser and file-sharing steps are worded in the tense of how they stand, connector steps name what they acted on, commands without a description get plain words for commits, pushes, skill scripts and the date, and a reopened conversation keeps these words, including a command's description and whether Stop ended it.

- Updated dependencies [5b6fc27]
- Updated dependencies [5b6fc27]
- Updated dependencies [5b6fc27]
  - @namzu/sdk@91.1.0

## 0.8.108

### Patch Changes

- b0c481d: - A browser tool you denied in your permission rules stays denied when more than one settings file has rules. Before, an allowed site could still be opened or pressed.
  - Moving a conversation to another project, or out of one, is no longer refused now and then.
  - After a project's folder is renamed, its conversations are listed under the new name at once.
- Updated dependencies [b0c481d]
- Updated dependencies [b0c481d]
- Updated dependencies [b0c481d]
  - @namzu/sdk@91.0.1

## 0.8.107

### Patch Changes

- c917475: A command's row now finishes when the command does. A program it left running, such as a server started with `&`, no longer keeps the row running until the time limit ends it as "Timed out", and a background task ends when its command ends. A command that starts with a long wait is no longer refused, and moves to the background at its time limit like any other.
- c917475: In the list of background work, a command that moved to the background now counts its time from when it started, not from when it moved. A command that reaches its time limit while eight other background commands are running now moves to the background too, instead of being stopped as timed out.
- c917475: A group of steps now says "Running" only while something in it still runs: once the last command ends and no subagent in it is working, it reads "Ran", also while the reply is still going on. A command that has run for ten seconds or longer shows its elapsed time in its row. A command that went to the background no longer says it "took" the time its call ran for.
- c917475: A workflow you stop before its first agent has started now shows as a stopped workflow, with its card and its end line. The terminal says Stopped. Before, it read as a workflow that could not be started.
- c917475: On macOS, `computer_use` now lists windows that are minimized or on another desktop, marked as such, and they can be named: `focus_window` takes a minimized window out of the Dock or goes to its desktop when the model asks for that window. Nothing else brings them forward. A window on another desktop cannot be reached while its application also has a window on this one; `focus_window` then says it did not come forward and moves nothing. New host method `listAwayWindows`, capability `awayWindows`, `WindowInfo.otherDesktop` and `A11yWindow.otherDesktop`. A window without a title is listed only when it is minimized, and seeing window titles needs Screen Recording.
- c917475: The Changes pane has a "Last reply" choice. It lists only the files the most recent reply edited, with only that reply's changes to them, also in a folder that is not a Git repository.
- c917475: Changes in a folder without Git now offers to create a repository. With nothing to list, it says what Git gives you and shows "Create git repository", which runs `git init` in that folder; the Git comparisons appear once it is done, and Git's own message is shown if it fails.
- c917475: Changes shows a changed picture instead of calling it a binary file. A PNG, JPEG, GIF, WebP, AVIF, BMP or ICO that was changed shows the old picture beside the new one, a deleted one shows the old picture beside "No image", and a new one shows the picture alone. A picture over 4 MB a side, or 5.5 MB for both, says that it is too large to show.
- c917475: Select words in a reply and press Comment to write a note on them. Each commented passage is marked and numbered in the reply and listed in the message box, so you can gather several and send them all in one message. A mark or its chip opens the note again to change or delete it.
- c917475: The checkboxes in the commit and pull request dialogs have the same colour as the app's other checkboxes.
- c917475: Right-clicking a file or folder in the Files tree now opens a menu: Add to message, the ways of opening it, and copying its path. Add to message puts the same `@` name in the message box that picking the file from the `@` list does, and keeps what you have typed. The menu of a file link in a reply offers Add to message too. Shift+F10 or the context-menu key opens both menus from the keyboard.
- c917475: A permission notification now says what is asked, and can be answered from where it shows. It names the command, file or address ("Allow Namzu to run pnpm test?") and, on macOS and Windows, carries Allow once and Deny. Both answer the same card the window shows; a press on a request that is already answered does nothing.

  The buttons are there only when the line says the whole request and one yes covers one step. A request with no buttons is answered on its card: a command that is long, deletes, runs in another folder or has spacing a line cannot show, anything Namzu asks about every time, a connector, browser or computer action, a message, a setting change, a workflow, a plan and a question. A question notification now shows the question.

  While the screen is locked a notification names no command, file or question and has no buttons, and one already showing is replaced by one that says neither. Allow once pressed after the notification has left the screen, or while the agent is using your computer, opens the card instead of answering it.

  To keep commands, file names and questions out of notifications altogether, set Settings, Notifications, Permission requests and Questions to Badge only or Off.

- c917475: Settings > Appearance > Accessibility has a new "Zoom" menu that makes the whole app larger or smaller, from 50% to 200%. The View menu's zoom keys change the same value, and it is now kept across restarts. The embedded browser and extension pages stay in their place when the app is zoomed.
- c917475: Archiving a conversation whose project had not listed it yet now returns keyboard focus to its row when the archive asks for confirmation or is refused.
- c917475: Settings > Appearance > Accessibility has a new "Contrast" choice. "Increased" draws borders and hairlines more strongly and makes quiet text easier to read. The default, "System", now also follows your device when it asks for more contrast; on a device that does not ask, nothing looks different.
- c917475: A new conversation in a Git project can work in a Git worktree of its own. Switch "Worktree" on beside the branch under the message box and, if it should not start from the branch checked out, pick another; picking one switches nothing in the project folder. The first message makes the worktree, and when it cannot be made nothing is sent and the message stays in the box. That conversation's files, changes, branch, pull request, @ mentions and terminals are then the worktree's, its header and row show that it has one, and a worktree that was removed can be restored. The switch is remembered per project.

  Also fixed: a conversation whose engine restarted before its first message can be archived and deleted again, and the file tree of a worktree leaves out what the repository's `info/exclude` names.

- c917475: Archived conversations can now be deleted together. In the sidebar's archived view, select several and press "Delete", or press "Delete all" beside the heading. Namzu first says how many go and that it cannot be undone. Conversations that are not archived stay, and files in your projects are not touched.
- c917475: Settings > Capabilities > Web and browser has a new "Browsing data" row. It deletes the cookies and site data, the cached files, or both, of Namzu's built-in browser, after saying how many sites have cookies and how large the cache is. Downloaded files, open tabs, conversations, project files and your other browsers are left alone, and so is whatever Namzu is browsing with at that moment.
- c917475: Changing where you are writing no longer loses or splits what you had typed. The words and attachments in the box now move together or not at all: if the box you are moving to cannot be read, or the two together are over the 50,000 character or attachment limits, both stay as they were and Namzu says why. A file that is still being added goes with its message, and two comments on the same lines are both kept when two boxes are joined.
- c917475: A saved reasoning level is no longer cleared when the model's levels could not be read. Opening the model menu asks for them again.
- c917475: Enter pressed while an empty new conversation is still getting ready now keeps the message and sends it once, when ready. Before, the app asked you to press Enter again. If switching the engine fails while a message waits, the message stays in the box instead of going by the earlier engine.
- c917475: Two choices about sending from the message box.

  Settings, General, "Messages during a reply": sending while a reply runs adds the message to that reply (the default) or queues it for after. Ctrl+Enter (Cmd+Enter on a Mac) does the other once; with "Queue for later" chosen, Tab still queues.

  Settings, Keyboard, "Send with": Enter (as before), Ctrl+Enter for messages of several lines only, or Ctrl+Enter for every message, Cmd on a Mac. Where Enter no longer sends a message by itself it adds a line, and the key that does the other once during a reply becomes Ctrl+Shift+Enter. A Send message key of your own stays in force until you choose here.

- c917475: On a Mac the menus show each shortcut in their shortcut column instead of inside the item's name. File now has New window (Cmd+Option+N) and Close window (Cmd+Shift+W, or Cmd+W when nothing else is left to close); the Cmd+W item is named for what it closes, and Next tab and Previous tab show only when there is another tab. New window and Close window are also in the command palette and in the header menu on Windows and Linux (Ctrl+Alt+N, Ctrl+Shift+W). Back and Forward show their shortcuts too. The Add menu of the message box writes its shortcut like other menus do.
- c917475: Text in a PDF can be selected and copied, a password-protected PDF opens after its password is typed, and Find (Cmd/Ctrl+F) works in PDF, Word, slide and sheet previews.
- c917475: Replies now show formulas and diagrams.

  - A formula written between `$…$`, `$$…$$`, `\(…\)`, `\[…\]` or in a `math` code block is typeset. Prices, shell variables and code stay as written. A formula that is still being written, or that cannot be read, is shown as its source.
  - A `mermaid` code block is drawn as a diagram, with buttons to see its source and to enlarge it. A diagram that cannot be drawn is shown as its source with a short note.
  - Copying a selection gives a formula's source and a diagram's words. Copying a whole reply keeps the formulas and diagram code as they were written.
  - Nothing is loaded from the network, and a formula or diagram cannot add a link or a script. The code for each is loaded only when a reply first needs it. The installer grows by about 1 MB.

- c917475: The file panel can show who last changed each line: "Git blame" in the file menu, or "Enable Git blame" in the search window, adds the author beside each line and the commit of the selected line above the file. It is off until turned on. The CLI's desktop host gains a `namzu/project/blame` method that the app uses for this; with an older CLI the app says it could not load the history.
- c917475: A background command's or workflow's report that waited behind a queued message now arrives when that message is dropped or removed, instead of after your next message.
- c917475: With the keyboard you now also see where you are on a disclosure heading and on "Find installed fonts", and Tab no longer stops on the product mark.
- c917475: The app no longer writes a possible-memory-leak warning to its log in normal use. Nothing was leaking: the window listens for engine events in more places than the default limit allows.
- c917475: A long task handed to a delegated agent now has its history summarised, so it no longer ends in an error at the model's limit. When a fallback model takes over a reply, the context meter and the summary now use that model's window.
- c917475: A ZIP file in the file panel opens as a tree of what it holds, and a text file, picture or PDF inside it can be looked at without unpacking the archive. Password-protected, damaged and oversized archives say why they are not shown.
- 9e90832: A conversation you move to another project is no longer listed again in the old one when that project's list was being read at the moment of the move.
- c917475: Jupyter notebooks (`.ipynb`) open as cells with their outputs instead of as raw JSON, with a Source view beside it. Nothing in a notebook runs, and HTML output is shown with scripts and outside addresses removed. Notebooks up to 10 MB open.
- c917475: Settings > Notifications > "Notification sound" offers more: on macOS six of the system's sounds, and on macOS and Windows "Choose custom sound…" for an MP3, WAV, FLAC or Ogg file under 30 seconds and 10 MB. A sound is played as you choose it and by the notifications after. On macOS a chosen file is also copied into your Library/Sounds folder, where the system looks for it. The default stays the system's sound.
- c917475: On Windows, when notifications are turned off for Namzu or for every app, Settings > Notifications now says so, offers "Open Windows Settings", and holds the banner and sound choices until they are on again. macOS does not let Namzu read this, so nothing changes there.
- c917475: One look across the app, and two fixes.

  - The main button of a view is now the same green everywhere (New project, New task, Add, Try in a conversation, Take over). Buttons that repeat in a list or sit beside it are soft.
  - One switch and one field height. Drop-downs open the app's own list instead of the system's.
  - Approval cards and notices use the reading size of the rest of the app, and the Settings window has the surface and corners of the other dialogs.
  - Several notices are shorter, and pinning a conversation no longer shows one.
  - A waiting message you are editing is no longer sent with its old text when the reply ends. The queue waits until the editor closes. If the editor goes away with words you have not saved (another conversation, a moved or reloaded window), the queue pauses; switching back keeps what you typed.
  - After Pin, Unpin or Archive from a conversation's menu, keyboard focus stays on the row or moves to the next one.

- c917475: With both VS Code and Cursor installed, Settings > General > Conversations now has "Open files in" to choose which one "Open in" uses. The row is not shown when there is only one editor, and nothing changes until you choose.
- c917475: Cmd-click (Ctrl-click on Windows and Linux) a conversation in the sidebar to open it in a new window, and Alt-click it to open it on the right of the split, making the split if there is none. A conversation already in a window or in front of a pane is brought forward instead. While rows are selected, these clicks still add and remove rows from the selection, and Shift-click still starts one; to start a selection with Cmd or Ctrl, use Shift now.
- c917475: When every waiting message is paused, the line above them says so once and the rows no longer repeat it. The message box, its hint and the send button now name the same key for holding a message until the reply ends, including a key you chose yourself.
- c917475: You can now push and open a pull request from the app. The commit dialog, which used to say it
  would not push, has "Push" and "Commit and push" beside "Commit" and says which remote and branch a
  push goes to; "Create PR" beside "Commit changes" opens a dialog that creates the pull request, as
  a draft unless you choose otherwise. Nothing leaves your computer until you press a button that
  says so: there is no automatic push, a push is never forced and never skips your hooks, and a
  refusal from git or `gh` is shown as it was said, with your commit kept. A title or description you
  leave blank is written by the small model from the branch's commits and changes. Settings has two
  new rows under Projects, Git: your own instructions for written commit messages, and whether the
  draft button leads. Creating a pull request needs the GitHub command line tool (`gh`), signed in.
- c917475: A turn, an answer in a side conversation or a Pal chat, or the side panel that cannot be drawn no longer blanks the whole window. A short notice with Try again stands in its place, the rest keeps working, and the log records the type of the error.
- c917475: In a reply, more space now follows a list or a table, and stands on both sides of a divider line, than parts two paragraphs. A reply that begins or ends with a quote, a spaced-out list or a footnote no longer gets extra air above or below it.
- c917475: A code block in a reply is now a compact box on a light ground with smaller corners: it has no empty row above the code, is only as wide as its code (at least 318 px or the whole line), and its wrap and copy buttons stay in view while a tall block scrolls. The language name stays, at the top end of the code.
- c917475: With nothing beside the conversation, its text column is now wider on a narrow window: 28 px from each edge instead of 42 to 58. With a side panel, a side chat, the computer's screen or a Pal's profile beside it, it stays close to what it was: 38 px up to a 560 px pane and 54 px from 600 px.
- c917475: In a reply, pressing a footnote number now takes you to its note, and the arrow after the note takes you back. Before, the numbers did nothing.
- c917475: Words written as code now sit on a ground that can be seen, also in the light window, and are set a little larger. Inline code in a reply no longer follows the code size setting, which still sets code blocks and diffs.
- c917475: Quote bars, divider lines and table lines in a reply can now be seen, also in dark mode. A quote's bar is thicker and set in a little, and a divider stops just short of both ends.
- c917475: Links in a reply now have a faint underline that becomes solid under the pointer or with the keyboard on them. The second, dotted line that appeared under a hovered link is gone.
- c917475: Lists in a reply line up: each level is set in as far as the first, a task's box stands where a bullet would, a numbered list with three or more digits is set in far enough that no number covers the words, and done tasks and struck words are grey with a line through them.
- c917475: A finished reply now offers to run a one-line shell command from its code box, on macOS and Linux, in a conversation that can open a terminal. Pressing it opens the terminal pane, starts a new shell for the command and runs it there. Nothing runs without the press, and a block of several lines, a comment or a line with unseen characters offers no run. If a delegated thread open beside the conversation leaves the terminal no room, its panel closes and keeps what was typed in it.
- c917475: While a reply is being written, an unfinished code block now grows a whole line at a time and has no wrap or copy button until it is closed. The check after copying a code block stands for 1.2 seconds instead of 2.
- c917475: Tables in a reply now wrap long sentences instead of running off to the side. The button that opens a table large appears only when the table does not fit, the buttons sit over its top corner so no empty row is left under it, the header is bolder, and the large view is titled after the heading above the table. Plans and documents keep the button on every table.
- c917475: Settings > Appearance shows a "Reset to default" button beside its title when something on the page differs from how Namzu ships. It puts back the fonts, sizes, widths, code themes, zoom, motion, contrast and the other choices on that page. Light or dark mode stays as you set it.
- c917475: A conversation now says which instructions or memory files were only partly read, and how much was left out, with its first reply.
- c917475: The search window finds files of the open project: by name, and by the text inside them. New All, Files and Text choices sit above the results, and Tab moves between them while a project's files can be searched. A text result opens the file at its line. Files over 2 MB, files that are not text and documents such as PDFs are not searched by their text.
- c917475: In a narrow window, section names in Settings (such as Computer use) stay on one line.
- c917475: A closed sidebar now takes no room. The narrow strip of icons that stood in its place is gone, in wide and narrow windows alike.

  To look at a closed sidebar without docking it, rest the pointer at the window's left edge or on the sidebar button: it comes over the page and leaves when the pointer goes on, on Escape, or when you open something. The button and its keys dock it as before, and in a narrow window open it as a drawer. Everything the strip held is in the sidebar, including the settings, extension, update and Computer Use buttons; the sidebar button carries a dot when an update, a conversation or a scheduled task wants you.

- c917475: The sidebar is simpler to read and to work with.

  - Pinned conversations are now a list of their own above Projects, whatever the grouping. It follows the Show choice and is not there while the archive is shown.
  - One button on the Recents heading holds everything about the list: Show (All, Needs you, Running, Archived), Group by and Sort by. It replaces the "All" word button and the separate archive button. Grouping and sorting apply to the archive too.
  - Sorting has no direction to pick any more: dates read newest first and names A to Z. A direction you had chosen before is not kept.
  - "Reset to defaults" appears only when something differs from the defaults, and resets the Show choice too.
  - An empty filtered list has a "Show all" button.
  - Projects, Scheduled and Plugins scroll with the lists, and the top edge fades once you scroll. New conversation and Search stay in place.
  - Pointing at a conversation shows a "More options" button with its full menu (rename, fork, delete and the rest) beside Archive. Pin and Unpin are in that menu.
  - The notice after archiving now says where the archive is.
  - With several conversations selected, Escape in an open menu closes the menu and keeps the selection.

- c917475: With more than one audio output, Settings > Desktop > Voice now has a "Speaker" menu under Microphone: replies read aloud play through the one you choose. The default is your system's output, as before.
- c917475: While a reply runs, a line above the message box shows which step of the plan it is on, with a ring for the steps done, and the lines its edits have added and removed so far. It steps aside while a question or an approval waits for you, and goes when the reply ends.
- c917475: Pressing Esc or Stop before a reply has said or done anything now puts your message and its files back in the message box, and takes it out of the conversation. It only does so when the box is empty; once a word or an action has appeared, or you have started typing, Stop works as before. If the message cannot be taken back, the app says so and leaves it where it is.

  The engine host has a new method for this, `namzu/conversations/take-back`, which removes the last message of a conversation from what the model is shown. An app talking to an older engine keeps the old Stop behaviour.

- c917475: The sidebar, Back and Forward buttons at the top left no longer move when the sidebar is shown or hidden. They now start the title bar, after the window buttons on a Mac, and the Namzu name follows them. In full screen on a Mac, where there are no window buttons, they move to the left edge. They also stay clear of the window buttons when the page is zoomed out. In the narrow rail, New conversation now sits under the title bar on every platform.

  Keyboard focus now shows on switches, text fields, drop-downs and checkboxes, as a stronger tint of the control or of its line, with no outline around it. The new tint is for the keyboard only.

- c917475: Typing in a conversation with nothing selected now writes in the message box: the box takes the keys, including the first letter. This is on by default. To have keys ignored as before, turn off Settings > Keyboard > Message box > "Type anywhere to write a message".
- c917475: Settings > Desktop > Updates has a new switch, "Update when the computer is idle", off by default. When on, a downloaded update restarts Namzu after an hour without use. It waits for everything "Restart to update" waits for and also while a message is unsent or waiting, or a browser download or a model download is running; it is called off if you come back while it is being prepared, and after a restart that fails it waits until you have used the computer again.
- c917475: On a model whose window is over 432,000 tokens, a conversation with no summary size chosen is now summarised near 367,000 tokens. The context panel measures against a 400,000-token window, and the summary size menu shows **Auto (400K)** as recommended. Pick **1M** there to keep summarising near the end of the model's window.
- c917475: While you edit a waiting message, Resume and the other messages' Edit wait until you save or cancel, so an unsaved correction is no longer lost. In a short window or a stacked split, a tall question or approval card now scrolls inside the pane, so its heading and close button stay in reach.
- c917475: A picture waiting in the message box can be drawn on before you send it: open it and press Annotate image for a pen, lines, arrows, rectangles, ellipses, text and numbered comments, with undo and redo. Save puts the marked copy in the picture's place, and the comments are sent with it as text. Closing with unsaved marks asks first. Pictures already sent can't be changed.
- c917475: The words beside "Allow all file edits" no longer say that Edit automatically moves files without asking. It now asks before an `mv`.
- c917475: A failed reply now stands apart with a small warning mark, and the one action that gets past it (Retry, Try again, Switch model, Sign in, Open model settings or Continue without this reply) is a button with words. Copy, Details and the other actions stay icons.
- c917475: A file of the project folder that you opened in the Browser pane before the conversation started in a worktree is no longer readable by Namzu. The tab stays open for you; Namzu is told that the address is not open to it.
- c917475: **Changed default:** with a ChatGPT sign-in, a GPT model is now asked for the answer length the account's model list gives for it (`text.verbosity`), which for most listed models is `low`. Replies, including the summaries that shorten a long conversation, are shorter than before. There is no setting for the old length.

  Nothing changes with an API key, on Chat Completions, or for a model whose list entry names no answer length or has not been read. A request that asks for a JSON answer keeps its format. If the service refuses the field, it is dropped for that account and model and the reply completes.

- c917475: With a ChatGPT sign-in, picking Ultra now works. The service is sent the level the account's model list names for Ultra, or else the highest level the model lists below it (`max` where it has it), and Ultra is still what you see. Ultra does not turn hypermode on.

  A model whose list entry has a level Namzu does not know now offers all the levels it does know, instead of no effort menu at all.

- c917475: A hook that runs in the background (`async: true`) can now tell the model something: what it returns as `additionalContext` (or prints, on the events where plain output is context) goes with the next request of the running turn, or with your next message if the turn is over. It still cannot block anything. Hooks can also run when a reply is stopped (`turn_interrupt`, or `Interrupt`) and before and after each request to the model (`pre_llm_call` / `PreModelRequest`, `post_llm_call` / `PostModelRequest`). These three only report: their answer changes nothing. They receive `model`, and the request events also `iteration`; after a request the input has `status` (`completed`, `failed` or `cancelled`), `error` for a failed one and `token_usage` for a completed one. A stop waits at most one second for an interrupt hook, or its `timeoutMs` up to three. A headless run ended by a signal leaves without running it.

  For code that embeds the engine: `PluginHookContext` gains `model`, `requestStatus` and `addContextLater`, a `post_llm_call` hook definition may set `failedRequests: true` to also hear of requests that failed or were cancelled, and `PluginLifecycleManager` gains `addLateHookContext` and `takeLateHookContext`. A stop sent with the agent protocol's `session/cancel` now runs `turn_interrupt` hooks, as a stop in the terminal does.

- c917475: `computer_use` can act on a control it has not read yet. A new action, `ui_named {role, name, action, value, commits}`, names a control by its role and whole name; it is looked up on the screen when the step runs, with a short wait for it to appear, so one batch can open a menu, choose, fill in a dialog and press. Two controls that fit, or none, stop the batch and say so. A step the model marks as sending, deleting or paying is not run on a control it has not been shown, and a press that answers a dialog holding only words and buttons is not run before the model has been shown what the dialog says; after such a named press, ENTER is held back the same way.

  `set_value` on a drop-down list now chooses the entry with that name in one step: it opens the list, presses the entry and reads the choice back. On macOS, sheets and dialog windows carry the `modal` state.

- c917475: A reply during which a background command finished is no longer followed by a second, empty reply that fails with "This reply could not finish."
- c917475: What a reply calls after it asks you a question no longer runs. Before, an edit or a command the model had planned in the same reply ran as soon as you answered, whatever you said.

  **Changed default.** When a reply calls `ask_user_question`, every call after it in that reply is answered with a skipped result (`tool_completed` with `skipped: true`, not an error) that says to decide again with the answer. No `pre_tool_use` hook runs for a skipped call and nobody is asked to approve it, so it is also absent from the review request. Calls before the question run as before, and the same holds for a batch resumed after a restart. A question whose own input is refused holds nothing back. A held call does not count as work done for the completion check, and the terminal draws a skipped call as one that did not run, outside its counted groups. There is no setting for the old order: the model makes the call again when it still wants it.

- c917475: A second request that waited behind one you had been notified about is now notified too once the first is answered, even where the first notification was taken down because you had opened its conversation.
- c917475: One press now stops all of a conversation's running work: "Stop all" appears in the Background tasks header while background commands run (monitors and workflow runs keep their own Stop), beside the "subagents working" chip above the message box, and under the Threads list while threads run. Each one is stopped the same way its own Stop button stops it, and other conversations keep running.
- c917475: One tooltip everywhere: a dark bubble with 13 px text, also for the hints that used to be drawn by the system (button names, cut-off titles, reasons). Long menus and popup lists fade on the side that has more to scroll to. In the conversation menu Archive is no longer red, since it can be undone, and the entries are in three groups instead of six. Notices appear at the bottom right, 360 px wide, and plain ones stay for 6 seconds instead of 4.
- c917475: **Changed default:** on a GPT model of OpenAI, with an API key or a ChatGPT sign-in, a long conversation is now compacted by the service itself, automatically and when you ask with `/compact`, instead of being replaced by a summary written from it. What stays is the service's own compacted state, what you wrote (the newest 64,000 tokens), and the loaded skills and files that are put back after any compaction. The model's earlier replies and tool results are no longer kept word for word beside it, so `keepRecentMessages` and `keepRecentTokens` do not apply to such a pass. The full history stays in the session log.

  - To keep the old behaviour, set `compaction.modelSummary: false`. Then no model is called to summarise, on OpenAI or elsewhere.
  - A summary is still written the old way when you give `/compact` instructions, when a `pre_compact` hook asks for something to be kept, when part of the conversation is chosen to be summarised, or when the service refuses the request.
  - The state can only be read by the sign-in that made it. Move the conversation to another provider or sign-in and it is sent a text summary of the working state instead.
  - Rewinding or branching to a message from before such a compaction brings the conversation back as it was before it.
  - Only models sent on the Responses API are compacted this way. A compatible endpoint and a model on Chat Completions behave as before.

  For SDK hosts: a provider offers this with the new optional `LLMProvider.compactsHistoryFor(params)`. It is then sent `ChatCompletionParams.compactHistory`, answers with `StreamChunk.compaction`, and receives the state back on the summary message as `SystemMessage.source.compaction` (the new `ServerCompaction` type). A provider that does not implement it is unaffected.

- c917475: In the browser pane, right-clicking a picture offers "Add image to chat", a page on this computer offers "Inspect", a tab's menu offers "Duplicate tab", and the mouse's back and forward side buttons move the page.
- c917475: **What breaks in the SDK types:** `BrowserActActionName` has a new member, `drag`, `BrowserActAction` has a new member for it, and the `click` member gains `button` and `coordinate`. Code that switches over every member needs the new case.

  The agent can now drag from one place to another, right-click, and click at a point of the latest screenshot, in the engine's own browser and in the Desktop's browser pane. The same site permissions, questions and password rules hold as for an ordinary click. For hosts that implement `BrowserHost` themselves: set the new `capabilities.pointer` to be offered these; a host that does not set it is never sent them. The SDK also exports `fitScreenshot`, which fits a picture to the size a model reads.

  In the Desktop's browser pane, a screenshot of one of the agent's tabs is no longer cut short once the page has been scrolled.

- c917475: **What breaks in the SDK types:** `BrowserObserveActionName` has a new member, `resize`, and `BrowserObserveAction` has a new member for it. Code that switches over every member needs the new case.

  The agent can now look at a page at phone or tablet size, or a size of its own, and as light or dark, with `browser` `action: "resize"`. It holds for that tab across reloads until set back, and only the agent's own tabs are resized, never one you opened. In the Desktop's browser pane the size shows beside the address, and pressing it puts the page back to the pane's size. For hosts that implement `BrowserHost` themselves: set the new `capabilities.viewport` to be offered it.

- c917475: Namzu can see and use the page you have open in the Browser pane: ask about "this page", or say what to do on it, without giving its address. Before it reads or uses a site nobody listed it asks, with Allow once, Always allow and Deny; sites chosen with Always allow are listed in Settings, Capabilities, where each can be removed. Before it sends a form, deletes or pays it asks again, every time, Full access included. Password, one-time code and card fields stay hidden and are never typed into. If you press or type on a page after Namzu read it, it reads it again before doing anything. New tabs Namzu opens keep the sign-ins you have in the pane. A tab being used carries Namzu's mark.

  The question before an act on a page says what will happen, on which site, to which button or field and with what. A page you typed into is not reloaded, replaced or closed by Namzu, and a choice you make in a list is kept. A field that was a password field stays hidden after "show password", card fields are hidden on Namzu's own tabs too, and in a narrow conversation the three answers stay on one row. Where what would be sent changed while you were being asked, nothing is sent.

- c917475: The model can choose a file in an Open or Save window by its path, in one step: `computer_use` offers `pick_file {path, window_id}` where the host can (`uiPickFile`, capability `filePanel`; macOS today). It works in a batch, waiting briefly for the window a step before it opens. Through `uiPickFile` the macOS picker takes only a panel it knows by its identifiers, keeps to it, opens a folder's own contents and never a same-named file beside the folder, and presses nothing when a field does not read back the path or the window cannot be read. The result (`UiPickFileResult`) says when there was no panel (`noPanel`), and is otherwise reported as sent, not verified.
- c917475: A tab or window that opens because Namzu pressed something on your page is now one of Namzu's tabs, which it can read and close. It used to count as yours and stayed behind. The site rules hold for it as for Namzu’s other tabs: a window the page opens by script for a site that was not allowed can stay empty. One that opens after you pressed or typed on the page yourself is still yours.
- c917475: With a model that writes programs to use its tools, each call shows as its own row and asks for permission as usual; the program's own row reads "Ran code".
- c917475: The Python row in Settings, for a copy of the app that does not carry its own Python, now shows a download's progress or why it failed, and no longer says Python comes with the app or advises reinstalling. It also finds a Python the engine would use: one whose program is a link inside its folder, or one in an installed copy of the app. A copy that carries its own Python reads as before. The result of a Check is shown only for the files it ran on, in every copy.
- c917475: Dialogs and buttons now look one way. Every dialog, the search window and the shortcuts sheet use the same raised surface and the same 16 px corners. Cancel and other plain buttons are a soft fill instead of an outline, and Delete and Remove are a soft red with red words instead of solid red. A greyed-out button that has a reason now shows it when you point at it; it still cannot be pressed.
- c917475: A message sent while the model is thinking or writing is now read at once. Before, it waited until the reply had ended.

  **Changed default.** A host that gives `query` / `drainQuery` a `waitForOperator` now has the model request in progress ended when it resolves, and the model asked again with the message after what was whole of the reply: text the model had moved on from and tool calls it had closed, which run as usual. The text being written, an unfinished thought and a half-written tool call are left out of the conversation the model reads, although their events were already sent. The turn is not cancelled and the message is delivered once. Pass `interruptReplyForOperator: false` to keep the earlier behaviour.

  Some requests are still let finish: one that is already ending, one in which a tool run by the provider itself has started, one that has closed a tool call whose driver has neither handed over what goes back with it nor said the call stands alone (`toolCallEnd.standsAlone`, a new optional field), one under `costLimitUsd` on a route with no rate (its cost arrives only with the finished request), the last request `maxIterations` allows, and the closing request of a turn that reached a limit. A terminal tool that was whole when the request ended does not end the turn over the message. Messages delivered together are no longer marked as cutting each other short. Running tool calls, open questions and approvals, compaction, sub-agents, and messages with attached images or documents behave as before.

  A host's `waitForOperator` must resolve for the person's own input only. Usage of an ended request that the provider never reported is estimated (`TurnRecorder.accumulateUsage` takes `{ estimated: true }`, which leaves the cost out where there is no rate for it; `TurnRecorder.canPrice` says whether there is one). The new optional `UserMessage.duringReply` marks a message that was read this way, so the message before it is not marked as interrupted.

  In the terminal interface, its Pal conversations included, and in `namzu acp` this is how a plain send during a reply now works; the terminal has no setting for the old timing. Queueing (Tab) and send-now are unchanged. A `/loop` prompt that arrives during a reply does not end it.

- c917475: In the desktop app Namzu can read the end of the shell tab you have open, so you can ask it about an error without copying it over. It reads the tab you last had in front for the folder the conversation works in (its worktree when it has one), never a sign-in tab, another engine's tab or another project's, and it can only read: nothing is typed or run in your terminal. What looks like a key, token or password is cut out before the model sees it; text you select yourself is added as it is. In the transcript the read shows as "Read terminal", not as a command that was run. Conversations of Pals and computer sessions do not have it. Both the app and the engine need this version.
- c917475: A program in the local sandbox can no longer write `.git`, `.agents`, `.namzu` or `.aws`. This applies to the macOS sandbox and to Linux with `bwrap`, at the top of the working folder and of every added folder, and to the git folder a `.git` file points to. Every other write in those folders works as before, and reading is unchanged. Nothing changes with the sandbox off (the CLI's default), on Windows, or on a Linux machine without `bwrap`, where the sandbox does not confine files.

  What stops working with the sandbox on:

  - A sandboxed command that changes the repository, such as `git add`, `git commit`, `git checkout <branch>`, `git stash` or `git config`, now fails. The model is told why and can ask to run that one command outside the sandbox, which you approve each time. Where nobody can be asked (`namzu exec` without approval, a scheduled run) it stays refused.
  - A tool or install script that writes these folders (a hook installer, a skill script that writes beside itself) fails the same way. A completion gate that does so fails.
  - On macOS such a folder also cannot be created where none exists, so `git init` at the top of a project needs the same approval. On Linux a folder that does not exist yet can still be created.

  A linked worktree given with `linkedWorktreesOf` (a conversation's own worktree) still commits inside the sandbox; its hooks and configuration stay read-only.

  To keep one of these folders writable, name it as an added folder by its full path: `additionalDirectories` in the CLI's configuration, or `SandboxCreateConfig.additionalDirectories` in the SDK.

- c917475: Find (Cmd+F, or Ctrl+F) now searches the pane you are in. In Changes it looks through every changed file, including files you have not opened yet, shows "2 of 5" and takes you to each match. In a file it does the same, and while editing you can also replace one match or all of them. Ctrl+G in a file goes to a line, or a line and column. "Find in changes" is also in the Changes menu.
- c917475: See what auto mode is checking, and why it stopped a call.

  While the check judges a call, the terminal's working line and the app's status say `Reviewing
<command or path>`, or the tool's name when the call has neither. A call auto mode kept from running now says why on its own line, without the
  directions written for the model; the app names whether auto mode blocked it or could not check it.

  `@namzu/sdk` adds the live-only `tool_auto_review` session event (a new member of `SessionEvent`, so
  an exhaustive switch over it needs a case), the `auto_review` ACP session update,
  `ResumeContext.onAutoReview` and `autoReviewRefusalLine`. The `note` of a refused call's facts is now
  that short line for auto mode's refusals.

- c917475: The question asked before a risky setting changes now names the setting and the new choice, and its button says what it does. The button is red only when the change lets more run or takes a safeguard away.
- c917475: A settings editor no longer closes over text that was not saved. The output style and the commit and pull request text editors closed the moment Save was pressed, and the instructions editor closed where the file had changed in the meantime; each now stays open with what you typed and says why. A changed instructions file is never written over from the editor: cancel and edit again to start from the newer text.
- c917475: Escape no longer throws away what you typed in Settings. Closing Settings saves the field you were in, and stays open when that save is refused or asks you to confirm it. A dialog or a form with unsaved typing asks before Escape, the close button or a click outside discards it, in Project settings too.
- c917475: When a setting cannot be saved, the reason is now written under the row you changed instead of at the top of the page.
- c917475: A setting that a project's config file decides now says which project that is.
- c917475: In a narrow window, where the settings list shows icons only, pointing at an icon now says which page it opens.
- c917475: A project is edited in one place. "Edit" on a project opens Project settings, which now uses the frame and rows of the app's Settings and has a close button; renaming there renames the folder Namzu made, as before. "Restart engine" shows in a project's menu only when its engine failed to start or was lost. Settings search moved above the sections and takes the keyboard: the arrows move through the results, Enter opens one, Escape clears. The "Plugins" entry in Settings opens the Plugins page itself; hooks and plugin settings are under "Plugin settings" in that page's menu.
- c917475: Settings explain each row in one sentence that is always in view: the info buttons are gone. A drop-down now shows the chosen value by its name and marks the default one inside the list, with the meaning of each choice under it. "Model for new conversations" is one control whose first choice is "Last picked". The three keep-awake switches have clearer names: "Keep awake while Namzu is open", "Keep awake while Namzu works" and "Keep awake on battery". Many engine settings, in Desktop and in the terminal app, have shorter descriptions.
- c917475: Settings pages with rows that can only be set in your config file now have an "Open config file" button that shows the file in its folder, creating it if there is none. The rows no longer print the file's path; it is the button's tooltip.
- c917475: "Reset all shortcuts" asks before it puts every shortcut back to its default.
- c917475: Settings rows have a little more room: 12px above and below each row instead of 9px.
- c917475: Settings search now finds a setting by the name of one of its choices, and finds the connectors, plugins and skills you added: a result opens them on the Plugins page. The letters that matched are highlighted.
- c917475: Settings, Appearance has a new Spell check switch. It is on by default, as before; turning it off removes the underlines and spelling suggestions in every window.
- c917475: The desktop settings no longer show settings that only the terminal app reads: the offer to keep a finished task as a skill, its step count, the typed-message history, the removal of old conversations, and the Namzu network group. Saved values are kept, and the terminal settings and the config file still change them. The check-your-work and dynamic-workflows rows no longer say they are for the terminal app, because they work in the desktop app too.
- c917475: The keyboard shortcuts sheet lists, under Split view, the two clicks on a conversation in the sidebar: Alt-click opens it in a split, and Cmd-click (Ctrl-click on Windows and Linux) opens it in a new window.
- c917475: In a narrow window on a touch screen, the shut sidebar drawer no longer lets the keyboard or a screen reader reach the buttons on its conversation rows.
- c917475: When the Browser pane cannot be used and Namzu opens its own browser, the question about a site is the ordinary one for that browser. An "Always allow" you chose for a site in the pane no longer answers it.
- c917475: In a narrow side-by-side split with the sidebar closed and conversation tabs shown, the left side no longer cuts off the buttons at the end of its header. Where there is not room for them beside the tabs, Session, Terminal, Changes, Browser and Files move into View options.
- c917475: Select text in a terminal tab and "Add to message" puts it in the message box as an excerpt named after the tab. When a worktree is removed while a terminal is still open in it, the terminal now says so and offers to open a new one once the worktree is back.
- c917475: A conversation now says where the model or the thinking effort changed. A line above the message names the old and the new one, and it is still there after the conversation is opened again.
- c917475: What you type in the file panel now saves itself when you pause, and the editor stays open where you were. A file that changed on disk in the meantime is never written over: the editor shows the conflict and stops saving that file until you choose. To save only when you say so, turn off Auto save in the file panel's "More options" menu.
- c917475: A new "Transcript view" setting chooses how much of the work a conversation shows: answers only, commands (the default) or everything, with Control+O on a Mac and a command palette entry to go through them. In the default view a finished thought no longer has a row of its own and no longer splits the steps around it; choose "Everything" to read thoughts and see output open. A command read back from history now says its output was not saved instead of "(No output)".
- c917475: Namzu now trusts the certificate authorities your computer trusts, beside the ones Node ships with, in the terminal and in the app's engine. On a company network that inspects encrypted traffic, where the browser connected and Namzu reported an untrusted certificate, it now connects with nothing set.

  This needs Node 22.19 or later (24.5 or later on the 24 line). On an older Node nothing changes, and `NODE_EXTRA_CA_CERTS` works as before. `namzu doctor` says which certificate sources are in use.

  No connection that worked before is refused. What changes is that a server whose certificate only your computer's store vouches for is now accepted. To keep the old behaviour, set `NODE_USE_SYSTEM_CA=0`, or start Node with `--use-bundled-ca`. `NODE_EXTRA_CA_CERTS` stays in force either way.

- c917475: Messages waiting for a reply to finish are now one-line rows on top of the message box, with a count, instead of bubbles in the conversation. Each row keeps its actions beside it (send now, edit, remove, and the others where they apply), and Resume sits in the header when messages are paused.

  The separate Queue button is gone. While a reply runs, hover the send button to see the key that holds your message for after the reply (Tab by default). On a touch screen, a small menu beside send does the same.

- c917475: While a reply runs, the line under the conversation also says about how many tokens have been written so far.
- c917475: Between two steps of a running reply, and while a request is retried, the work line keeps the words of the step that just ran instead of flashing "Working".
- c917475: The line that sums up a group of steps now counts failures in brackets, names the file when the steps touched only one, and says up to four kinds of step in full. A work line that does not fit is cut with an ellipsis instead of fading, and its failure flags move under the words instead of squeezing them.
- c917475: Reading or editing the same file several times in a row now shows as one row with a count of the calls and the summed line changes; open it to see each call.
- c917475: While a request is retried, the line says why, which try is next and when in a shorter sentence, and in a narrow window it wraps whole instead of splitting the time into its own column.
- c917475: Repairs to the new transcript views: folded notes no longer take the keyboard's message stop, a row you opened or closed keeps that choice wherever it is drawn, "Answers only" names no running step, and restored or connector rows say plainly when their output was not saved.
- c917475: More repairs to the work line: a line you shut stays shut, thoughts keep their place beside a running step, the group waiting for permission says so, "Everything" leaves no line of a long text result out, and "Answers only" does not name an action under review.
- c917475: The words of the running work now shimmer, on the work line and on the line under the conversation, and nothing shimmers while Namzu is waiting for your answer. A question or plan that waits says so on its own row, with no second "Waiting for you" under it.
- c917475: While a reply runs one single action, it shows as one row with the working mark and the turn's time, not as a work line over the same command with a second clock.
- c917475: A work line no longer opens by itself just because a subagent is running in it.
- c917475: After you stop a reply, "Stopped." is no longer repeated under it when the work line or a question or plan row already says it. A stopped reply with words only still says it, and so does a note about a command or change that was not run.
- c917475: A restored command whose output was not kept in the row now offers "Open saved output" instead of claiming it was lost. A connected tool with an input called "command" keeps its own name while it waits for permission, an inline plan is no longer skipped by a counted row, a counted row no longer adds up changes that undid each other, and a work line stays open when a note is folded into it.
- c917475: A call that waits for your permission now has its own row in the conversation, marked "Waiting" in the warning colour, and its work line opens to show it.
- c917475: A new worktree now comes ready to work.

  Changed default: a worktree that starts where your checkout is (not another branch, and not with `worktrees.baseRef: "default"`) now gets a copy of your uncommitted changes. They also stay where they are. Before, a new worktree started clean. To get a clean one, set `worktrees.baseRef` to `default`, start from another branch, or commit or stash first.

  Also new:

  - Untracked files that `.worktreeinclude` names (gitignore syntax), and the untracked `.mcp.json`, `AGENTS.md`, `AGENTS.local.md`, `CLAUDE.md` and `CLAUDE.local.md` of the main checkout, are copied into it. Nothing is overwritten.
  - `worktrees.setupCommand` runs in each new or restored worktree, at the project's folder, for up to ten minutes. In a project's own settings file it runs only after you approve it (`namzu hooks approve`, or Project settings in the app, which saves it to `.namzu/settings.local.json`). If it fails, the desktop app keeps your message in the box and shows what the command said; sending again goes on without it.
  - Copies that were only given to a worktree, and still match the file they were copied from, do not count as your work when Namzu decides whether it can be removed.

- c917475: You can see and delete the worktrees Namzu made. In the app, Settings, Projects, Managed worktrees lists them for your open projects; deleting one first names every uncommitted and ignored file that goes with it. In the terminal, `namzu worktree remove <name>` deletes one and refuses while it holds uncommitted or ignored files, which `--force` deletes with it. A worktree something is working in or a terminal tab is open in, one locked in Git, and one that holds another Git repository (a submodule or a clone) are not deleted. Its branch and its conversations stay, and such a conversation offers to restore its worktree.
- c917475: A conversation that has already started can move into a worktree of its own: "Move to a worktree…" in its menu. The worktree is made from the current branch with a copy of your uncommitted files, the project folder stays as it is, and the conversation's next message works in the worktree.
- c917475: The model can now type into a command that is running or asking something. A command started with `tty: true` runs in a real terminal and keeps running as a background job while it waits, and the new `write_stdin` tool sends it text (a generator's answer, a line for a REPL, Ctrl-C) and reads what comes back. The job is listed, stopped and ended at exit like any other background job. Writing is asked about like a command in the default permission mode; a passive read is not. While the terminal hides a typed line, which is how `sudo`, `ssh`, `getpass` and `read -s` ask for a password, nothing is written. A program that reads whole lines is sent one line at a time. A prompt that reads single keys cannot be told apart from a REPL: the model is told never to answer a password, and in the default mode you see every write before it is sent.

  This is offered on macOS and Linux, outside a sandbox. Without `node-pty` the terminal option says it could not open one and commands keep running as before.

  A rule that allows a `write_stdin` input must cover all of it, and no "don't ask again" rule is offered for typed input.

  SDK: new exports `TerminalBashTool`, `WriteStdinTool`, `JobInputRefusedError` and the `TerminalCommand` types; `BackgroundJobRegistry` takes an optional `ptyLoader`; `PtyProcess` may report `pid` and `ptsName`; `BackgroundJobRegistryRef` has the optional `openTerminal`, `writeInput` and `readUnread`. Nothing changes for a host that does not pass `ptyLoader` and add the two tools.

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
  - @namzu/computer-use@5.1.0

## 0.8.106

### Patch Changes

- ca41a3d: A new conversation has a quiet, moving background: Open dome by default, or First snow, Moon print,
  Sprout garden, Frost or Long exposure. Choose it in Settings, Appearance, or choose Off to leave the
  screen empty. It follows the theme and accent colour, stands still when reduced motion is asked for,
  and goes away with the heading on the first message.
- ca41a3d: New version, read this first: **what changes when you update the desktop app.** Each point is described in full further on.

  - A Claude or ChatGPT sign-in made in Namzu now comes before one borrowed from Claude Code or Codex, so the account in use can change. Sign out of Namzu's own in Settings, Models to keep the borrowed one.
  - A hook or tool server that a folder's own files add or change waits for your approval. In a project that declares tool servers, your own now start too.
  - Stopping a reply also ends the command it was running.
  - A scheduled run that waits for your approval now declines the step after 2 hours without activity, not 7 days, also for tasks you already have. In a terminal, `namzu schedule edit <task> --approval-ttl 7d` keeps the longer wait.
  - The computer is kept from idle sleep while a scheduled run works, on battery too. The switch is "Keep computer awake while Namzu works" in Settings.
  - Starting a thread no longer asks for its own approval in the Ask and accept-edits modes. `start_thread: ask` under `permissions` in your settings keeps it.
  - Cards no longer offer "Allow for this conversation".
  - Pressing a microphone listens at once: Namzu's own "Turn on voice input?" question and its switch are gone, and what your system allows is what counts.
  - With computer use on: some input allowed before is now refused, a decision model may pick the model for a screen task, and the new Computer Use bar **starts with Full access on**. If you build the app for macOS yourself, also allow "Namzu Computer Use" in Accessibility, or typing and keys do not work.
  - **Before you go back to 0.8.105**, read "If you go back to the version before (Desktop app 0.8.105)": some things do not show or are not used there, and hooks or tool servers you turned off can run again.

- ca41a3d: While a model works in silence the terminal now says `Working`, with the time and the token count, and no longer turns red or says "no reply for …": many models send nothing for minutes while they think. The desktop app says `Working` where it said "Waiting for the model reply", and after thirty quiet seconds "Still waiting for a reply". A connection that really stops sending is still ended after five minutes, and the screen says so.
- ca41a3d: A project Overview's panel that you had opened and closed in a narrow window opened again by itself
  the next time the project was shown in a wide one. It now stays closed.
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
- ca41a3d: A reply cut off by the connection is no longer sent again on its own when the service may already have started a web search in it. In the terminal, `exec --wait-for-provider`, scheduled runs and the desktop app the turn waits for you and says why. A reply that is written again is no longer left looking doubled, and a tool call cut before its arguments arrived is reported as cut off instead of running with none.

  For SDK users: `ProviderErrorInfo` adds `replayRisk` (`'hosted_tool'` or `'shown_text'`), so a host that resumes paused turns by itself should not resume `hosted_tool`. `collectChatCompletion` drops a failed attempt's text, reasoning and tool calls when it starts over, and adds up the usage. A fallback chain no longer moves on after a finish reason. The `provider_retry` update carries `resumed`. `@namzu/http` closes each Anthropic-dialect tool call as soon as it is complete, and `@namzu/openai` ends a Responses reply at its closing event.

- ca41a3d: An update whose download does not match its checksum now says that the download was damaged, instead
  of only that it could not be downloaded.
- ca41a3d: A damaged task file in a team's list made that task disappear from Activity as if it had been removed. The list now reports that it could not be read, and what was shown stays. `FileTaskStore` gained `listStrict()`, which rejects a record it cannot read, one without a required task field and one whose id is not that of its file; `list()` reads as before.
- ca41a3d: A file a page offers in your own tab can now be saved: a save dialog asks where, the pane shows the progress and then Show in folder, and a download that breaks off is shown as failed. Before, the file was refused without a word. Tabs Namzu drives still save nothing, and Namzu is now told which file was not saved.
- ca41a3d: Typing `@` in the desktop app now offers folders as well as files, each with a folder icon and a `/` after its name. Choosing a folder writes its name into the message and adds it above the box the way a dropped folder is added. The list is read again each time you start an `@`, so what was made since the last one is there, and a read that failed is tried again. The file filter shows matches from the list it last read while it reads again. It works in a conversation with no project too, for that conversation's own files. With nothing typed yet, the list starts with both folders and files. A project whose sandbox holds no files of this computer offers no folders, since the reply could not open them.

  **If you go back to the version before** (Desktop app 0.8.105)

  - What you typed or attached in a message box with no project does not show there. It is kept, and is back when you update again.
  - Some conversations with no project may not be in the list there. They are back when you update again.
  - Before you install 0.8.105, turn off "Download updates automatically" and "Keep the engine up to date", or it updates again.
  - Waiting messages do not show there.
  - A project's permission mode is not used there, and speech is off if you had chosen an English voice. Both are back when you update again. Removing the voice there also removes the English voices you downloaded.

- ca41a3d: A message naming a folder or file could be replaced by another one when the name read like a failure: removing a busy project in a folder called `Network Error` said the network could not be reached. The name is now read as a name, and the message stays.
- ca41a3d: Starting the app with a tab whose conversation is no longer on disk now closes that tab. Before, the tab could stay open under "Stop this conversation's active work before removing it", or close under "This conversation moved to another window".
- ca41a3d: Opening a conversation whose saved history is gone closed its tab and removed it, together with a message you had not sent and the files attached to it. A conversation that holds either now stays in the list, and its words and files are kept.
- ca41a3d: Starting the app with a tab whose conversation is no longer on disk could leave "This conversation could not be loaded" over the project's own chat after that tab had closed, or leave the new-conversation screen there in place of the chat. Now the tab closes and the next one shows.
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

- ca41a3d: A right click in a page of the built-in browser now opens a menu: open or copy a link, save or copy a picture, spelling, look up, and the edit lines. It never opens on a tab Namzu is driving.
- ca41a3d: A message is now sent or queued only after it is on disk; when the disk cannot be written, the words stay in the box and you are told. A message for a running reply leaves the box at once, so what you type next is not joined to it, and comes back if it is not taken. The exception: if the file that holds waiting messages cannot be changed (a newer Namzu wrote it), a message sent while no reply is running still goes, without that copy on disk; nothing is queued, and a message for a running reply stays in the box. Saving the project list no longer holds up the window, and a conversation whose replies could not be saved is not unloaded.
- ca41a3d: Pressing a microphone now listens, without Namzu asking first. The "Turn on voice input?" card and the "Microphone access" switch in Settings are gone: only Namzu's own windows may open the microphone, for audio only, and whether Namzu may use it at all is what your system allows. A Mac asks the first time; on Windows the system's microphone privacy setting decides. When the system has refused, the message says so and offers to open the system's microphone settings.
- ca41a3d: Renaming a new conversation in the first moment of its first reply no longer fails with "Couldn't rename the conversation". The name is kept and written when the reply ends.
- ca41a3d: A page you ask the desktop app to open or show now goes to its Browser pane, where the model looks at what loaded, puts that tab in front of you and then says so. Your own browser is still used when you ask for it. In the terminal nothing about opening a page changes.

  The Browser pane opens on that tab, also when you had closed it, and in a narrow window it lies over the conversation. The window is not brought over another app. A tab you have taken over or are typing in stays on screen, and so does a pane you are typing in that the Browser pane would cover or replace. In a conversation you are not looking at nothing moves: the tab is the one selected there.

  A tab Namzu opens now stays behind the one in the pane until it is asked to show it, so pages the model only reads for itself do not come forward. The first tab it opens in a conversation still opens the pane, as before. With several windows, that tab goes to the window that has the conversation.

  The model is also told to try an address directly only once, then use the site's own search, and to keep the shell for what no other tool covers. With computer use on and the Browser pane, an open browser window of yours is the target only when it is the one you mean, and a reply without the browser tool is no longer told how to use it.

  In `@namzu/sdk`, the `browser` tool's `tabs` call takes an optional `show` with `op: 'select'`, which a `BrowserHost` receives to mean the person should see the tab, and its one-line summary now says that it shows pages and reads them (for a browser with no window: opens and reads them).

- ca41a3d: A window a page opens in the built-in browser now loads in its own tab. A link that opens in a new tab, or a sign-in window, left a blank tab before.
- ca41a3d: A pane no longer opens with panes left over from other work: opening a file, a page or a task while no
  pane is showing shows that one pane. With "Auto-open files Namzu writes" on, a page, picture or PDF
  opens when the reply ends, once, and a file handed over opens as it arrives. A Markdown file is no
  longer opened by itself, and neither is a generated picture. Nothing opens by itself in a narrow
  window, after you closed a pane during the reply, over text you have not saved, or while you are typing
  in the pane it would cover. The engine tells the model that Desktop may open such a file.
- ca41a3d: A delegated agent that stopped because the service could not be reached or kept failing is now called paused, with the cause, instead of failed or still running. The conversation that started it is told that the work is partial and that a message to the agent continues it, and the message does: what the agent had done is kept, also after closing and reopening. A saved agent can be named by the id of the task that started it.

  A paused agent is counted as paused, not failed, in agent summaries, stays paused after the conversation is reopened, reads "Paused subagent" on its row in the desktop app and is left out of its finished work (the list of live agents says why it paused in `pausedCause`). A paused teammate is reported to the lead as paused. An agent that worked in its own checkout is said to be impossible to continue, which was already true. Work given to a finished agent and then cut short is shown and named as unfinished.

  A paused agent also stays paused where its ending used to read as a failure: on its desktop row after reopening, in the desktop app's line about finished background work, in a named workflow's summary, and on a teammate's row in the terminal. A project thread that stops this way is still recorded as failed, and the conversation is now told that it takes no more messages instead of being asked to send one. The engine's delegation facts have a new optional field, `paused`.

- ca41a3d: **What breaks:** in a folder whose project declares tool servers, your own tool servers now start too. Before, the project's list could hide them. Servers from your config file, the project's `.mcp.json`, its settings files and its local files are joined by name, and where two use one name the project's entry is used. A `.mcp.json` server with the name of one of yours is listed and asked about like any other; yours is used until you approve it.

  **To keep the old way:** for one run, pass `--strict-mcp-config` with `--mcp-config <file>` to use only the servers in that file. For a folder, declare the list in a profile and select that profile: a profile's `mcpServers` still replaces the whole list, as do `--settings` and the organization-managed file. You can also turn one of your servers off, which applies in every project.

  **If you go back to the version before** (terminal and SDK: cli 70.2.2, sdk 89.1.0). Your conversations still open.

  - First set `updates.auto: false` in `config.yaml`, or the old version installs the newest one again.
  - Hooks and tool servers you turned off, or never approved, can run again, in the desktop app too. Take them out of their files first.
  - If you edited a message, do not restore files in that conversation: `/rewind` can also undo earlier, unrelated changes.
  - Finish or abandon paused replies first. The permission and tool list they started with are not carried over.
  - For `namzu exec --strict-config`, remove `keepAwake` and `computerUseModels`. Remove any `fastModel` or `reasoningModel` you typed under `computerUse`, or Namzu will not start.
  - A `manual` scheduled task cannot be read until you update again. A Claude Code or Codex sign-in comes before your Namzu one again, so the account can change.

- ca41a3d: Removing a project that is still connecting, still changing or still busy now says so in the dialog. For a folder such as `app`, it said only "Couldn’t remove it. Try again."
- ca41a3d: The conversation reads more plainly:

  - Actions you declined are named on the closed line of a reply and are not counted as steps done.
  - A failed command stays closed. Its row says that it failed; open it to read why.
  - An opened command and its output are one box.
  - A long message you are writing grows further and ends on a whole line.
  - The pointer stays an arrow over buttons, rows and menus. The hand is for links.

- ca41a3d: A request that could not connect at all (the name did not resolve, or no connection opened) no longer counts against a token budget, and is retried like any lost connection. Before, with a budget set, one failed connection stopped the reply as if spend were unknown. A connection that drops after the request was sent is counted as before.

  `ProviderRequestError` has a new `neverSent` mark for such a request, and `ProviderRequestErrorInit` a matching optional field for a custom driver that knows nothing was sent. A Google sign-in that cannot be renewed while offline is now reported as a lost connection rather than as refused credentials.

  The Zen and generic HTTP drivers keep the mark when they rewrite an error. A Microsoft 365 reply that has already sent a message is not sent again from the start when a later message of it cannot connect.

- ca41a3d: Restarting or pausing a project while the app was still reading from it no longer writes "Error occurred in handler" lines to the app's log. The window is told the same thing as before.
- ca41a3d: A reply that is resumed (by Enter, `/resume`, the automatic try after a pause, or `namzu exec --wait-for-provider`) now retries as a new one does: up to ten tries instead of three, and on the screen a reply cut after some text starts over instead of pausing again. The desktop app's Try again and automatic retry, and resumed scheduled runs, follow the same rule.
- ca41a3d: Fixes in how a sent message and the work after it are shown:

  - "Send again" on a message that was not sent moves it at once to where it will stand, and a refusal puts it back.
  - Sending an edited message no longer marks the reply before it "Work incomplete", and an edit that joins a report Namzu began by itself no longer hides the earlier exchange.
  - A message waiting in the list is not also drawn in the conversation as "Not sent".
  - A thread panel stays at its end while the reply grows, and a message to a finished thread is not treated as arrived because the thread ran again.
  - A collapsed project keeps its count of running conversations beside its count of running threads.
  - A screen reader hears the current subagent's name under a new work line.

- ca41a3d: Being unable to renew a Claude or ChatGPT sign-in because there is no answer (offline, a time limit, a busy service, or another Namzu window still renewing) is now treated as a lost connection: the reply starts, and each of its requests tries the renewal again, instead of failing at once. A sign-in the service really refuses still asks you to sign in again, and a refusal that is not about the grant no longer looks like a network problem.

  The same holds for a saved additional ChatGPT account, which no longer keeps a session from opening, for a model chosen for an agent, and for a renewal whose answer is cut off on the way back.

- ca41a3d: The context panel's folded lists no longer go missing when its first read is slow to answer.
- ca41a3d: The context figures follow your summarising settings and the size picked for the model, and the app
  can ask the engine to keep a new size. With an older engine nothing is offered.
- ca41a3d: A browser tab that makes sound is marked and can be muted. A page that asks for the camera or microphone is still refused, and the pane now says so.
- ca41a3d: A project thread that carries on keeps its conversation. After Namzu restarts, writing to a finished or cut-off thread, or resuming it, continues the same conversation with what it had read, run and been told; before, a new conversation began that knew only the task and the last report.

  A thread saved before its conversation was recorded is matched to it when only one can be meant. While a Namzu that was killed still holds a conversation, which lasts a few minutes, nothing is sent and you are asked to try again. In the terminal, `/overview resume`, `restart`, `pause` and `stop` now work on saved threads right after a restart. A thread continued in a new conversation is listed once.

  When the conversation cannot be continued (the thread worked in its own copy of the folder, or its saved log does not read), a new conversation starts with the task, the last report and your words, and the thread says it started afresh. A finished thread with its own copy now takes a message and starts again in a new copy instead of refusing it. Stopped and failed threads take nothing, as before.

  A thread another run of Namzu is working on is left alone: resume, restart, pause, stop and messages say so and change nothing. Threads that waited for a provider limit keep waiting after a restart instead of starting when the first control opens them. In Desktop, Resume now shows why a thread cannot carry on yet.

  SDK: `RestoreChildOptions` has a new optional `interrupted` flag for a host that cut a child's turn itself or lost the process running it: a cancelled turn is then not read as a stop, and a turn that never ended is closed as abandoned with its messages kept. Without the flag restore behaves as before.

- ca41a3d: Delegated agents that were still working when Namzu closed or crashed no longer look as if they were still working. Opening the conversation again says how many did not finish, the assistant is told with your next message, or as you go on with an unfinished reply (in the desktop app only the assistant is told, not you), and asking to go on continues them with what they had done; nothing starts by itself and a command that was running is not run again. An agent with a role of its own, or in its own checkout, cannot be continued and is named as such. The engine's `restoreChild` takes a new `closeUnfinished` option for this. What is noticed in one conversation is never told to another one you switch to.

  An agent cut by a crash is recognised when the conversation is reopened at once, without waiting for its hold on the saved conversation to run out. Asked about saved agents, the assistant is given how the newest work of each went, not its first assignment's answer.

- ca41a3d: Sub-agents, teammates, threads and workflow agents now retry a failed model call the way the main reply does (ten tries, starting a cut reply over) instead of three tries within a few seconds, after which the agent ended as failed. In the terminal, an agent that cannot reach its provider waits for the network like the reply itself: its row stays running, marked "waiting for the network", and it goes on from where it was when the connection returns. Once the next try begins, the mark is dropped. `namzu exec --wait-for-provider` lets its agents wait out of the same budget as the reply. The desktop app gets the ten tries, not the wait.
- ca41a3d: Computer Use cards about an app now offer "Always allow". It lets Namzu see and use the app in every conversation without that card (on the card about a browser window: see, click and type in every window of that browser, as the card says), and Settings, Computer use lists these apps with Remove, which brings the card back, in conversations that are already open too. The list is kept in a file of the Desktop app's own, so no settings file or project can add to it. Namzu still asks before a step it recognises as closing, deleting, sending or submitting, and about the whole screen. That recognition can miss a step, and in Full access neither is asked. Nothing changes for apps you allow with "Allow" or "Allow once".

  The working pill and the Computer Use bar offer the same, with the same words. A step that works on more apps than can be named is still asked about, and the conversation details say "Take back everywhere" for an app allowed in every conversation.

- ca41a3d: A background agent that was still working after its reply ended could fail with "Cannot replace or remove an existing token budget account" when something small was counted to that reply afterwards, such as the suggested next message. It is now counted on the same record the agent writes.
- ca41a3d: The task list of a conversation could switch back to an older plan after you turned teammates off and on and then edited a team task. The list whose tasks were written most recently is now the one shown, and an empty list does not replace one that holds tasks.
- ca41a3d: A project's Overview that you wrote to and got no answer from, for example because you stopped the
  reply, was left out of "Archive conversations", and after a restart the choice was greyed out when it
  was the only conversation. It is counted and archived again, whether or not you opened it first.

  A conversation started before a restart and first written to after it could lose what was in its
  message box when it was archived. Restoring it now brings back the draft and the attached files.

- ca41a3d: What a conversation shows now matches what happened.

  - `@namzu/sdk`: a live `tool_call` update carries `skipped: true` for a call a hook skipped, and a number question's facts carry its `unit`. A question longer than 2,000 characters is cut, ending in an ellipsis, in the facts a host draws after it was asked.
  - `@namzu/cli`: the desktop history sends the public text items of a reply that had several (`messages[].textParts`), and keeps the answered questions and decided plans that a shortening removed with their turns (`work.shortenings[].decisions`). An older application ignores both.
  - `@namzu/desktop`: a failed edit, read or web step is no longer counted as done and is flagged on its line; a screen reader hears new failures; a skipped plan review no longer reads as approved; a commentary-only reply is not shown twice; commentary stays after reopening; file cards hang under the answer, not under a progress note.

- ca41a3d: The "Updated tasks" line no longer touches the notes around it, work lines align with the notes, and on a touch screen the sidebar's row buttons no longer cover the title.
- ca41a3d: A question you answered and a plan you decided on stay in the conversation, live, after reopening it and after a restart. The question row shows what was asked and what you chose or typed; the plan row says what you decided and opens to the plan you were shown (a very long one is cut). Conversations saved before this say that the answer or the plan text was not saved.

  An answered question shows its short name and a number's unit, and an opened plan is labelled and keeps the arrow that opens it.

- ca41a3d: A project's card and its "Archive conversations" question no longer count the project's own conversation while nothing is written in it, so the question names as many conversations as are then archived. Archiving them also no longer raises a "Wait for this conversation's removal to finish" message over the window.
- ca41a3d: "Archive conversations" on a project threw away what you had typed or attached in a conversation that
  had nothing to put in the archive, such as a new project's Overview, with no way to get it back. Such
  a conversation now stays where it is with its draft, also when Stop has just put your first message
  back in the box. The question counts only the conversations that go to the archive.
- ca41a3d: Namzu no longer installs the background service by itself. When a task is first switched on and there is no service, it asks once whether tasks should also run while the app is closed; nothing is added to the computer unless you say yes, and a failed install says why. A service that is already installed stays as it is, and a switch you turned off stays off.
- ca41a3d: After the first message of a conversation without a project, Back returned to the empty screen with
  its message box switched off. The box takes words again; the conversation stays in its tab, and
  Forward, the tab or a tab shortcut returns to it. While no tab is shown as open, here or on the home
  screen Namzu starts on, the close-tab shortcut no longer closes a conversation you cannot see.
- ca41a3d: A Namzu window behind another one now recedes: green buttons and marks turn grey and names and titles dim, so it is plain where typing goes. Waiting, warning, error and running colours stay. Moving focus into the browser pane does not count as leaving the window.
- ca41a3d: The line under the message box now names the project's branch, also when it has no pull request, and the pull request shows what GitHub says about it: checks running, passed or failed, and merge conflicts. Checks that ran on another commit than the one you have checked out are marked as not current, and an answer kept from before is marked as possibly out of date when GitHub cannot be reached. Fix writes a request into the box under whatever you have typed; nothing is sent, pushed or merged by itself. The terminal footer is unchanged.

  For a program that drives `namzu acp --desktop`: the `namzu/project/pr` reply also carries `branch` and `unread`, and `pr` may carry `checks` and `conflicting`.

  Every check GitHub lists counts, also two with the same workflow and job names, so where an earlier run of the same commit was cancelled no verdict is shown. A verdict is cleared as soon as you commit, a check that cannot be read for the network stops being polled after a few tries, and looking does not keep an idle project's engine awake.

- ca41a3d: A page with unsaved changes no longer makes back, reload and the address bar do nothing: you are asked whether to leave it. A tab the model is using leaves without a question.
- ca41a3d: In the built-in browser, an address of this computer or the local network typed without a scheme now opens by http, so a development server loads. Words typed into the address bar that are not an address are now searched for with Google, so they are sent to Google. Text shaped like a key, a token, a sign-in, a file path or an address with a user name is not sent; the check goes by shape only, so do not type a password or other secret there. Addresses the model or a page asks for are never searched.
- ca41a3d: The built-in browser now tells sites it is the Chromium inside it, without the app's name or the shell's: some sites refused to sign a person in. The Chromium version is unchanged, and scripts, request headers, frames and workers all read the same string.
- ca41a3d: The Browser pane has its own keys while it or its page has the keyboard: focus the address bar, new tab, close, reopen a closed tab, change tabs, reload (Ctrl+R or F5 on Windows and Linux, Command+R on a Mac) and hard reload. You can change them in Settings, under Shortcuts. In the conversation the same keys do what they did. The reload button stops a page while it loads.
- ca41a3d: The Browser pane keeps the page on screen matching the tab in front, and drops a leftover still picture of a page that has closed or failed. Escape in the address bar no longer also stops the running reply, and text typed there no longer follows you into another tab.
- ca41a3d: The Browser pane can zoom a page, find words in it and lay it out at phone, tablet, laptop or your own size, from the new menu beside the address. With the keyboard on the page, the usual Find, zoom in, zoom out and actual-size keys work on it; Find with the keyboard anywhere in the Browser pane searches the page rather than the conversation.

  Zoom and page sizes apply to the tabs you open. A tab Namzu drives keeps its own size; while you have taken one over you can give it a page size, which goes back when you hand it back.

- ca41a3d: **What breaks in the SDK types:** `BrowserObserveAction` has two new members, `read_console` and `read_network`. Code that switches over every member needs the two new cases.

  The `browser` tool can now read why a page is blank or broken. `read_console` returns what the active tab's page wrote to its console and the errors nothing caught; `read_network` returns the page's requests with their HTTP status or the reason no answer came. Both take `query` to show only matching lines.

  What they return is marked as page content. Query values, fragments and sign-in parts of addresses are blanked, also in an address written without its site, as are the values of authorization, cookie and key headers a page prints and text shapes that look like credentials; request and response headers and bodies are never read. Requests are only seen while Namzu is connected to the tab, and none while you hold it.

  For hosts that implement `BrowserHost` themselves: set the new `capabilities.pageLog` and answer the two observe actions with `console` or `network` in the result. A host that does not set it is offered neither.

- ca41a3d: When a page cannot load or has crashed, the built-in browser says why and offers Reload, where it showed a blank space before.
- ca41a3d: A PDF now shows in the built-in browser, for you and for the model, where the page was blank before.
- ca41a3d: Tabs in the built-in browser show the page's own icon, have a menu on right click (open in default browser, mute, close, close other tabs) and can be put in another order by dragging.
- ca41a3d: The changed-files count now matches what it opens and what is on disk after Undo. Replies you undid completely no longer count towards the totals or appear under "Conversation edits" (partly undone replies stay, and Redo brings them back). Pressing the count opens this conversation's edits instead of "All changes", which is still one choice away, and each Undo row is named by your message rather than "Reply 2".
- ca41a3d: Fixes for the terminal and one-shot runs:

  - A computer-use question that appears on its own (turn computer use on, use the screen, click in a browser window, send screenshots to another provider) now starts on the refusing option. A number only moves to a row, and keys pressed as the card appears grant nothing.
  - Signing in or out no longer sends the messages you stopped with Ctrl+C.
  - A queued command waits while a question is on screen, instead of starting behind it and leaving the terminal unable to answer either.
  - When a reply fails before anything is recorded, such as after a sign-in was removed, your `!` command output is kept and your message goes back in the box.
  - `/resume` now runs a conversation on the account it last used, as `--resume` does, so signing in records the change.
  - `namzu exec --continue` and `--resume` send the waiting `!` output with the first message.

- ca41a3d: Selected lines in Changes and in a file's source view can carry a comment. "Comment on line N" opens a field under the lines; comments stay there, with a count on the file, until the message is sent, and all of them go with one send, each with its lines. A comment can be edited or removed, and a long pasted text is refused there so that it stays marked as pasted when it goes in the message box.

  Quoted lines and files added to a message are now also marked as material, not as your own words, when the message is added to a reply that is still running.

- ca41a3d: **What breaks for a program that drives `namzu acp --desktop`:** `namzu/project/commit-preview` no longer asks a model for a commit message (`messageSource` is always `plain`). To get a written one, send `namzu/project/commit` with an empty message and `sessionId`.

  Commit changes now lists the changed files of the project folder, with the ones the conversation edited ticked and the rest unticked. Not offered: local settings files, files that look like they hold secrets, a file staged for removal but kept in the folder, and names that could not be committed back. Each of the two lists, and one commit, holds up to 200 files. It works when the project is a subfolder of a repository, and a renamed file is committed with both its names, so the old one no longer stays behind. The box opens at once: a message left blank is written when you press Commit, from the ticked files only, and is no longer shown before the commit is made. File names are passed to Git literally, so a name like `[id].tsx` cannot pull in another file.

  Commit changes refuses when the branch or its last commit changed while the box was open, when a file became part of a rename, when a ticked name overlaps a staged one (before anything is sent to the model), and when another file has taken a ticked rename's old name without being ticked. It offers no commit while files have conflicts, and takes new files out of the index again when a hook refuses. The box has a Check again button and shows the end of a long hook report.

  `namzu/project/commit-preview` also takes `others: true` to list the folder's other changes, and returns `head` and `keptUntracked`; `namzu/project/commit` accepts `head`.

- ca41a3d: Stop now also stops a "Send again" that is still choosing its model. A Quick Entry line is not placed with, or sent along with, a file that is being added. "Put back in the box" on an unconfirmed message keeps the box's permission mode. A message held while offline is no longer dropped only because the running reply ended. Escape stops the reply when the card above the box has nothing for it to answer, and a conversation that holds only a waiting message is no longer treated as a blank one.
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

- ca41a3d: New in the desktop app: the Computer Use bar, a small floating bar where you type or say a task for your computer, which **starts with Full access on: it acts without asking before each step, sending and deleting included**, except that in a live voice session a press the voice model marks as sending, deleting, paying or the like still waits for your yes (that mark is the model's judgment, not a guarantee), and you can turn Full access off in Settings, Computer use.

  - Open it with the Computer Use button. With Full access off, tasks ask before they act, and turning it on again asks you to confirm. Denied apps stay refused either way.
  - It needs computer use turned on (off by default), and the permissions your operating system asks for.
  - Tasks run on the model you chose in Namzu, or on the screen model set under Computer use in Settings, so screenshots may go to that model's provider. In `decision` mode the words of your request can also go to the decision service, which picks the model.
  - A task, its follow-ups and its queued requests stay in the bar, outside your conversation list. Closing the bar drops queued requests; words you typed and did not send come back when you open it again, until you quit Namzu.
  - The bar keeps a history of what was asked, answered and done in a file on this computer: words and steps, no pictures or sound, with what looks like a secret taken out. Its History button opens and clears it. Excerpts of it are sent to ChatGPT, in later subscription voice sessions, only if you turn on "Remember recent voice sessions" (off by default). "Show the last answer" and "Search answers for total" (or their Turkish forms) look through the latest replies without asking a model.
  - Stop with the Stop button: it ends the running task and, where voice is on, voice and screen sharing with it. On macOS (the app has to be built from source there), Command+Shift+Period stops everything Namzu is doing on the computer, from any app, and Control+Option+B opens or hides the bar (during a live voice session it ends the session). "Start talking shortcut" (macOS and Windows) opens the bar and starts listening; it is off until you set it. All three can be changed, and a key macOS already uses is not taken.
  - On macOS, "Namzu Computer Use" shows in the Dock and the app switcher once you open the bar or a live voice session, with Show and Stop in its menu. Quitting it lets go of held keys, ends voice and closes the bar.
  - Settings can put the bar's controls beside the camera notch (off by default) and turn off its listening sounds (on by default).

  To not use it, do not open it, or leave computer use off.

- ca41a3d: **What breaks, on macOS:** `type_text` and `key` for the screen now go through the Namzu helper app instead of AppleScript. The helper needs its own Accessibility permission, and it has a new name and bundle id, so macOS has not given it that permission yet. Until it has, typing and keys do not work; macOS may ask for Screen Recording again too.

  **What to do:** allow "Namzu Computer Use" in System Settings, Privacy & Security, Accessibility. To type through AppleScript as before, create the host with `a11y: false` or set `NAMZU_COMPUTER_USE_A11Y=off`; that also turns off the helper's window list, window capture, control tree and scrolling. Where the helper cannot be built, AppleScript is used as before.

  Stopping now also reaches input that is already going out. A stopped reply stops the text, key, scroll, click or drag the helper is sending, and the result says how many characters went out instead of letting the rest arrive. Text and keys sent by the helper are reported as delivered but not confirmed. Where there is no helper, the AppleScript or `cliclick` program is ended when the call is stopped. `SpawnOptions` takes an optional `signal`.

- ca41a3d: Turning computer use on now goes on to a first try, at first run and in Settings: allowing the microphone (or going on without voice), the shortcut, and a button that opens the bar. The shortcut row also says when the shortcut is off and where to set one, on Mac and Windows; on Windows it stays off until you set one. The shortcut now opens the bar during first run too. Until something has been asked there, the bar offers a few requests; choosing one puts it in the field and sends nothing.
- ca41a3d: Computer use texts now promise only what happens. The app access card says which steps it asks before and that this is no guarantee. Turning computer use on says the Computer Use bar has Full access and acts without asking there, and the bar says so before a task. On Linux nothing claims that your window is put back, and a run without a terminal screen says Ctrl+C stops it.
- ca41a3d: Connectors are now handled in one place, the Plugins page, under one name. Each connector has the switch plugins have: turn one off without removing it, and turn it on again later; the + menu in the message box has the same switch. A connector's page shows where it stands and offers Test at any time, Sign in, and, for your own, Edit and Remove. One dialog adds a program to run or a web address, with an optional header read from an environment variable. The line that says a connector is missing from a conversation now signs you in right there.

  A switch for one of your own connectors says that it applies to every project. A project's own connectors now join yours, and one with the same name as yours takes its place there. Where a profile, a list given at launch or your organization's list replaces the whole set, the page still lists those of yours it leaves out, marked as not used, so you can change or remove them. Settings no longer has a second list of tool servers; its search and links open the Plugins page. The switch needs a Namzu engine that offers it.

  A row's menu says when a switch turns a connector off in every project, a passed Test is reported also when the list cannot be read again, and the command form keeps repeated arguments.

- ca41a3d: Typing `/context` in a conversation with nothing counted yet opens the context panel, which says so,
  instead of sending the words as a message.
- ca41a3d: The Denied apps list is kept in more places. A screen recording (Windows) keeps no picture while a listed app is on the recorded display, and nothing done in that app. While the list cannot be read it keeps no picture and nothing you say, point at or type. It goes on by itself once the list can be read, and the review says why it paused. The list counts for the project the recording was started from and the project of the conversation in front. Without a trusted project, a recording keeps nothing when your own or the computer's settings name a Denied apps list.

  `@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use` exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.

- ca41a3d: **What breaks:** with a non-empty Denied apps list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are. A `ComputerUseHost` of your own has to implement `listScreenAreas` or `listWindows` to keep taking such pictures.

  Applications on your Denied apps list are now kept out of pictures and shared screens, not only out of clicks and typing. Their windows are black in pictures of the display, no picture is taken of their windows, and the activity record keeps no screenshot while the list is not empty. In Desktop a shared screen is sent as black while one of them shows on it, and the Computer Use bar says why. Changes to the list apply without a restart. With an empty list nothing changes.

  On Linux under Wayland the whole picture is black while a listed application has a window that is not minimised. A newly built Mac helper also covers menus, floating panels and tooltips.

  New: `WindowCaptureOptions.record`, a fourth argument of `ComputerUseHost.freshWindowFrame`, the optional `ComputerUseHost.listScreenAreas`, `ScreenArea` (with `bundleName`), `UiSnapshot.bundleName`, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`.

- ca41a3d: A scheduled run that stopped for your approval or for a sign-in now shows what it holds on its task in Scheduled and in its conversation, with the answer: approve or decline, or continue or stop. Runs that were already waiting get the same card. It needs the Namzu engine that ships with this version, and a scheduler started by it.
- ca41a3d: Back in the title bar returns to the new conversation the app opens on when you have no project, for example after you open Scheduled from it. The button stayed grey there.
- ca41a3d: The message box and the cards above it are plainer and stay put.

  - The send button is always at the end of the box, with an arrow that points up. It is quiet until there is something to send, so nothing moves when you type the first letter. While a reply runs, Stop stands in that place until you have typed something, and Esc stops either way. On a touch screen, and while a card waits above the box (Esc answers the card then), both are shown.
  - The empty box shows one short invitation. What a message does while a reply runs or a request waits is now on the send button's tooltip, and screen readers hear it with the box.
  - A question card has Skip and Send together at its foot.
  - A permission card says Deny and Allow once, where it said Reject, Not now and Accept. Where saying yes also lets Namzu look at your screen for the rest of the conversation, the button says Allow.
  - A plan card has one button for going on, with the other ways in the menu beside it. Holding Enter down does not pick one of them.
  - While a card waits, a long message you are writing stays shorter, so the card is not pushed out of the window.

- ca41a3d: One broken or signed-out connector no longer stops your message. The reply runs without it, and a line above the message box names it, with Retry and, where the server wants one, Sign in.
- ca41a3d: The app menu (the header menu on Windows and Linux) has "Check for updates…", and it always answers: a version found, nothing new, or what could not be checked. A damaged download or a server error no longer reads as a lost connection. About now lists versions only; update status and buttons are on Settings > Desktop app, where "Last checked" is the app's own check.
- ca41a3d: A project conversation whose side panel you closed stays that way after a restart. The panel opened again each time the app started.
- ca41a3d: A message naming a file that has gone stays in the box, also on retry. A plugin's tool server that is still connecting is waited for before the reply, and one that dropped is connected again on Retry. An older authentication failure no longer names a key or sign-in it cannot know.
- ca41a3d: - Allowing an application no longer also allows pictures of the whole screen or the window list, and approval cards say when a yes shares the screen with the model provider.
  - A forked or moved conversation does not carry Full access with it. Full access shows no browser permission card.
  - An allowance the engine was slow to answer stays listed so it can be removed.
  - Projects that could not be searched are named, and a search result opens at its match, also in a split view.
  - The Changes count, review and Undo agree and say when only the latest messages are counted.
  - Reopening a long conversation returns to the message you were reading. Shortcuts no longer leave a conversation from a text box or question card.
- ca41a3d: A failed reply now says what happened and about which account. A used-up allowance says so, with the reset time when it is known, instead of asking you to wait a minute. An expired ChatGPT or Codex sign-in no longer asks you to sign in to Claude; the card keeps what the engine said and offers the account that failed. A model or credit problem offers "Switch model", and trying a message again after the reply had already done work says that steps may run twice.
- ca41a3d: A file or folder you drop or pick that is already inside the conversation's folders is now named by its path instead of being copied into the message, so Namzu reads and changes the file itself. The chip says so and offers "Attach a copy". Pictures are still attached as pictures, and files from elsewhere are still copies, marked "Copy". A folder outside the project is said, with a way to Project settings; attaching never widens what Namzu can reach. A message that names a file which has since left those folders is not sent: it says which one, and stays in the box.
- ca41a3d: On start, the sidebar no longer lists a project's own conversation as a row for a moment and then removes it, which moved the rows under it. The first frame now draws the same rows as the ones that follow.
- ca41a3d: The "Install another way" window of an engine now opens over the engine list it was opened from. The list could lie on top of it and cover its Close button.
- ca41a3d: A long model list in a short window now shrinks to the room above or below its button and scrolls. It no longer opens beside the button, where it covered the message box on the first screen.
- ca41a3d: A new project looks and lands the same with and without a folder: its conversation, its name and its goal.

  - The goal typed on the form is kept as the project's goal in the app and shown on the welcome card. It is no longer written into an AGENTS.md file in your folder; a file an earlier version wrote stays and is still read.
  - The form takes several folders. The project works in the first one, and each further one is given only after you agree to it.
  - The icon, goal and further folders are kept when a folder first asks whether you trust it.
  - Choosing a folder that is already a project opens it and says which of your entries were not applied.

- ca41a3d: A project's folders are now listed in one place, Project settings, Environment. The folder list in
  the project conversation's Context tab, the folder chip and "No folder yet" card on the home screen, the
  "No folder" words under the message box, the "Which folder should this conversation use?" question,
  the Default folder choice with "Ask every time", and the Source folders list in Edit project are
  gone. Edit project now changes the name only and links to Environment.

  A new conversation works in the folder marked Default: the project's own folder, or, in a project
  with none, the first folder you gave. A project with no folder of its own also tells a conversation
  that is already open about its folder with the next message. Folders you chose for conversations
  stay as they are. The Default projects folder setting is no longer shown.

  A scheduled task that works in a folder you gave a project is listed under that project.

- ca41a3d: Projects are one list. The separate Folders section is gone: a folder you added and a project made in the app sit together under Projects, and on the Projects page, and either one opens its project conversation.

  - The conversation of a folder project takes the folder's name (it was called Overview) and keeps its history. "New conversation" still starts a separate conversation in that project.
  - Every project conversation opens on a short written welcome. Namzu no longer asks the model for a first message when the conversation is made, and the setting for it is not shown.
  - The header menu of a project conversation can open the folder in your editor, the file manager or a terminal.
  - A thread opens beside the project conversation, and fills the window when the window is narrow.
  - The Projects page shows a folder that is missing (with a way to locate it) or still waits for your permission.

- ca41a3d: The app's own update now has one place: a row at the foot of the sidebar, or a single button on the narrow rail while the sidebar is away. It replaces the floating "Restart to update" line with its "Later" button, the dot and tooltip the Settings gear took on for app updates, and the dot beside "Desktop app" in Settings. "Restart to update" restarts in one press. While a restart waits, the row says for what and offers "Don't restart"; a failed download or restart stays in the same row with its reason and a way to try again; "Try again and restart" is used where trying again restarts the app. Settings shows the same row under its section list while a restart waits on another page.
- ca41a3d: A newer version of a program Namzu works with no longer announces itself: there is no toast, no dot on the Settings gear and no mark on the closed engine chip. It is read on the program's row under Settings > Desktop app and in the model picker, and is updated only when you press "Update". The Namzu engine's "a newer version is installed" line moves from About to the engine settings, and "Use it now" no longer asks to stop running work: it switches when nothing is in the way, tries again after earlier failed attempts, and otherwise says what it waits for. An engine that is already downloaded is no longer reported as newer than the one you have.
- ca41a3d: Select words in a conversation and press "Quote" to add them to the message you are writing, as a removable chip. The same works on a plan waiting for approval: the passage goes into what should change. A quote is marked line by line as earlier text, is shortened after 2,000 characters and says so, and nothing is sent until you send it.
- ca41a3d: A restart for an update now says so at once, in one window that cannot be dismissed ("Restarting to update"), on every kind of installation; the separate "Update available" and "Downloading update" windows are gone. When a new version is started and fails, the sidebar says that once ("Update didn’t start") with a "Dismiss" button, instead of offering to try the same version again, and a check by hand says the same. The messages for a restart that did not happen are shorter. `/release notes` is described as what it does: showing the version and checking for updates.
- ca41a3d: "Restart to update" pressed in Settings now restarts when nothing is in the way, instead of waiting for Settings to be closed, and a notice on screen no longer holds it back. A restart now also waits, and says so, while an edit or a message is not saved or sent (a temporary side conversation included), while a terminal you used or started a task in is still open, while voice input or a screen recording is under way, while the Computer Use bar holds unsent words or queued requests, while a scheduled run waits for your answer, while a commit is being made, while Quick Entry is open or holds something not sent (a box you left empty does not count), or while a program is updating. Switching to a newer engine waits for such terminals, for side conversation replies and for a commit too. Trying again after a failed update waits for running work the same way the first try does.

  A failed update also says more truthfully why: a folder Namzu may not write to and a full disk are no longer reported as a lost connection, an update that cannot be unpacked is reported without closing the app, and "Close the other copy and update" closes only the copies it named.

  A line sent from Quick Entry now always gets a conversation of its own, so it no longer replaces text you had left unsent in a project's new conversation.

- ca41a3d: An update no longer restarts over a command typed into a terminal and not yet run, or over files still being chosen or added. In a CLI-surface conversation a second Enter no longer starts a second terminal, words typed while it starts stay in the box, and files still being added are waited for. Opening a notice now uncovers the conversation in a narrow window, a scheduled run is told once, and "Check for updates" answers as soon as you leave a conversation that is asking something.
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

- ca41a3d: A scheduled task whose watched connector changed now says so and can be reviewed and confirmed. A task that waits for you to accept changed folder settings no longer shows a next run time, and the project's task list marks tasks that cannot do their work.
- ca41a3d: A dialog you open on a settings page while the page is still reading your settings, such as the one for a provider key on Models, no longer closes when the settings arrive, and what a row there has just said stays on screen.
- ca41a3d: Settings no longer lists what changes only the terminal app or the command line: the terminal app's
  theme, mouse, message box, status line and notification rows, its trigger words, fast-mode default,
  output format, quiet output and profiles, command line updates, goal rounds and learning by itself.
  Nothing is removed from your config file; change these in the terminal app or in the file. The
  Terminal page now holds only this app's terminal tabs, and the long-conversation and computer use
  model settings are folded under "Advanced" (search still finds and opens them).
- ca41a3d: A provider row in Settings that is connected through a sign-in now offers "Sign in again". Use it
  when that sign-in has ended, or to change to another account.

  If the browser cannot be opened, or the sign-in fails or expires, a code is offered (for ChatGPT with the address to enter it at), also on the card in a conversation.

- ca41a3d: A restart for an update now waits while an account's or a connector's sign-in is unfinished, so the browser has somewhere to come back to. A provider list that answers late no longer turns a finished sign-in back into "not connected".
- ca41a3d: Signing in to Claude or ChatGPT no longer starts with a code. Namzu opens your browser and
  continues by itself when the browser comes back, then brings its window to the front. "Use a code
  instead" stays beside it while Namzu waits, and takes over when the browser does not open or Namzu
  cannot listen for it. This has not yet been confirmed against the real sign-in services. The card in
  a conversation no longer opens the sign-in page twice.
- ca41a3d: "Switch model" on a replaced-model line and on a failed reply opens the model list in the message box. It used to open the Providers settings page, which cannot change the model of the conversation you are in.
- ca41a3d: Namzu now tells you when a scheduled task stops itself.

  - A notice says that a task switched itself off after failures or too many changes, was switched off by one of its runs, is held or waits to be confirmed, has its watch on hold, has a check that cannot start, or has folder settings that changed. It is told once, when it begins. What already stood that way when you first open this version is not announced.
  - A task with changed folder settings says so on the Scheduled page, lists what changed, and can be reviewed and confirmed there.
  - Clicking a notice about a task that has no conversation opens that task.

  The fields this reads need the matching `@namzu/cli`; with an older one, the settings, watch and check notices do not appear.

- ca41a3d: The app no longer writes an error to its log when a read of a project's threads finds nothing to answer: while it is quitting, or in a conversation whose engine has no delegated work.
- ca41a3d: A message box that appears with words already in it, such as after "Try in a conversation", now has its caret after them. Before, the command list could open over the words, and Enter ran its first row instead of sending.
- ca41a3d: The notice above split panes, such as the one for a window too small to split, is no longer drawn under the sidebar, back and forward buttons or under the window's own buttons.
- ca41a3d: Splitting a pane in a zoomed window now goes by the room the page has. Zoomed out, a split that fitted could be refused with "This workspace changed".
- ca41a3d: Cancelling the confirmation of a task you just made no longer deletes it when it was confirmed or changed somewhere else in the meantime, such as in a terminal. The task is kept and the app says so. `namzu/schedule/delete` accepts `unconfirmed: true`, which removes a task only while it is as it was created; an older engine refuses the request and keeps the task.
- ca41a3d: Typing no longer writes the drafts file for every key, which could stall the app on a slow disk. A draft is written a moment after you pause (within half a second while you keep typing) and before quit. A write that fails is shown as a notice.
- ca41a3d: The diagnostic log no longer records the engine's ordinary start notes as warnings with the reason "unclassified", so a real failure stands out. A warning or an error from the engine is logged as before, and no line's text is written to the log.
- ca41a3d: An engine that was put to sleep now stays asleep while the tasks list is on screen. The list read it again every two seconds, which started the engine right after each stop. While the engine sleeps the list shows the workflow runs it last read. Finished commands are held only by the engine, so they leave the list when it sleeps.
- ca41a3d: When a card is waiting above the message box, Esc now answers that card wherever the focus is, instead of stopping the whole reply. It does what Esc does inside the card: No to an approval, Skip on a question, Cancel on a review. On a plan it moves to the box where you say what to change.

  With no card, Esc stops the reply the same way the Stop button does, and shows "Stopping" until it has ended.

- ca41a3d: The desktop app lists every conversation, however many there are. Before, conversations beyond the first 20 saved folders dropped out of the sidebar after a restart, a new conversation could be missing once its tab was closed, and past 256 conversations and projects nothing of the app's state was saved. A conversation nobody has open is now listed from what was saved and starts its engine when you open it; the one folder that conversations of older versions shared still starts with the app. Past 200 conversations and projects the saved state is kept in two files.

  The command line's desktop host answers two new methods, `namzu/folders/search` and `namzu/folders/markdown`, so the app can search and export conversations in folders no engine was started in.

- ca41a3d: Picking a size for a model now redraws the ring of every other open conversation of that model, in
  other projects too.
- ca41a3d: A failed or refused step is now flagged on the line of its steps while the reply is still being written, and no longer opens every row by itself. A first red test run no longer pushes the conversation around.
- ca41a3d: When Namzu has a faster model to suggest for screen steps, a screen task no longer waits for your answer: it runs at once on the model already set, and the question comes after it. Nothing changes without your yes. In `decision` mode there is no question, because the model is picked for each task.
- ca41a3d: On macOS, a terminal opened on an engine the app had fetched by itself failed with a permission error, because the terminal helper was unpacked without permission to run. It is now unpacked able to run, and an engine fetched earlier is put right the next time the app uses it.
- ca41a3d: "Try again" is not offered for a message of which only the start is loaded.
- ca41a3d: Find in a conversation with Command+F (Control+F on Windows and Linux), Find Next and Find Previous, also under Edit and in the search box. Matches inside folded work and long messages are opened, and a search result opens at what was found.

  Long conversations are no longer cut to their latest part: "Show earlier messages" loads the ones before, including those from before a conversation was shortened, and a very long message has "Show the whole message". Messages from before a shortening can be read and copied, not forked or rewound from.

- ca41a3d: The message you send is drawn once, where it stays: it no longer disappears and comes back, and opening a conversation animates nothing.

  While a reply is awaited there is one mark, a word or phrase for what is going on and, after two seconds, the time, such as "Working · 11s". The word is `Working` unless there is something else to say: the message is still being sent, Namzu is waiting for you, a pause, shortening, a retry, the computer helper, a running step, thinking, or thirty quiet seconds. "Reading your message", "Writing the reply" and "Preparing the next step" are gone.

  A thread's panel opens with a closed line, "Instructions from the project chat", instead of drawing them as your message. A working thread's card shows a breathing dot and what it is doing. A thread you start from a single suggestion opens beside the conversation when there is room and you have not moved on.

- ca41a3d: On the first screen, the switch that was called Notifications is now named for what it does (the
  Dock badge and bounce on a Mac, the taskbar badge and flash on Windows) and says that notification
  banners are set in Settings. Your choice is unchanged.
- ca41a3d: The dot on a folded Projects heading turns to the waiting colour when a conversation inside is waiting for your answer.
- ca41a3d: When Namzu reaches for a file outside a project's folders, the approval card now offers the folder:
  **Allow once** allows that one request, and **Allow for this project…** shows the usual consent, gives the
  project the folder and allows the request. Work already running reaches the folder at once, so it
  stops asking. A drive, the home folder, a system folder or a hidden folder of your home folder is
  never offered, and no card appears in Full access, where outside folders are refused, or in a sandbox.

  SDK: a turn reads its `additionalDirectories` array as it is at each call, also when it started
  empty, so a caller can add or take out a folder while the turn runs.

- ca41a3d: **What breaks:** a hook or a tool server that a folder's own files add or change no longer runs until you approve it. This also holds for unattended runs (`exec`, scheduled runs): they skip it and say so.

  **What to do:** approve it once, when the terminal or Desktop asks, or with `namzu hooks approve [id...]` (`namzu hooks approve --yes` in a setup script). `namzu hooks off <id>` turns one off, and `namzu hooks` shows each id.

  This covers the `hooks` and `mcpServers` of `namzu.config.json`, `.namzu/settings.json` and the local settings files, and the hooks of the folder's skill and agent files.

  - **What you already have keeps running.** In a folder that is already trusted, entries in files unchanged since your first start of this version are taken as approved. A file changed after that is asked about, including entries in it that stayed the same if the folder had not been opened yet.
  - **Trusting a new folder** approves what the screen lists. Anything beyond what it shows is asked about one at a time. Desktop's trust dialog lists the tool servers a folder can start.
  - **In a trusted folder** the terminal asks before the session starts (`y` run it, `n` not now, `x` turn it off). A running conversation asks with a question card, which starts on "Not now", ignores approving keys for a moment, and lets a number key only move to its row. Desktop's Hooks settings have Approve, Turn off and Turn on.
  - **An approval covers the declaration as listed**, not the contents of a script it calls. A different command under the same server name is asked about, and a server that a profile and the default configuration declare differently is approved once for each. Project skills found during a conversation and changed skill or agent files are asked about too.

  Hooks in your own config, the managed file and plugins are unchanged, and so is the approval of `.mcp.json` servers. An older Namzu sharing the same home ignores the new approval records, so it still runs such entries without asking.

- ca41a3d: Project instructions you are writing on a project's Context tab are no longer thrown away. Switching to Threads, opening a thread or going elsewhere in the window keeps the text until you save or discard it, and a quit still asks about it. If the instructions file changes while you write, your text stays and you can look at the file's new text, save over it or discard yours. The Memory page's editor now does the same instead of replacing your text with the file's.
- ca41a3d: **Changed default:** the computer is now kept from idle sleep while a scheduled run is working, on battery too. The display still turns off, closing a laptop lid still sleeps, and nothing wakes a sleeping computer.

  **To keep the old behaviour:** for runs on macOS and Linux, set `keepAwake: { scheduledRuns: false }` in your `config.yaml`; `keepAwake.onBattery: false` limits it to mains power instead. The Desktop app holds the computer by its own switches, which editing `config.yaml` does not change: turn off "Keep computer awake while Namzu works" (it covers conversations too) or "Keep awake on battery power" in its Settings. Those switches also write the two values above.

  A run uses `caffeinate` on macOS and `systemd-inhibit`, where it exists, on Linux. A run on native Windows or in WSL holds nothing itself; on Windows the running Desktop app holds the computer awake while the run works. "Keep computer awake", for as long as the app is open, is a separate switch and stays off unless you turn it on. A project file cannot set `keepAwake`.

- ca41a3d: **What breaks:** the computer tool (`createComputerUseTool`) no longer answers with a picture of the whole display when the window it works in cannot be captured or was closed. It says so instead, and the display is shown when the model asks for it with `display_reason`, which a host can put to the person. There is no option for the old fallback: a caller that wants the display passes `display_reason`.

  What the person allowed, refused or removed now holds for the whole reply.

  - `looksBeyondWindows` also reports an action that would end in a picture of the display.
  - An application denied while a batch runs is refused before its next input. A window another application opens during a batch is counted, not named.
  - `BrowserWindowAnswer` accepts `allow-once`: a yes for the call that asked only. Full access answers browser questions that way, so it leaves no approval behind. A host that switches over this type should handle the new value.
  - `query()` and agent configs accept `outsideRootRefused`, asked at every call, so "Files outside the project: Refuse" chosen mid-reply applies at once. A browser or screen setting tightened during a reply stays tightened until the next message.
  - Removing an application or an allowance while an approval card is open, or while an earlier request is still being handled, no longer brings it back or widens what the card says.

- ca41a3d: The keyboard moves between conversations. Cmd+Shift+] and [ (Ctrl+Shift+] and [ on Windows and Linux) go to the next or previous conversation in the sidebar, and Cmd+[ and ] (Alt+Left and Right) go back and forward, as the two header buttons do. With conversation tabs hidden, Cmd/Ctrl+1 to 8 open that row of the sidebar and 9 the last, instead of stepping tabs that are not shown; Ctrl+Tab still reaches terminals and unsent drafts. All of them can be changed in Settings under keyboard shortcuts.
- ca41a3d: A commit made from one window now clears the pull request's checks verdict in every window. A message held because you are offline is sent by itself only if its words, files and destination are still what they were when you pressed Send; otherwise it stays in the box for you to send. Closing a window no longer loses a Quick Entry message that was not sent: another window, or the next one you open, shows it with its files.
- ca41a3d: Small repairs to waiting messages, notifications, split windows and files added from another pane. A restart for an update now also waits while you answer a question or while a command is still starting.
- ca41a3d: Reopened conversations read as they happened: no sentence is shown twice, stopped and delegated replies keep their progress notes, and searches and decisions stay in their places. Copy and Read aloud take the whole final answer. A plan with no saved decision is not called approved, a very long saved question is shortened (also by `admitToolFacts` in `@namzu/sdk`), and a file's chip no longer appears above the message that asked for it.
- ca41a3d: Scheduled tasks: what is refused or fails after you answer a waiting run in the terminal now counts in its history; a wait that has run out of time can no longer be answered; runs recorded by an earlier version open in the folder they ran in; and setting the clock back no longer silences run notifications.
- ca41a3d: Waiting work in project conversations and scheduled tasks:

  - A half-written answer or note stays on its card while you look at another request.
  - A scheduled run you already answered no longer asks for you, one that waits is counted on the app icon, and its conversation opens up again once it finishes. A rerun of a finished task that waits shows under Needs attention.
  - Quitting on Windows, and restarting to update, check for scheduled tasks that are still running before they go on.
  - Writing to a finished thread no longer hides the steps of the work it then does.
  - Project conversations left open no longer keep their idle engines awake.
  - Scheduled results keep their place among later thread reports, and a folded line no longer counts the threads shown as cards.

- ca41a3d: On macOS, the computer tool reaches message boxes nested more deeply and captures a window at its own display scale. Protected fields no longer expose their values or accept direct writes. With `requireFocusedWindow`, a batch stops after `type_text` or `set_value` when a click, invoke or Return follows: check the draft first and send it in a separate call.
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

- ca41a3d: Asked who it is, live voice and the typed question about the screen now answer with the app's own
  name instead of another product's.
- ca41a3d: Live voice that shares your screen sees all your screens: the one you are working on large, and each screen as a small numbered picture. It can bring another screen up, and it follows your pointer from one screen to another. You are asked before anything of another screen is sent, and can keep it to the screen the bar is on ("This screen only"). The Denied apps list holds on every screen.
- ca41a3d: New on macOS (the app has to be built from source; the published installer is for Windows): a live voice session that shares your screen can work the Mac for you and draw on it.

  **With Full access (on by default)** the voice model clicks (also right, middle, double and with keys held), drags inside one window, scrolls, types, presses keys and shortcuts, opens apps and links, and reaches the menu bar, the Dock, menus, system panels and notifications. Your pointer does not move. What it cannot do this way, such as dragging between apps, it starts as a task on your selected model.

  **What asks first.** The model is told to mark a press that would send, post, share, delete, pay, sign, install, grant access, sign out or change credentials, and a marked press waits for your yes on a card. That is the model's judgment, not a guarantee. Keys, Return and Delete among them, and typed text get no card.

  **What it does not do.** No typing or keys into terminals or remote desktop apps, or while a password field has the keyboard. Nothing in denied apps, Namzu's own windows, macOS sign-in and consent windows, or on a locked screen. In code editors it types only where their built-in terminal does not have the keyboard, and in some editors never. The browser setting "Only look" keeps typed text and other keys out of browsers; page keys (Space, the arrows, Home, End, Page Up and Page Down), clicks, drags and scrolling still go through.

  **Stopping.** Press Escape once to interrupt, twice within a second to end the session, or use Stop. When you press a key, click or scroll, what was planned is not sent; it goes on from a new picture once you stop. Moving the mouse alone does not interrupt. Words already being typed are not cut when you speak again, which drops what was planned after them, or by a new task, which starts once they are out. An action is reported as interrupted by you only when you stopped it, by your keyboard or mouse, Escape, Stop or by saying so; anything else that cuts one short is told to the model as failed or out of date, with a note to look before doing it again. The diagnostics log says what stopped an input.

  **With Full access off** it does not work the screen by itself: each task it proposes waits for your approval.

  **Drawing.** It can put labels, shapes, freehand ink and panels on the screen. They stay until you ask to clear them, press Stop, or the voice session ends. With your pointer over a panel, a button on its top left corner closes it; near a drawing, a button just up and left of it erases it. At an edge of the screen these buttons stay inside it. One Escape leaves them on screen, and so does a muted voice that ends by itself.

  **Permissions.** Allow the microphone and Screen Recording for the desktop app, and Accessibility and Screen Recording for "Namzu Computer Use". During a session that helper watches key presses only to tell your keys from its own; it reads no characters.

- ca41a3d: New in the desktop app: talk to the Computer Use bar. Nothing is heard or shared until you start it.

  **Two voice sources.** "On this device" turns speech into text with a downloaded model, and the task runs on your selected model. "Subscription" is a live conversation with ChatGPT and sends your microphone audio there. It needs a paid ChatGPT plan, uses that plan's allowance, and needs "Keep listening after each request" (on by default). Without screen sharing it also needs the Codex CLI installed and signed in (on Windows the `codex.exe` program, not an npm `.cmd` wrapper).

  **Screen sharing** is for macOS 15 or later with computer use turned on; the published desktop installer is for Windows, so on a Mac the app has to be built from source. It sends your screen, or your screens when you have several, and your microphone live to ChatGPT, with the ChatGPT sign-in you use in Namzu or Codex. While a denied app shows on a screen, a black picture is sent in its place. "Ask about screen" shares the screen for one typed question, without the microphone and without running anything.

  **What else is sent.** A shared-screen session also gets your standing instructions from Settings (the first 4,000 characters), not project instruction files. "Remember recent voice sessions", off by default, adds excerpts of the stored voice history, words you said or typed, tasks, answers and steps: up to 10 entries of 200 characters each from up to 5 sessions of the last 14 days, about 2,600 characters in all, and only from sessions held under the same ChatGPT account.

  **Control.** The microphone button starts voice, cancels it while it connects, and then mutes and unmutes (Cmd or Ctrl+Shift+M while the bar has the keyboard); it moves with your level while it hears you. Once you mute, nothing more you say is sent; what you said just before still is. One Stop button, there while voice is on or a task runs, ends the task, voice and screen sharing together. A muted voice with nothing left to do ends by itself, sharing included, after running work is over; its last answer and drawings stay. With "Keep listening after each request" off, the microphone button shows a square that finishes the dictation and sends it, and Escape discards it. Nothing from the microphone is sent while you type in the bar, and while sharing the screen you can say you are done to end the session. The bar remembers your last voice choice, including screen sharing, once its microphone has listened, but listens only when you start it. Choosing a voice after the "Start talking" key starts the microphone only and offers screen sharing next. If "On this device" is saved and its model is not downloaded, the bar asks which voice to use again. Choose the microphone in Settings; the system default takes over if it cannot be used.

  A dropped or expired session reconnects by itself, up to six times in a row (the count starts again after 30 seconds of listening), and nothing said or shown in the gap is sent. It does not reconnect after a refused sign-in, a used-up allowance, a changed ChatGPT sign-in, a refused microphone or an end you asked for. A used-up allowance says when it returns, if the service says.

- ca41a3d: Choose compatible local transcription models, voices and screen models in the model library. A task typed or spoken in the Computer Use bar can go straight to the screen model you chose when it is from the same provider as the conversation's model. Ollama clients can opt into tool calls with `enableTools`. Existing clients keep their previous behavior.
- ca41a3d: A long message of your own, such as a pasted brief, is now cut at about 300 pixels with "Show more" under it, so it no longer pushes the reply screens away. All of the text is one click away and is copied whole.
- ca41a3d: A paste (or a dragged stretch of text) too long for the message box is now attached whole as a text file instead of being cut off at 50,000 characters. With an assistant that takes no attachments, the box still cuts it and says how much was left out.
- ca41a3d: A paste too long for the message box, which is attached as `pasted-text.txt`, is now kept with its draft or waiting message across a quit or a crash. It used to disappear, although it was the only copy.
- ca41a3d: Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

  For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

  On Windows the default driver shows the primary display only, so the others are shown and clicked by the native helper, or by PowerShell without one. The x64 Desktop installer carries the helper. The npm packages do not, so there it is PowerShell unless you point Namzu at a helper yourself; the list of displays is read once, behind the start of screen control. A helper is downloaded only where a release pins one. With the pinned driver the list is refreshed in the background, so a display plugged in during a session may be named one screenshot later. On macOS, making another display the primary one during a session no longer leaves clicks on the old display's scale. The Mac helper now tells its connections about every change of the displays; it has to be rebuilt to give displays their own names and to announce changes; an older one lists them as "Display 1", "Display 2" and keeps the list it first gave until a picture no longer fits it.

- ca41a3d: If you build the app for macOS yourself: a project's engine is no longer stopped after a minute away because the computer was wrongly read as low on memory, so going back to another project no longer waits for it to start again. Engines still stop after 15 minutes unused and when too many are awake.
- ca41a3d: On macOS, Computer use can now show which permissions Namzu Computer Use still needs. Open the relevant System Settings pane and drag the helper there, or show it in Finder. You choose whether to grant each permission.

  The new `readMacHelperPermissions()` function prepares the local helper and returns its application path and the current Accessibility and Screen Recording permissions. Checking does not request access or capture the screen.

- ca41a3d: On macOS, text and keys for a window are no longer sent while the app's keyboard is in another of its windows; they are reported as not sent. Text with a tab or return stops if the app or window changes after it.
- ca41a3d: If you build the app for macOS yourself: New conversation and Search now have separate rows when the sidebar is collapsed.
- ca41a3d: If you build the app for macOS yourself: the Control keys work in text boxes again. Control+N, K, B, O and P move and edit where you type instead of starting a conversation, opening the command palette, hiding the sidebar, adding a project or opening "Go to file", and Control+F moves the caret in Settings. Use Command for those actions, or set your own binding under Settings, Shortcuts.
- ca41a3d: The menu bar and the tray icon offer the basic actions. On a Mac (the app has to be built from source there): New conversation, New project and Add folder under File, Back, Forward and Toggle sidebar under View, and Check for Updates in the app menu where the copy can update itself. Back and Forward are greyed out when there is nowhere to go. The tray has New conversation and Quick Entry. A row chosen while no window is open opens one, and Settings and Keyboard shortcuts now do too.
- ca41a3d: Stopping all computer use in a project conversation now also keeps its threads from starting a reply afterwards: what they end with is written as a line until you write again. A thread's question no longer counts as one the conversation asked.
- ca41a3d: A message now appears in the conversation the moment you press Enter, drawn quieter until the app has accepted it, and the box is free for the next one. Stop (or Esc) works from then on, and gives your words back if nothing was sent. If a message is refused while you have already typed something else, it stays in the conversation as Not sent, with Send again and Put back in the box. An Enter that cannot send now says why.
- ca41a3d: Changing the model while a reply runs no longer stops you from adding messages to it.

  - What you add to the running reply keeps its model. A note above the box says the new one starts after it.
  - A waiting message keeps the model it was written for and starts on it. Its row names the model when that differs from the running reply's.
  - A message you release with "Resume" or "Send now" after a stop uses the model chosen in the box then.
  - A waiting message that cannot start, and whose words cannot go back into the box, stays in the list instead of being dropped.

- ca41a3d: On a Mac (the app built from source), Namzu no longer leaves the Dock, the app switcher and the menu bar while it is running. It happened as soon as one of its floating windows was first made, such as the working pill or the recording control, and lasted until the app was restarted. Those windows still stay on every desktop and above full screen apps, and the pill's buttons take the first click while another app is in front.
- c1e41a2: The message box stays in place while a new project's chat opens and while a conversation is read again after its engine came back. Letters typed in that moment went nowhere before, and the box had to be clicked again.
- ca41a3d: **What breaks:** a sign-in you made in Namzu is now the one Namzu uses, so if you also have one in Claude Code or Codex, the account in use can change when you upgrade. Before, the Claude or ChatGPT/Codex sign-in borrowed from Claude Code (file or macOS Keychain) or from Codex came first.

  **To keep the borrowed account:** run `/logout claude` or `/logout codex` (or `namzu auth logout claude|codex`), which removes Namzu's own sign-in.

  The terminal and Desktop share this rule. Two exceptions keep the borrowed sign-in first: a Namzu sign-in that has ended and cannot be renewed (including one whose renewal the service has refused; that shows once, and the next start uses the other sign-in), and Namzu Desktop's sign-in read from a WSL terminal. A refused Namzu sign-in no longer moves to another Claude Code session by itself; sign in again, or log out. An older Namzu sharing the same home still takes the borrowed sign-in first.

  Also:

  - After signing in, the conversation keeps its provider and model. It moves to the service you signed in to only when there is nothing usable, and saves that choice. One line says what happened, and an `/auth` account of that service stops being used.
  - After `/logout`, a running session goes on with Claude Code's or Codex's sign-in where there is one.
  - `/login claude` and `/login codex` start that sign-in.
  - `l` also works where Namzu asks you to choose between sign-ins it found.
  - A refused sign-in, key or helper key each say so and name what to do. A sign-in that cannot start or finish because ChatGPT or Claude is offline, slow, busy or refusing says which.

- ca41a3d: "Summarise at" is not shown while the next message goes to another model than the one the figures are
  for, or while Auto picks the model, so a size cannot be saved for the wrong one.
- ca41a3d: The diagnostic log no longer records an ordinary answer as a failure. A plugin list or a model list that carries a short note (for example "No plugins are installed for this project.") was written as a warning with the reason "unclassified"; such answers are no longer written to the log at all. Real failures are logged as before.
- ca41a3d: What the model writes while it works now stays on the screen, between the steps it took. Each run of steps is one closed line between those notes, and opens to its rows. Before, the notes moved into one folded block for the whole reply and the last two steps were listed under it.
- ca41a3d: Nothing is sent later or somewhere else than you meant. A message you pressed Enter on while offline is now sent only if the words, files, model and conversation are still the same when the connection returns; otherwise it stays in the box and says so. A conversation whose model's service is signed out or not running keeps that model and tells you why it cannot send, instead of moving to another one. If you relied on the switch, choose another model once.
- ca41a3d: Older conversations stay reachable in the desktop sidebar. Recent conversations now counts only the rows it shows itself, starts with ten and has "Show more", and a project with more than 100 conversations offers "Show more" after its list, which lists the next hundred. A project's "Archive conversations" takes all of its conversations, not only the listed 100, and its count says so. For hosts of the CLI: `namzu/conversations/list` accepts `limit` and `moreRow`; without them it answers as before.
- ca41a3d: An older Namzu Desktop keeps working as it did with a newer engine. After it signs in, a conversation that was already open is built again at its next message, so it does not stay on the account before. Its plugin switch in the message box's + menu changes that conversation only and saves nothing. A new app saves the switch, and says it holds for this conversation only when the engine cannot save it.

  For a program that drives `namzu acp --desktop`: an engine that can save a plugin switch answers its plugin lists with `saves: true`. After `namzu/providers/refresh`, an open conversation whose sign-in or keys changed is rebuilt at its next message, unless the request says `signedIn: false`.

- ca41a3d: A damaged saved file no longer costs every draft, title and pin. A missing or unreadable attachment, or one bad record, now leaves everything else in place: the app says what did not come back and keeps the original file beside the new one. A file written by a newer Namzu, or one that cannot be opened, is left exactly as it is, and the app says that changes to drafts, titles and pins are not saved until that is solved.
- ca41a3d: When the first thing Namzu does with your screen names the window it works on, the desktop app now asks once, "Allow Namzu to see and use that app", and says the picture goes to your model provider, instead of asking for the screen and then again for the app. Listing windows or looking at the whole display still asks on its own, as before. The terminal is unchanged.
- ca41a3d: The sidebar says a conversation's state once. A project's row no longer wears a "Running", "Waiting" or "New reply" badge: with the project open the conversation's own row carries the mark, and a folded project carries one small mark without words. The project's row also marks what has no row on screen, such as a conversation behind "Show more" or the project's threads.
- ca41a3d: The permission card is one surface: the question and the path are plain lines, and only the change or command has a ground of its own. Warnings such as "Outside the project folder." are unchanged. A step row no longer adds "Failed", "Declined" or "Cancelled" when its own words already say it. Other boxed paths and warnings (folder access, undo, an unconfirmed scheduled task, the header of a code block) lost their fills in the same way.
- ca41a3d: A plugin switch in Namzu Desktop now means one thing wherever it is pressed: the choice is saved. Before, the switch in the message box's + menu held for that conversation only and was forgotten when the engine restarted. It now also applies to new conversations, and a plugin you turn on there stays on until you turn it off. Turning a plugin off on the Plugins page no longer asks first. A plugin installed for a project is switched in this computer's file for the folder, never in the file the project shares. The terminal app is unchanged.

  For a program that drives `namzu acp --desktop`: `namzu/plugins/set_enabled` takes an optional `save: true`. With it the choice is saved as well as applied, and the request fails, changing nothing, when it cannot be saved; without it the switch holds for that conversation only, as before. Its reply carries the same rows as `namzu/plugins/list`; a row the open conversation has not loaded carries `loaded: false`. `namzu/plugins/enable` also writes this computer's file for the folder when another file there would otherwise still decide.

- ca41a3d: The gear at the top right of a conversation is gone, so the one gear left, at the foot of the sidebar, always opens the app's Settings. Project settings stays in the project's menu in the sidebar, on the Projects page and in the menu beside an open project's name.
- ca41a3d: A reply cut off by the network is explained once, also when a tool run by the AI service was in progress, and a retry that succeeds no longer credits the model that refused the earlier attempt. `ProviderErrorInfo` adds the optional `textShown`.
- ca41a3d: The app uses one word for a conversation. Where it said chat or session for one, it now says
  conversation: "Archive conversations", "No conversations yet", "New side conversation", "Project
  conversation", "Open conversation" on a scheduled run. The right panel is "Details". A conversation
  without a project is listed under "No project", as the sidebar already had it. Threads are still
  called threads. Nothing stored changes.
- ca41a3d: The file panel can open a document in the program your computer uses for it. "Open in default app" is offered for pages, documents, pictures, sheets and slides, and the Open button goes there for a Word, PDF, spreadsheet or picture file. Programs, scripts and Office formats that can carry macros are never handed to the system, also when a link with a harmless name points at one. "Open terminal here" is no longer offered on macOS and Linux, where it could only answer that it is not available.
- ca41a3d: The app now opens on a new conversation with the cursor in the message box, instead of a page that asks you to add a project; closing or deleting the last conversation does the same. No project is needed to write and send a message. A project can be picked in the bar under the box at any time. The box stands in the middle of the pane's height, the top bar counted, with the heading above it and the ideas below; a banner at the top of the pane does not push it down where there is room. The heading is set in the same face as the Namzu name in the sidebar, project names included; a name with a letter that face lacks is drawn whole in the interface face. The box on this screen is two lines of writing with the add button, the microphone and send in a row of their own inside it, and it grows downward with a long message; the column it shares with the heading is narrower than a conversation's. In a conversation the box stays one row and takes the same two parts when the words no longer fit on it or a file is attached, except in a short pane. The add menu opens under the box on this screen, and a click on an empty part of the box puts the cursor in it.
- ca41a3d: A reply that a network outage stopped now continues by itself when the connection comes back or the computer wakes. Before, after about three minutes offline it waited for you to press Try again. It goes on once, the same way Try again would, and only where that is safe: not after you stopped it, sent another message or continued without it, not while it waits for you to do something, not where the service had already run a tool in the cut reply, and not in a project with "Continue automatically" turned off. While you are waiting the card says so. `namzu/sessions/retry` accepts `afterOutage`.
- ca41a3d: Sending a message no longer puts up "This conversation’s attachments changed while loading. Try again." when nothing is wrong. The same holds for the message about message settings changing while loading, which could appear when a setting was changed, or a conversation left, before its settings had been read.

  Opening a conversation no longer puts up "This conversation changed while it was opening. Try again." when its engine started, its project changed or a saved key changed during the opening: the app reads the conversation again by itself, and words already in the message box stay there. A reply that starts while the conversation is being opened no longer fails the opening either. A message remains only when the conversation keeps changing through several reads.

  Around the same moments: a tab closed while its conversation was still opening stays closed; choosing a conversation another pane holds no longer leaves this pane loading; unsent words stay in the box when saving them fails, and a conversation that comes back to a pane shows the words last written in it; and the place you were reading is restored after a slow opening.

- ca41a3d: The page options of the built-in browser can now copy the link, save a screenshot, print the page and open it in your default browser.
- ca41a3d: A waiting message that was held back, because the reply before it was stopped or failed, now runs only when you run it. Before, it ran by itself after your next successful reply, and "Send now" took every earlier waiting message along with the one you picked.

  - Held messages are marked "Paused". "Resume" under them releases them in order.
  - "Send now" sends only the message you press it on.
  - A message released this way uses the permission mode shown in the message box, not the one it was written under.

- ca41a3d: A message added to a running reply now keeps track of the text you pasted into it, as an ordinary send does, so the model reads it as pasted material and not as your own instructions. `namzu/conversations/input` takes an optional `pasted` list of ranges, and its status answer says `pasted: true` where the host takes it.
- ca41a3d: A plugin or skill row no longer says where it came from twice: "Installed locally" and "Built in" stand once on the row.
- ca41a3d: A connector defined by one of your profiles is shown as that profile's, without Edit and Remove. Before, Remove on it deleted your own connector of the same name, which is a different definition. The tool server listing has a new `profile` field on such rows.
- ca41a3d: A folder removed from a project now stays removed. Conversations opened afterwards no longer get it
  back, a conversation already open drops it before its next reply starts, and removing it in Edit
  project stops the work set to run in it. A project that is paused or not connected is no longer
  overwritten by the New project form when its folder is chosen again. Desktop also asks the engine
  about a project's threads again, so it no longer sleeps or quits over working threads without a word.
- ca41a3d: A project's further folders now reach its threads and other helper agents, which are also told about
  them. A folder added to a project arrives in open conversations with their next reply, and one taken
  away leaves at once, also for work already running. Approval cards no longer call a file in one of
  these folders outside the project, show the change to it, and the schedule tool counts them too.

  The terminal's helper agents now reach the folders added with `/add dir` or `--add-dir` as well.

  SDK: `QueryAgentConfig` takes `additionalDirectories`, passed to each run.

- ca41a3d: A new conversation now starts in the permission mode you last picked in that project (Ask first,
  Edit automatically, Auto or Plan only) instead of always Ask first. Full access is never carried
  over: you choose it for each conversation. Pals, scheduled tasks and conversations already going
  are not affected. The "Default permission mode" row, which only the terminal app reads, is no
  longer listed in Settings.
- ca41a3d: - A thread resumed after you narrowed the permission mode runs under the new mode, not the old one.
  - A thread you just messaged or resumed counts as running work, so quitting asks first.
  - After Stop, Stop on a retried reply, or Stop and archive, a thread that ends no longer starts a reply.
  - Removing a folder stops the running replies and background commands of the whole project, wherever they started. An engine that cannot take the folder away while it runs is restarted.
  - Opening a waiting thread shows that thread's own request.
  - A thread can be stopped from its own panel.
  - Project settings no longer asks for an engine restart after a folder change the engine already took.
  - Threads queued behind a paused thread's files no longer keep the computer awake or hold back updates.
  - A folder's own instructions file is no longer shown as its goal, and every project edits its instructions in the Context tab. An empty folder offers starters that fit it.
  - Editing instructions longer than the limit no longer cuts off the end of the file. Saving waits until the text fits.
  - A thread resumed, or a report started, right after you change the permission mode waits for the engine to take the new mode.
- ca41a3d: The pull request number under the message box now opens a panel that lists the failing checks by name and the review comments that are not resolved, with their files and lines. Fix writes the ones you choose into the message box; the words other people wrote go in as a block of their own, marked to the model as material and still so after a restart, and nothing is sent, replied to or pushed. Such a message is sent from the app even where the terminal is chosen. A message that comes back to the box ahead of newer words keeps every quoted and pull request block marked. The panel closes when the branch changes, and comments already read are kept when reading further ones fails. "Open in browser" moved into the panel. It needs the GitHub command line tool, signed in, as the pull request chip already did.

  New engine method: `namzu/project/pr-review`.

- ca41a3d: Quick Entry no longer throws your words away when you click elsewhere: it hides, and the shortcut or the tray brings it back as it was. Escape discards. It takes several lines (Shift+Enter), and files and pictures you paste or drop onto it, each shown with a way to remove it. It says where the new conversation will be and starts it only there. If something cannot be sent, the box or the conversation keeps it and says why. A paste too long for the box becomes a text file, and one message can now be as long as the message box holds, not 4,000 characters. A file or folder you bring that already lies inside that project's folders is named by its path instead of copied, as in the message box. A command or a skill of yours runs from Quick Entry only when you typed its `/name` there; a pasted line is sent as text.
- ca41a3d: A Quick Entry line, "Try in a conversation", "New skill" and the other actions that bring their own text no longer write into a message box that already holds words or files; they open a new conversation and leave the unsent one as it was. Before, a Quick Entry line could replace half-written text and be sent with the files attached to it. If the line cannot be sent, Namzu says so and keeps it.
- ca41a3d: The buttons on the Projects and Recents headings in the sidebar now show when you point at the heading or reach it with the keyboard. A filter or the archive view that is switched on keeps its button in sight, and with no project the plus stays.
- ca41a3d: Screens that offered one action twice now offer it once. With no project in the sidebar, the "Add new project" row is gone; use the "+" beside Projects. The empty Scheduled page no longer repeats "New task" with a second button, an empty terminal pane leaves "New terminal" to its "+", an empty project files panel leaves "Upload files" to its "+", and the Plugins page shows "Add marketplace" once. When the time to add a removed project back has run out, the message now says to search for "existing folder" to choose it again.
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

- ca41a3d: Quitting, or closing a window, now asks about everything it would lose or stop, and names it: unsaved file edits, project instructions and settings, a side conversation, a Quick Entry message or Computer Use bar words that were not sent, attached files and recordings that are not kept, a terminal you used, voice input under way, and a commit, sign-in or engine update still under way. Stay keeps all of it. Where the unsaved work can be saved (file edits and project instructions) the question also offers to save it first. A waiting message is no longer called kept when a file of it is not. A shell nobody typed into asks nothing. Restarting without extensions asks the same way. Two windows saving the same project instructions no longer overwrite each other: the second is told the file changed and stays unsaved.
- ca41a3d: Quitting while a window was still asking for something could break that window's page just before it closed. Such a request is now answered as refused instead of with an empty result.
- ca41a3d: Opening or folding a project, folding Projects, or pressing Show more under a project no longer changes Recents. Recents now lists your recent conversations whether or not a project above also shows them, so one can appear in both places; only the row you opened it from is highlighted. Pinned conversations are listed under Pinned only, no longer also under their project; where there is no Pinned group (a Needs you or Running filter, the archive, or grouping set to None) they stay under their project. While "Project overview and threads" is on, a project's own conversation is opened from the project's row and is not listed in Recents.
- ca41a3d: Removing a project no longer writes an error to the log when the window asks for that project's message settings as it goes.
- ca41a3d: Editing your last message now replaces it. Edit puts the words and the
  attached files back in the message box; sending takes the place of that
  message and its reply, and Cancel edit leaves both as they were. Only the last
  message can be edited, and files the earlier reply changed stay changed. With
  an older engine, or where a message cannot be replaced, Edit copies it back
  and sending adds a new message. An update does not restart while you are editing.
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

- ca41a3d: A reply gives you more to do with what is in it. Under a table are buttons to copy it (formatted for a document, tab-separated for a sheet) and to open it large. A right-click on a file link offers to open the file, show it in its folder, copy its full or relative path, or copy what it holds.

  Copying a whole reply now also keeps a table's empty cells and empty rows, so pasting it into a sheet leaves every value in its column.

- ca41a3d: Trying a reply again now goes by what the message box shows at that moment. If you switched from Full access to Ask first, the retry asks, and a mode changed while a reply is still being made ready applies to that reply. Messages queued during a retry start when it succeeds and stay waiting when it fails, and Send now works during it. Pressing Stop also holds back a follow-up that was still on its way. Retry and Send again keep what you pasted marked as pasted.

  Switching to Full access now answers a Computer Use question already on screen. After you replace or remove a saved API key, an open conversation uses the new one from its next message; one with background work still running changes once that work ends.

  An update no longer restarts over an unsent screen recording, copied document, large picture or half-edited waiting message. Editing a long last message after a restart brings its pictures back. A token limit written for a workflow, such as `+500k`, inside an attached file is no longer taken as yours.

- ca41a3d: A scheduled run that fails before it does anything is now tried again after 5, 15 and then 30 minutes, when the cause may pass: no sign-in for the provider, a network or provider error, or a tool server that is not there. A run that called any tool, one you started by hand and one with a changed folder or settings are not retried. A waiting retry is dropped when the task's next time comes first, or when the task is switched off or changed.

  The run and its retries count as one failure toward the automatic pause, and are told once. History marks the retries and says when the next one was set; the task shows when it will try again, and Run now does not wait for it.

- ca41a3d: Repairs to notices, Quick Entry and forms. A conversation behind a maximised pane notifies, turning a kind of notification down withdraws what was waiting, a scheduled run that asks is told once, and a reply's words are not shown on a locked screen. Quick Entry keeps a message that could not be sent, with its files, until you send or discard it, and never moves it to another project unasked; a message with files goes from Desktop even when new conversations open in a terminal. Add folder no longer throws away a half-filled new project form, Go to file no longer takes the keys from an answer you are typing, and a plugin switch shows the saved value.
- ca41a3d: A code review can be asked for from the app. `/review` in the message box, or "Review…" in the Changes view, offers the uncommitted changes, a branch or one commit, also on the new conversation screen; `/review` followed by your own words sends those words, with the lines and comments you added to the message. In the reply to such a review, a `file:line` link to a changed file, one removed or renamed since included, opens it in Changes on what was reviewed, at that line. In any reply, a name without an extension given with a line, such as `Dockerfile:12`, now links to the file when there is one.

  `/review` in the terminal and in the app now asks for each place to be written as `path:line` in backticks. The host gains `namzu/project/review`, which returns the message a review sends or the reason there is nothing to review.

- ca41a3d: Arabic, Hebrew, Persian and other right-to-left text now reads correctly in the desktop app. Every text box, your messages, replies and documents (with their lists, quotes and tables) and the names in the sidebar and tabs take the direction of their first letter, and so does each item of a list, with its marker beside it. Code stays left to right.
- ca41a3d: A message waiting behind a running command now says which command it waits for. "Run in background and send now" moves the command to the background, where it stays listed and can be stopped, and lets the message through. Nothing moves unless you press it.
- ca41a3d: Run now starts a task that is switched off or finished, as long as it is still confirmed and not past its end date. It runs once and the task stays off or finished. `namzu schedule run <job>` does the same, where it used to refuse.
- ca41a3d: One saved file that cannot be opened no longer hides every draft and title: what the other files hold is shown, nothing is rewritten, and the notice names what is missing. A file a newer Namzu wrote is left as it is, and damaged attachment data is copied aside before it is repaired.
- ca41a3d: The window no longer stops while drafts and waiting messages are saved: both files are now written off the main process, in order, and everything still waiting is written before the app quits or the computer ends the session. A message is on disk as possibly sent before the engine is asked, so a crash at that moment neither loses it nor sends it again. A save that fails is said once, instead of failing the action you took. Conversations nobody has on screen let go of their history (beyond the ten most recently used, or after three hours) and read it again when opened. A line in the log about a frozen window now says how much processor time the app used, what it was doing and whether the computer was asleep.
- ca41a3d: The card of a scheduled run that waits has a second yes, "Accept for later runs
  too", which saves the rules listed above the buttons to the task. The task's
  page lists them and can remove each one.
- ca41a3d: Scheduled tasks can be changed in a form that opens filled in; you read what saving will confirm before you save. Every run in a task's history has an Open button, including runs that were put in the archive. Conversations made by scheduled runs carry a clock mark and show as unread when a run ends. A task's page shows its notes, changes its runs suggested and changes waiting for a run to end, each with a way to answer.
- ca41a3d: The "Set up manually" form can save a task that runs only when you run it.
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

- ca41a3d: A scheduled run that waits for you now carries the same mark in the sidebar as a thread that waits, and its project says a conversation is waiting. A scheduled run at work counts as running work: an update waits for it to finish, and on Windows, where quitting would end a run the app's own scheduler started, Namzu asks first. A run's conversation that was read again after the scheduler moved it on no longer misses the first lines of your next message.
- ca41a3d: The desktop app no longer offers "Allow for this conversation", which answered most later questions, deletions and commands included, with nothing on screen to say so or to undo it. A card now offers only what it names, such as commands starting with `git commit`, pages on one site, one connected tool, or all file edits (which switches the conversation to "Edit automatically"). What was allowed is listed in the conversation details with Remove, lasts until Namzu closes, and is never written to a settings file.

  The engine adds `namzu/session/conversation-allows` and, on each permission request, what would cover a call. A desktop app with an older engine offers no standing yes; an older desktop app with this engine works as before. The terminal is unchanged.

- ca41a3d: **What breaks:** computer use now refuses input it allowed before.

  - It clicks but does not type in VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Use the file and shell tools for what was typed there before.
  - On Windows without the computer driver, the window in front is now read before typing: nothing is typed into a terminal or an editor there, and typing is refused when that window, or the program it belongs to, cannot be read (keys that only move a page still go to a browser that may only be looked at). With the PowerShell backend each click or keystroke takes about a second longer. A `ComputerUseHost` of your own that sets the new `capabilities.frontWindow` gets the same refusals, so its `listWindows` has to name the application in front.
  - A control named by reference is checked even when its window was never listed, and is not acted on when its application cannot be told. On a host that lists no windows, its `ui_snapshot` has to name the application.

  A drag is now checked at both of its ends. With a Denied apps list, a click or drag that follows another step in the same batch is judged again by the window then under it. On a Mac set to another language, an app whose name the system translates is also judged by its file name (with a newly built Mac helper).

  Live voice with Full access has its own, wider rule: it types in Script Editor, Automator and Shortcuts, and in the editor part of VS Code Insiders, Code OSS, Kiro, Trae and Antigravity as it does in VS Code, never in their terminal.

  New in `@namzu/sdk`: `WindowInfo.bundleName` and `ComputerUseCapabilities.frontWindow`.

- ca41a3d: The two screen models of `decision` mode, `computerUse.fastModel` and `computerUse.reasoningModel`, are saved in `config.yaml` as `fast` and `reasoning` under `computerUseModels`. An older Namzu that shares the folder ignores that, where it would not start on a `computerUse` key it does not know. An older version run with `--strict-config` refuses the unknown `computerUseModels` section; remove it for that. A file that has the two under `computerUse` is still read, and saving either one moves both; if you write them by hand, use `computerUseModels` to keep an older version starting.
- ca41a3d: A screen reader can follow a conversation. Every message starts with a heading that says who wrote it and how it begins, so you can jump from message to message; the conversation is a named region; a message's buttons are grouped under its heading; and when a reply ends, is stopped, fails, is interrupted or waits for your answer, that is said once, and a reply that finishes on a question says so. Opening saved history says nothing. A Pal's chat and a side conversation work the same way, so a reply there is no longer read out by itself as it arrives: you hear that it ended and move to it by its heading. Nothing looks different.
- ca41a3d: **What breaks:** with computer use turned on and `computerUse.model` not set, screen tasks now run in `decision` mode when you have connected a decision model, or are chatting on a recognized paid ChatGPT plan and have not turned the decision service off or declined it. Before, the conversation model handled every screen task.

  **To keep the old way:** set `computerUse.model` to `same` (`namzu config set computerUse.model same`). A model you had already chosen is still used, with one exception: `decision` is now the name of the mode, so write a model with that id as `provider/decision`.

  In `decision` mode a decision model is given the task's goal and how to tell it is done, and picks which of two models runs the screen steps: a fast one for clearly routine tasks, a stronger one for the rest. Choose both under Computer use in Settings. Nothing is sent to the decision model when there is no separate fast model to use, or when the task's description is over 1,500 characters; the stronger model then runs the task. The one picked sees your screenshots, and Namzu asks before sending them to a different provider. An older Namzu sharing the same home reads a saved `decision` as a model name and, when the service refuses it, says so and uses the conversation model.

  Namzu Desktop now shows a floating indicator for both direct and delegated screen tasks. It shows the app and a short status, keeps Stop within reach and expands for approval. The status omits typed text and the full task description.

  Start a screen task from the message box. In Settings under Capabilities and Computer use, turn on “Show short replies on screen” to see a brief answer near the pointer. This is off by default because others can see the answer over your apps.

- ca41a3d: The scroll thumb can be seen. It is now the text colour at 35% in both themes, at the same 6 px, and every scroll area uses it: replies, code blocks, tables, diffs, the terminal, the document viewer and the Pal chat, which had none.
- ca41a3d: The search box (Cmd/Ctrl+K and the sidebar's Search) now opens on your conversations: pinned ones, the five you used last, "New conversation" and "Add project: use existing folder". Everything else appears once you type, and rows that cannot be used are no longer listed greyed out; the keyboard shortcuts sheet still lists every command. While it is still searching what was said it shows "Searching" instead of "No matching conversations", a project whose search failed is said with "Try again", and matches found only in what was said go under "Found in conversations" at the end, so the highlighted row does not move when they arrive.
- ca41a3d: Searching conversations now finds what you typed yourself: your messages, the guidance you sent while a reply was running and your goals, not only replies and tool output. Nothing is re-indexed or rewritten; the words are read from the conversation logs, so an older Namzu running beside this one is unaffected. The first search after a start reads each conversation once and can take longer on a large history. Each search result now carries the conversation's name and date, so the desktop app lists it by name. What the agent's own search of past conversations returns is unchanged. The SDK now exports `readSteeringNote`, the inverse of `formatSteeringNote`.
- ca41a3d: Conversation search now finds accented words in replies the way Find does, so `calisma` matches `çalışma`. It no longer returns a reply that was replaced by editing a message that held only attachments.

  SDK: evidence search takes two new optional fields. `foldText` ignores accents, the dotted and dotless i and the length of white space, and checks every part without index narrowing. `sources` limits the search to the named sources. Both are off by default.

- ca41a3d: Search results that show an excerpt have their own height, so they no longer sit on top of each other. Every row keeps its project and keys in sight, not only the highlighted one, and once you type, every conversation row says when it last changed. A long project name is cut short before the date is.
- ca41a3d: Fixes to sending while a reply runs or the network is gone. A follow-up starts
  on the model chosen when you wrote it. Stop now also wins over a message held
  while offline and over "Run in background and send now". A message stopped
  while the model was still being chosen is kept in the waiting list, and you are
  told if it cannot be saved. Cancel edit also cancels the replacement on a
  message still waiting. A long paste is no longer dropped when it moves from the
  message box to the waiting list; one too large to keep is refused when you
  paste it. A crash right after a first message no longer detaches the
  conversation from what the engine recorded.
- ca41a3d: In the Desktop app, a changed setting now reaches an open conversation at your next message, not
  only new conversations: permission rules, sandbox, web and browser, memory, skills, hooks, tool
  servers, reply style and the rest of what a conversation is built from. A reply that is running
  keeps what it has, except that a permission you take away stops at its next step. While something
  in the conversation is still working in the background (a command, a monitor, a workflow or a
  thread), the change waits for it to end. The terminal app is unchanged.
- ca41a3d: Where a long conversation is shortened, one quiet line now stays in the transcript with the sizes before and after, and it is still there after reopening. Before, the note disappeared at the next step. The engine's `namzu/conversations/history` reply carries the places in a new optional field, `work.shortenings`; an older app ignores it, and an older engine sends none.
- ca41a3d: Names in the sidebar get more of their row. A conversation's age no longer keeps an empty column (the card that opens on hover shows it), a long project name beside a title gives way before the title does, and a project's "…" button takes room only while the row is under the pointer or has keyboard focus. Waiting, running, background and terminal marks are unchanged.
- ca41a3d: Sidebar rows no longer keep an empty place before their title: a conversation under a project starts where the project's name starts, and what it is doing (running, a new reply, waiting for you) shows at the end of the row, in projects and in Recents alike.
- ca41a3d: Rows you pick from are now drawn at the app's text size: the sidebar, the settings navigation, the command palette, file and change lists, settings choices, the Pal panel, and similar lists. Sidebar headings are a step larger too. Row heights are unchanged, so a long name shows a few characters less before it is cut.
- ca41a3d: Fine tree lines now join a project in the sidebar to the conversations and terminals under it, in the empty column below its icon. Nothing moves, and the lines are hidden while you select rows.
- ca41a3d: An open conversation uses the new account after you sign in again. A successful sign-in clears an earlier "Key not accepted", and the model list updates when a sign-in finishes after its controls were folded away.
- ca41a3d: Settings, Models now has Sign out for a Claude or ChatGPT sign-in that Namzu holds, and it says which other sign-in or key is used afterwards. A sign-in that belongs to another program says whose it is and is never removed. Open conversations stop using a removed sign-in at their next message.

  For a connected app: provider rows carry `ownSignIn`, and `namzu/providers/signin/signout` now also takes `anthropic` and `codex`.

- ca41a3d: When a connection goes silent in the middle of a reply, the failure card now says that no data arrived from the provider in time, instead of saying the provider took too long to answer.
- ca41a3d: An update that was taken back is no longer listed as ready after you try to restart into it and, on Windows, is not started the next time Namzu opens. Closing another copy for an update ends only the very process that was named, and asks again when that cannot be told.

  On Windows, adding a folder no longer opens another project whose folder differs only in the case of its letters when the disk keeps the two apart, and a folder renamed only in letter case is not added a second time.

- ca41a3d: The Changes view can stage, unstage and revert a single file or a single block of it. "Unstaged changes" and "Staged changes" are two new views beside "Uncommitted changes". A revert can be undone from the same view, and a new file that Git does not track yet goes to the system trash instead of being deleted. A write reaches only the file named, and is refused when that file changed since it was shown, when something else now stands in its place or on the way to it, while a file’s removal under or above its name is not staged yet, or while a reply is running in that folder.

  "Commit changes" can now commit what is staged, so a block you left unstaged stays in your file; it still commits whole files when you choose that, and says so when a ticked file is only partly staged. What another program stages while you confirm is not taken into the commit, nor shown to the model that writes a blank message, and a change a commit hook made never replaces something staged meanwhile; the commit says so when it left something as it was (`note`, new on the answer of `namzu/project/commit`). Committing a rename that only changes the case of a name (`Button.tsx` to `button.tsx`) no longer fails with "will not add file alias".

  The host gains `namzu/project/index-changes`, `namzu/project/index-diff` and `namzu/project/change`, and `namzu/project/commit` takes an optional `staged` value.

- ca41a3d: Stop pressed right after sending now stops. Before, a Stop that arrived while the message was still being made ready (the conversation reopening, files being saved) was lost and the reply started anyway. The message is now marked "Not sent", its words and files come back to the message box, and waiting messages stay waiting.
- ca41a3d: **What breaks:** stopping a reply now ends the `bash` or `powershell` command it was running. Before, an interrupt (`Esc`, `Ctrl+C`, `SIGINT` to a headless run) moved that command to a background job and it kept running.

  **To keep a long command alive:** start it with `run_in_background`, or move it to the background while it runs (`Ctrl+B` in the terminal, `foreground.background()` in the SDK). In the SDK, your own `execHostShell` calls can still pass `adoptOnInterrupt: true`; the two built-in tools no longer set it and have no option to turn it back on. A command that passes its time limit is still moved to the background.

  In the terminal, one `Esc` now stops the running reply or `!` command:

  - Waiting messages come back into the message box, ahead of anything typed there, and nothing is sent by itself. Before, the first `Esc` only took them back while the reply went on, and a message the reply had not read started the next one.
  - Waiting commands stay in the list, held. So does every waiting message when the box holds a `/` or `!` line.
  - A command the reply had moved to the background so that your message could reach the model is stopped too.

  Send now is not a stop, in the terminal (`ctrl+x ctrl+s`) or in Desktop: the reply ends so your message can go first, and a command it was running carries on as a background job. In Desktop this is new, Send now used to end that command; it needs an engine of this version or later. With an older engine, where sending would still end the command, the button says "Stop command and send now". In the SDK this is `new TurnCancelled('user', { keepCommands: true })` as the abort reason, and `keepCommands: true` in the parameters of ACP `session/cancel`.

- ca41a3d: A Stop is no longer lost when pressed right after Retry: the reply still being prepared is stopped (the ACP server keeps a `session/cancel` that arrives before a host request has started its turn). A dictated message is not sent when a Stop arrives while its model is still being chosen.
- ca41a3d: **Changed default:** in an application that shows each thread as it starts, such as Namzu Desktop, starting a thread no longer asks for its own approval in the Ask and accept-edits modes. What a thread then does is asked as before. To keep the approval, add `start_thread: ask` under `permissions` in your settings. Strict and plan modes, an `ask` or `deny` rule on `start_thread`, and the terminal are unchanged.

  A project conversation can now suggest threads without starting them: the suggestion shows with a Start button on each, and one to start them all. Pressing sends your go as an ordinary message.

  `@namzu/sdk` adds a `thread_suggestions` member to `ToolFacts`, sent over ACP and admitted by `admitToolFacts`. The CLI adds the read-only `suggest_threads` tool for project conversations of such applications.

- ca41a3d: The context panel has a "Summarise at" row: pick the size at which Namzu summarises older messages for
  the model in use. A size already used up is greyed, a pick made during a reply holds from the next one,
  and a pick that could not be kept is said. No row is drawn where the engine offers no size.
- ca41a3d: From half the window the context panel ends with a "Summarise now" button, which does what `/compact`
  does, and says how much is left before Namzu summarises by itself. It waits while a reply runs. The
  warning sentence shown from 80% used is gone, since this row says it.
- ca41a3d: The branch under the message box is now a menu: switch to another local branch, or create one and switch to it. Uncommitted files are counted before a switch and are never stashed or discarded; git does the switch without force, its refusal is shown in its own words, it is refused while a reply is running in that folder, here or in a terminal, and when files changed after the menu listed them. A Namzu terminal counts from the start of its turn to its end, a wait for your approval included, and not while it sits at its prompt; the terminal's progress indicator now shows paused during that wait, where it was cleared before. Another engine's terminal that was given something to do counts until it has been quiet for a minute. Your checkout hooks run. A folder with no branch checked out now says "Detached HEAD" there instead of showing nothing.

  New engine methods: `namzu/project/branches` and `namzu/project/switch-branch`. `namzu/project/pr` may answer `detached`.

- ca41a3d: A tool server switched off or removed while a task waits is no longer used when the task goes on. This covers automatic and manual retries in the app, a conversation kept open for work still running, and the wait for a provider in `namzu exec` and scheduled runs. A server named with `--mcp-config` stays.
- ca41a3d: A tool server turned off in another window is not used by a paused reply that resumes. Asking for one conversation's usage limits asks only its provider. Clearing the reply language or time zone takes effect in the app, and a conversation without a project is no longer told to open a project page.
- ca41a3d: In the context panel the names of the folded lists and what is inside them now start where the rows
  above them do.
- ca41a3d: The context panel ends with closed lists and their counts: connector tools, project notes, custom
  agents, skills, and the connector tools loaded when needed. Pressing the underlined name of Skills,
  Project notes or Custom agents in the rows above opens its list. Where the panel is narrow, long row
  names wrap instead of being cut.
- ca41a3d: Pressing the context mark beside the model now shows the context panel itself, with the account limits
  under it, and `/context` opens it without sending anything. Hovering the mark says the conversation's
  size. A conversation served by another engine no longer offers a breakdown it cannot fill.
- ca41a3d: In the context panel, long names no longer print over each other in a narrow window, a cut name shows
  in full on hover, and a size that cannot be picked still says why in readable text.
- ca41a3d: **Questions and failures each stand as one thing.** A question the agent puts to you no longer says "Waiting for approval". Once answered it is one card with the question and what you chose. A failed reply that can be tried again is one card too: what happened, what trying again will do, then retry, copy and details.
- ca41a3d: **Moving about in a long conversation.**

  - Earlier messages load by themselves as you scroll up toward them, and what you were reading stays in place. The "Show earlier messages" button shows only while a page is read or after one failed; the keyboard and screen readers can still reach it.
  - Pressing on the words, or moving with the keyboard, holds the view still while a reply is being written. Scrolling back to the end follows again.
  - Tab now reaches one message, and Up and Down go to the ones beside it. Screen readers are told each message's position. Arrow keys inside code, tables and fields, and after clicking a message, work as before.
  - While you read above a reply that is still being worked on, the button back to the newest messages shows the working mark.

- ca41a3d: **Replies and your messages read differently.**

  - Long lines in code blocks now wrap unless you turn that off. If you never pressed "Wrap long lines", press the button on any code block to go back to scrolling sideways; the choice is kept.
  - A reply being written arrives in even, soft-edged runs of a few words. Unfinished markup waits until it is complete, and what follows the words waits for them. With reduced motion nothing fades. New words on the working line rise into place.
  - Paragraphs, headings and lists read at a measure of their own, narrower than code, tables and cards. Heading levels show by the space above them, nested lists show their depth, and long inline code wraps with the words around it. Stored replies wrap differently once.
  - Tables are flat: no frame, a line under each row, the reply's text size.
  - The end of a reply no longer moves it when the buttons appear under it.
  - Your own messages take up to 85% of the column, with rounder corners. A very long one folds shorter, and files and pictures you sent stand in one row.
  - The wider widths in Settings, Appearance are clearly wider (Medium 928px, Wide 1248px). The default is unchanged.

- ca41a3d: **The lines about what a reply did are easier to read and open.**

  - A row that opens always shows its chevron. "Failed" and the other endings stand right after its words, with only that word in red, and a finished work line shows removed lines beside added ones.
  - The line stays on one row: words that do not fit fade at the end. The time, the counts and the notes about failures stay whole; in a narrow pane those notes take lines of their own.
  - A failure the same reply went on to make good is no longer counted on the work line. The step's own row still says "Failed".
  - When a reply did one thing, that step's row is the line, so one click shows its output. Work that held one thought opens straight to it.
  - Two or more opened steps read as one card. A step that used a connected server is named "Used <server>: <tool>" and opens to what was asked and what came back, with Copy; secrets in what was asked are hidden. With an older engine the card shows the answer alone.
  - Pressing Stop is answered at once with "Stopping…".
  - Folds open and close a little quicker.

- ca41a3d: With the chosen AI service not set up, the home screen no longer asks what its model can do, which was refused with "This provider is not configured" and logged as a fault.
- ca41a3d: A conversation past the size it is summarised at reads the same share on the mark, on hover and in
  the panel, above 100%. The pie still stops at full.
- ca41a3d: `/usage` shows how much of a signed-in subscription's 5-hour and weekly limits is used and when they reset, `/status` shows the same for the conversation's subscription, and a status line command receives `rate_limits` once they are known. A conversation on a second account is shown that account's limits, with the usual sign-in listed apart. A read that fails says so beside the last numbers, in the terminal and on the app's Usage page; the terminal adds their time, and the app does once they are more than a few minutes old. `/usage` is yours alone: the model cannot run it, and a `/status` it runs carries no account readings. No message is sent to measure anything, and a provider that reports no limits is said to report none. A command or skill of your own named `usage` keeps the name.
- ca41a3d: While the model thinks, the live line says "Thinking" and then the time ("Thinking · 8s"), in a conversation and in a Pal chat. It no longer shows the thought's headline or first sentence there; the thought keeps its own row in the work behind the line. A background agent that works on beside the reply is named by its own row and no longer on this line. A model that reports no thinking shows "Working".

  Also: a tool call that takes long to write is no longer called "Still waiting for a reply"; a fallback keeps the thought of an earlier step; after a Stop, the reply to the edited message is not treated as stopped; and a file given back by a send that failed at once stays in the message box.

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

- ca41a3d: The plan card of a conversation whose teammates are on (a project's own conversation always is) no longer disappears when the reply ends: `namzu/tasks/list` now answers with the list the reply wrote, the team's, instead of the conversation's empty one.
- ca41a3d: A project's working threads now count as running work in Namzu Desktop. It no longer puts a project's engine to sleep, restarts it, switches engines or installs an update over a thread that is working or waiting to go on, and quitting asks first. Pausing a project pauses its threads so each can be resumed; removing a project or archiving its conversations stops them, and the question says so. A finished thread that a message wakes again shows as working.
- ca41a3d: Two windows open on one folder no longer let two threads work on the same files: one that starts while another claims them waits, or takes its own worktree in a Git folder, and writing to a finished thread sees what the other window started.
- ca41a3d: Threads are now told what the project remembers: the curated memory files and the index of stored
  memories, the same text the conversation that started them gets, at every request of the thread.
  This adds that text to each thread's token use. Ordinary helper agents are unchanged.
- ca41a3d: In a project conversation, threads now keep working after Namzu's reply has ended, and the conversation is told when
  they finish: Namzu starts a reply for it once no other thread is still working. After you press Stop,
  and after a restart until you write again, no reply starts; the conversation shows a line such as
  `Thread “Name” finished.` and Namzu reads the result with your next message. Threads that were waiting
  to start begin when you open the project conversation, and a waiting thread says what it waits for.
- ca41a3d: A thread that finished since you last looked is marked "New messages" in the Threads tab and on its card. A finished, failed or stopped thread can be resolved and reopened; resolved ones fold away. The panel of a thread now has a box for finished and held threads too, and says why when a thread cannot take a message.
- ca41a3d: A reply that did not go as asked is now described truthfully. A reply lost because the app or its engine stopped unexpectedly says it was interrupted, instead of "You continued without this reply". While the conversation cannot be saved (a full disk, a used-up quota, a read-only folder) a line says so, and says afterwards if anything was lost. When a model declines, a line names it and what is being tried, and only says another model answered once it has. A connection that breaks part way through a reply says the connection was lost, not that the service could not be reached.

  SDK: the ACP turn failure (`AcpTurnFailure`) has a new optional field `cutOff`, set when part of the reply had arrived before the connection was lost.

- ca41a3d: The desktop app's log now says why a reply failed, not only that it did: a short code such as `network`, `rate_limit`, `auth` or `server_error`, the service's HTTP status, and how often the engine had retried. A reply that a provider failure paused is logged too. The log still holds no message text, and nothing on screen changes.

  `@namzu/sdk` adds an optional `stopDetail` (`code`, `status`, `retries`; type `AcpStopDetail`) to `AcpSessionPromptResult`, and to the `data` of a failed prompt's JSON-RPC error. A client that does not read it needs no change.

- ca41a3d: Two texts of one reply no longer run together. Where a search, a tool call or a thought lay between
  them, or they came from two messages, they are now separate paragraphs, while the reply arrives, after
  it is reopened and when it is copied. No line is added where the sentence runs on or inside code.
- ca41a3d: When the engine ends a reply as stopped and nobody asked it to, the desktop log now keeps how it ended (for example `cancelled` or `aborted`) and the reason code the engine gave. Only lower-case code words are kept; any message text is dropped. Before, the log said only that such a stop happened.
- ca41a3d: Opening Home or Scheduled no longer starts engines for conversations you have not opened, searching message text starts at most a few at a time, an export waits until every saved conversation is listed, and unopened conversations show the date they last changed. The engine adds `namzu/folders/dates` and searches several folders at once.
- ca41a3d: A message that did not reach the conversation is no longer lost. If it cannot go back into the message box, it waits, paused, in the list that survives a quit, and only from there is it sent again. Long pastes, text files up to 128 KB and pictures survive the quit with it; of a PDF, a larger file or a recording only the name does. A message the engine had been asked for but had not yet shown it holds comes back as "Delivery not confirmed" after a crash, never sent by itself.
- ca41a3d: The usage limits panel beside the model leads each account with its service's mark, makes the share used stand out, and writes a warning in words as well as colour. Plan names read "Pro Max" and "Pro Lite" instead of "Promax" and "Prolite".
- ca41a3d: Usage limits no longer wait on sign-ins you did not ask about. `/status` answers from its own provider while another is slow, `/usage` right after it does not ask that subscription twice, and a question about one provider no longer opens the other providers' credentials.
- ca41a3d: Settings, Usage has a new layout: account limits line up under each service's mark, a limit that runs high says so in words and colour, the total, its token split and the chart share one band above a shorter breakdown, and a spending budget is edited from a button beside its account. The chart is drawn in one colour, with each provider's amount shown when you point at a bar, and a plus marks a bar whose cost leaves out tokens with no known price.
- ca41a3d: The dictation keys act in the split pane you press them in. Screen recording opens one narration microphone for a window, not one for each split pane.
- ca41a3d: A conversation that waits for your approval or answer now tells you while you are working in another one. You get the notification and the count on the app icon unless that conversation is on screen in the window you are using, and with the sidebar hidden its button carries a dot. Notifications about finished and failed replies still show only while no Namzu window has focus. The notification settings work as before.
- ca41a3d: Waiting messages now survive quitting or a crash. They come back marked "Paused" and nothing is sent until you resume them or press "Send now".

  - A message that may already have reached Namzu says "Delivery not confirmed" and is never sent again by itself. "Put back in the box" gives you its words.
  - Long pastes, attached text files up to 128 KB and pictures are kept with the message, up to 32 MB for all waiting messages together. A recording, a PDF or Office file, any other attached file over 128 KB, a picture over about 3 MB and whatever is past that total are not: the message keeps the file's name and is not sent without it.
  - Archive and Delete now work on a conversation that is still working: one question, then Namzu stops the reply and does it. Waiting messages are kept by Archive and deleted by Delete.

  The messages are stored in a new file, `desktop-waiting-messages.json`, which an older Namzu ignores.

  A command you typed stays a command while its message waits, a restart for an update waits when a waiting message holds a file that could not be saved to disk, and ending the Windows session saves the words you typed last. A message removed or edited while "Send now" is still asking is not sent as it was, one the running reply turns out not to have received goes back to its place, and editing a queued message keeps its pasted stretches.

- ca41a3d: In the conversation, a step that used the browser, opened a page in your own browser or fetched a page is now named for that, in the summary line and in its own row. Such steps were counted as "ran a command".
- ca41a3d: What you typed in a newly added project while it was still connecting disappeared from the message
  box when the project's Overview opened. The same happened to a message written before adding a
  folder from a new conversation. Those words now move into the Overview's box, together with attached
  files: while the folder cannot take files yet, both wait where you wrote them. A folder pick you
  cancel moves nothing later.

  Files dropped on a conversation that was not ready were discarded without a word when another one
  took its place. Namzu now says that they were not added.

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
  - @namzu/sdk@90.0.0
  - @namzu/computer-use@5.0.0

## 0.8.105

### Patch Changes

- 9282d2b: When a newer engine is installed while Namzu is open, the app now switches to it by itself at the next quiet moment (no reply, question, background work, download or setup under way) and goes back to the previous engine, saying so once, if the new one does not start. Settings › About shows the engine that is running and, when a newer one is installed, offers "Use it now".

## 0.8.104

### Patch Changes

- 77bba67: The Decision model section lists "OpenAI (your API key)" among the services you can connect through an API. The model and key are optional: a key Namzu already holds for OpenAI is reused.
- 77bba67: Settings, Models, Decision model gains "Through your subscription", listing the subscriptions you are signed in with (the ChatGPT plan), and the computer-use offer asks "Use your ChatGPT plan for quick decisions?" when one is signed in, with no machine check. Both appear only when the engine declares it. Using the plan is tested first and saved only when it answers, and Settings shows a pause for the conversation in front.

## 0.8.103

### Patch Changes

- a4a0d81: The first time computer use runs with no decision model connected, a card above the message box offers to set up a faster helper model on this computer: Yes, check this computer, Not now or Don't ask again. Yes shows what was found about the computer, then uses a model already there or asks before downloading one, with its size, and tests it. The new setting "Offer a faster helper model" is under Computer use.
- a4a0d81: Settings, Computer use now has "Model for computer use" ("Same as the conversation" by default; "auto" uses the provider's fast model for the screen steps) and "Suggest a faster model".
- a7a37dc: Computer-use frames shown in Desktop are sent as JPEG only to an app that says it can show one (`namzu/computer-frame-jpeg`); an older app keeps getting PNG frames. The SDK computer-use tool takes a new optional `observationFormat` for the picture its `onObservation` receives; it follows `screenshotFormat` when absent, so nothing changes for existing callers.
- a7a37dc: Settings lists "Smaller screenshots" under Computer use.
- a7a37dc: Settings, Models now has a Decision model section: choose Through an API, On this computer or Off. For an API, pick OpenRouter, Azure AI Foundry or your own address and give the key once. On this computer lists the models found and the ones Namzu recommends for your machine, with size and licence, a Get button that asks first and shows the size, and a Use button. Test says in plain words how the connection went, including when a server returns no probabilities. Switches turn each use on or off. A connected decision model also appears as a Ready row on the first page.
- 354a64f: Settings groups each sit in one card with the title above it, a small undo icon appears beside a value only when it differs from its default, short choices (start-up, terminal, Decision model place) are one segmented toggle, and a search result pulses its row twice when you land on it.
- 354a64f: "Set it up for me" now agrees across the terminal and the app: a decision model reached over HTTP at an address on this computer counts as running on this computer in both, the app takes its waiting limits from the engine instead of keeping its own copy, and cancelling the job while a check is running saves nothing and leaves your decision model as it was.
- 354a64f: The first computer-use offer and Settings, Models, Decision model have a "Set it up for me" button when no model server is found. It opens a conversation titled "Set up the local decision model" that asks before every command, even if your default is Full access, and shows "Setting up in a conversation…" with "Open the conversation", "Check it" and "Cancel". When the model appears on this computer it is connected and tested, and one line says how fast it answers. If you connected another decision model while it worked, it asks "Found Kev 4B on this computer. Use it?" instead of replacing yours. The watch stops after 30 minutes. If the model connects but the test does not answer, the line says so and to try the test again in Settings. If the setup does not finish you see why, that nothing was changed in Namzu, and "Open the conversation", "Try again" and "Use an API model instead".
- Updated dependencies [a4a0d81]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
- Updated dependencies [a7a37dc]
  - @namzu/sdk@89.1.0
  - @namzu/computer-use@4.14.0

## 0.8.102

### Patch Changes

- 430f975: No coloured borders on focus or selection; keyboard focus shows as a soft background

## 0.8.101

### Patch Changes

- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The app's internal id is now `ai.namzu.desktop` (installer and Windows notification identity). The installer keeps the install key it always used, so an installed copy upgrades in place: same uninstall entry, same folder, same shortcuts, and your conversations and settings stay where they were. The install smoke now checks this by installing the published 0.8.100 installer and running the new one over it.
- f3325f4: The Windows helper download address and the folder-trust help link point at github.com/bahadirarda/namzu, and the Desktop updater accepts an environment GitHub feed only for `bahadirarda/namzu`. Nothing is downloaded or changed for existing installs.
- 3c72d68: Namzu now answers "What can you do?" and other simple questions in plain words. The assistant introduces itself by what it does for the person in the app they are using, and the SDK's coding-agent doctrine gains a short "Talking to people" block (a simple question gets one to three sentences, a longer answer opens with the one thing to know), placed before the working rules and absent from sub-agents. In Desktop, the "What can you do?" starter now puts exactly that question in the box instead of adding a stray full stop. Nothing to change in your code; text that was written to override these prompt lines can drop them.
- c78c455: The project panel's header keeps its expand and close buttons together at the right edge, level with the Threads and Context tabs, instead of leaving the expand button floating in the middle.
- 4948a77: Projects sits right under Search in the sidebar, and right after Search in the collapsed rail.
- d220353: Fixed two ways a slow start could pull you back. Choosing a folder, or opening a project from the sidebar, while the last tab was still being restored no longer lets that restore take the screen again afterwards. Another project connecting no longer wakes the "folder can't be found" page of a project whose folder is still gone. Nothing changes for a normal start.
- 1b5b644: While Namzu is using your computer, the tray icon menu and a new Computer menu in the app menu offer "Stop computer use" (one entry per conversation using it, plus "Stop all computer use" when there are several). It stops the conversation the way the Stop button in the working pill does, and the entries are gone when nothing is using the computer. Nothing to change.
- c30aa13: Settings, Usage now shows what your conversations cost: a Cost or Tokens view over 7 days, 30 days, 90 days or a year, a chart by day and provider, and a breakdown by model, conversation, project or day. A model with no known price says "Price not known" instead of showing zero, and a note says the figures are an estimate from list prices.
- 92bacfc: The window buttons on Windows sit on the same colour as the top bar
- Updated dependencies [dad08bf]
- Updated dependencies [6d35043]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [f3325f4]
- Updated dependencies [3c72d68]
- Updated dependencies [c30aa13]
  - @namzu/computer-use@4.13.2
  - @namzu/sdk@89.0.0
