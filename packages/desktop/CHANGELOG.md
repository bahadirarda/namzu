# @namzu/desktop

## 0.8.99

### Patch Changes

- fc70467: A restored conversation that already had a reply and whose saved history was deleted closes its tab again and shows the project's home, instead of staying open as an empty chat. Only a first turn that was cut off before anything was saved reopens as a fresh conversation. Nothing needs changing on your side.
- 4878dae: A thread's report to the project chat now arrives however the window is set: opening a thread in the main area no longer loses it, and an idle project chat starts a turn to read it. A finished thread no longer shows "Some saved work details are unavailable.", and a conversation whose first turn was cut off by closing the window reopens instead of failing to open. Nothing needs changing on your side.
- 928bd57: A project made in the app now has its own icon and colour instead of a folder, an open project's header is its icon, its name, the project actions and the settings gear, the lead's thread tools read as thread steps ("Started 2 threads"), and a thread opened in the main area shows the task from the project chat with the full brief behind a toggle. The sidebar no longer shifts when a folder's Overview row arrives, and a project chat keeps its name and panel after a restart. Nothing needs changing on your side.
- 2ca0712: Projects made in the app now work as one chat. The sidebar has a Projects section and a Folders section, and there is a Projects page with search, sort and pin. Clicking a project opens its chat, named after the project, with the Threads and Context panel beside it; a thread opens in the main area with a button back to the chat. Folders you open keep working as before. Nothing needs changing on your side; a project's older conversations stay in its row.
- dbb6a9c: The Microsoft 365 Copilot proxy row in Settings shows its hint again when the proxy wants its key and the row also offers a sign-in button, so you can tell what to do next. A computer-use step you decline now reads "Declined using the screen" instead of "Declined that action". Nothing needs changing on your side.
- ab5422e: After a relaunch the project chat shows the same messages, steps and "Worked for" lines it showed before, and an opened thread shows its steps, task heading and totals again instead of "0 tool calls". Nothing needs changing on your side.
- 7b2510f: A project thread cut off by closing Namzu reads Stopped (with Resume) after the next launch instead of Done. A thread waiting for your answer shows under Needs you, the project's row in the sidebar carries a small needs-you mark, and clicking the thread brings up the project chat where the approval card is answered.
- ae5cbbf: The Threads tab of a project chat lists the project's earlier threads after the app is reopened, with finished ones openable to read their result, and shows an error line instead of "No threads yet" when the list cannot be read. Nothing needs changing on your side.
- Updated dependencies [4878dae]
  - @namzu/sdk@88.2.1

## 0.8.98

### Patch Changes

- 603aced: A conversation shown right after a restart no longer makes the engine log "This conversation does not belong to this project" when its context usage is read before the engine has it again; the conversation is attached first, as every other read of it does. Nothing to do on your side.
- 450fe4c: The composer footer no longer shows "N running tasks" or "N tasks finished". Background work stays in the top bar's Background tasks button and the Session panel, and a background command's line in the conversation opens the pane at that task.
- d0d3732: A project made without a folder now has its own files in the side panel: upload files or folders, drop them in, search by name, and see how much space they use. Project records also carry a kind (folder work or project); older records read as before and no file is rewritten.

## 0.8.97

### Patch Changes

- 96d81e9: Projects now have an Overview by default: a project made in the app opens on it, and it writes a short first message about the folder before you type, with the starters kept under it. Clicking the Overview row while a project is still connecting now opens it once the project is ready instead of doing nothing. The switch moved to Settings > Projects, with "Overview greets you first" beside it.

## 0.8.96

### Patch Changes

- 59d4622: The Pal computer sets up after several updates in a row. An app started by an update inherited the first version's image folder and asked for a download the release had since removed ("The server answered 404"). Desktop now starts the update helper, the launcher and the installer without the settings it derived for itself, and ignores an inherited image folder that belongs to another version of the same install. A download that is gone says to restart Namzu to use the current one.
- 525e998: The status under a Pal's name keeps a gap between the spinner and the word "Working", and the words stay where they are in every state: a small dot coloured by the state (green ready, amber waiting for you, grey paused, red unavailable) sits where the spinner goes while the Pal is not working.
- c53e5ce: The Scheduled tasks page no longer carries a line about background runs with a Turn off button. The switch lives in Settings, System, as "Run scheduled tasks in the background" ("Tasks keep running when Namzu is closed."), and a background service that could not start is named there with a Repair button. A refused Run now points at that Settings row. Nothing to change on your side; a choice you made before is kept.
- de77790: The New conversation row in the sidebar now shows the selected highlight while the new conversation screen is open, as Scheduled and Plugins already did for their pages. Only one row is selected at a time, and opening a conversation, a project, Settings or another page clears it.
- a30eacb: The sidebar's rows no longer touch: Search, Scheduled and Plugins leave a 2 px gap between their highlights, and the conversation rows are 2 px apart instead of 1 px, so a selected row next to a hovered one reads as two rows.
- 4f58adb: Settings, Models shows a "Stored in:" line under a sign-in or key Namzu keeps itself (plain file, owner-only, the path), and a "Where sign-ins are kept" choice (automatic, plain file, do not store). With an older engine the line is simply not there.

## 0.8.95

### Patch Changes

- ef687be: Desktop now tells the engine at start that it owns the Microsoft sign-in window (`namzu/microsoft-sign-in`), so an engine that gates the Microsoft 365 Copilot sign-in on it still offers it here.

## 0.8.94

### Patch Changes

- 51e4b5d: The Microsoft 365 Copilot row now says where messages go (over your sign-in, or through the proxy you named), its models appear in the model menu with tags for premium, limited and chat-only models, and a new setting (Settings > Models) controls the follow-up Namzu sends when a reply says it cannot use the tools.
- dda3f07: Settings > Models has a "Sign in with Microsoft" button on the Microsoft 365 Copilot row. It opens a sign-in window of Namzu's own, takes Microsoft's answer without a paste, and shows "Signed in as <account>" with a Sign out button. A personal account, a missing Copilot licence and a cancelled sign-in each show one plain sentence.
- Updated dependencies [56584c1]
  - @namzu/sdk@88.2.0

## 0.8.93

### Patch Changes

- 7c4e479: Open session on a scheduled run now opens the run when its task was made in a conversation with no project (before, a notice asked you to add the conversation's temporary folder as a project, which you could not). A folder that is gone is said plainly, and the weekly clean-up of empty temporary folders no longer removes a folder a scheduled task works in.

## 0.8.92

### Patch Changes

- Updated dependencies [ff740b8]
  - @namzu/sdk@88.1.1

## 0.8.91

### Patch Changes

- 522ff84: The `bash` and `powershell` tools now ask the model for a short active-voice description of every command, in the person's language, without the command's own words, flags or paths; the field stays optional and a call without one still runs. Desktop titles a command's step in the tense of the moment ("Running the tests" while it runs, "Ran the tests" when done) for a listed set of verbs, and a Turkish description with a known verb in its own endings; any other description reads as written. The row mutes only the verb found in the title (the last word of a Turkish one), and nothing when none is known. Nothing to change in a host.
- Updated dependencies [ee146f9]
- Updated dependencies [2c49fa5]
- Updated dependencies [522ff84]
  - @namzu/sdk@88.1.0

## 0.8.90

### Patch Changes

- 3a0c09b: Names the model gives workflows, agents and conversations read better. The `workflow` and `Agent` tool texts ask for a short verb-first description in the person's language, labels that are not numbered, and phase titles that name the work (`Review`, `Verify`). A conversation title no longer capitalises a file name or identifier at its start (`a.ts review`) and never carries the word `hypermode`. Desktop has a test that a running subagent row keeps its task name while the engine reports progress.
- Updated dependencies [3a0c09b]
- Updated dependencies [c99a5e3]
- Updated dependencies [7072768]
  - @namzu/sdk@88.0.0
  - @namzu/computer-use@4.13.1

## 0.8.89

### Patch Changes

- 14d8d31: A command the model starts with `cd <folder> &&` is headed in the step rows with what it runs and the folder beside it, `Ran npm test · in packages/b`. The opened step, the tooltip, Copy and the approval card keep the whole line.
- 1f30fde: Names the new Microsoft 365 Copilot (local proxy) provider in model lists and error messages and draws it as a local server. Settings > Models shows the row as Found on this computer, Not found or Needs its key, with a Check again button.
- 5ea38af: The Pal screen no longer brings back the strip of conversation tabs when tabs are switched off. A Pal now gets the same slim bar as every conversation, with its face, name and state, an actions menu (Rename, Pause, Reboot computer, Delete), a profile button and a computer button that opens the live view in the conversation area. Nothing to do on upgrade; turn on View > Show conversation tabs to keep the strip with the Pal's own tabs.
- 3e03698: A step the model did not describe is titled with a plain verb ("Ran a command", "Stopped a background task", "Used a tool"), not the tool's id or the raw command. The command is in the opened step and in the tooltip. A declined or unusable tool no longer shows its id.
- c3eecaf: The approval card for a command that failed inside the sandbox now says "Run outside the sandbox" and why it failed, and a command listed under `sandbox.excludedCommands` is asked about as a run outside the sandbox.
- Updated dependencies [69b0e59]
- Updated dependencies [23d189d]
- Updated dependencies [3e03698]
- Updated dependencies [c3eecaf]
- Updated dependencies [65429ac]
- Updated dependencies [1c02e1d]
- Updated dependencies [12dd364]
- Updated dependencies [1ab01ee]
- Updated dependencies [9d2ee9b]
  - @namzu/computer-use@4.13.1
  - @namzu/sdk@87.0.0

## 0.8.88

### Patch Changes

- 1ff4144: The installer and the engine updates carry ripgrep for the platform they are built for (about 5 MB), so the agent's search tools are fast and `rg` works in its shell. The build now stops if the packed engine has no ripgrep binary for its target.
- 1e18837: Namzu Desktop no longer keeps one running engine per saved project for as long as it is open. A project nobody has used for 15 minutes, and the longest unused ones beyond six (one more for every 3 GiB of memory), have their engine stopped and started again by the next message, with the conversation where it was and no error shown. A reply, a question waiting for you, a terminal tab, a background job or a workflow run keeps its engine awake. Projects that were only restored at launch, with nothing open on them, are listed and then put to sleep. Nothing changes for what you see.
- a58c48a: PowerShell commands the agent runs are drawn like shell commands, with a PowerShell prompt and colours.
- 14270ae: A scheduled run that never started, or was lost when Namzu closed, restarted or updated, now shows "Run again" and the plain reason in the schedule view, as an interrupted run already did. An ordinary failure keeps "Run now".
- 8023093: Restart to update now closes Namzu's own other processes itself instead of stopping with "Another copy of Namzu is still open". Engines, scheduled runs and helpers left behind are ended even when the process that started them is gone. A real second copy of Namzu gets a "Close it and update" button, and if Windows does not let Namzu close it, the message says so and asks you to close it yourself. A scheduled task that was running is stopped and can be run again. A second launch of Namzu no longer waits for ever on its "not responding" question.
- Updated dependencies [8bcd392]
- Updated dependencies [6a67637]
- Updated dependencies [1d9f74e]
- Updated dependencies [1ff4144]
- Updated dependencies [e342275]
- Updated dependencies [f584f43]
- Updated dependencies [608db62]
- Updated dependencies [ae5dd97]
- Updated dependencies [a58c48a]
- Updated dependencies [93f203c]
  - @namzu/sdk@86.0.0
  - @namzu/computer-use@4.13.0

## 0.8.87

### Patch Changes

- 5ed42c0: Adding an extension or a brand pack from a file is easier in Desktop. Settings, Plugins and the Plugins page's Add menu offer "Add from file…", and the dialog now says whether the file is an extension or a brand pack, who signed it and whether the signature was verified, and for a brand pack offers "Restart now". A .nzx file opens with Namzu (double-click or "Open with") and shows the same dialog. A damaged file, an older version and an administrator lock now have their own plain messages.
- e21c556: A conversation with no project now lists its own files in the Files pane and opens them there (a spreadsheet as a grid), where it used to say "Files are shown for a project folder." Steps and commands call the conversation's own folder `scratch`, and the temporary folder that commands reach through the `NAMZU_SCRATCH` variable `temp`, instead of printing the long path, and a long suggestion in the message box stays on one line inside it with the side pane open or closed.
- Updated dependencies [bb6f9c2]
- Updated dependencies [b9450ca]
- Updated dependencies [4ea3d82]
  - @namzu/sdk@85.4.0

## 0.8.86

### Patch Changes

- 147d01b: With a brand pack installed, the small working window shown while the agent uses another application, the Quick Entry box, the print window and a conversation tab's screen-reader label now say the brand's name instead of Namzu. Nothing changes without a pack.
- 67cd925: An approval for a command that is exactly one `sed -i` of plain `s/old/new/` commands over literal files now shows each file's changed lines as before and after, under the command, in the terminal box and on Desktop's approval card. The change is worked out in JavaScript from the file's text as it is now; `sed` is not run for it, and what runs and what is asked are unchanged. A command or file the reader does not fully understand (an address, a glob, a pipe, a pattern that cannot be translated exactly, a binary or oversized file) keeps the command line alone as before. `@namzu/sdk` adds `parseSedEdit`, `previewSedEdit`, `sedEditPreview` and the optional `sedEdit` field (`AcpSedEditPreview`) on a permission request's tool call; nothing existing changes, so a host that ignores the field behaves as before.
- Updated dependencies [646476d]
- Updated dependencies [133d0f3]
- Updated dependencies [1cb1f04]
- Updated dependencies [60a81f4]
- Updated dependencies [87d2764]
- Updated dependencies [e2aba2e]
- Updated dependencies [67cd925]
- Updated dependencies [f3539b1]
  - @namzu/sdk@85.3.0

## 0.8.85

### Patch Changes

- 8dafcf7: After a scheduled run is cut off by a restart or an update, its task offers Run again and the notice says it can be run again.
- 90f1354: Try again after a failed update now hands over to the version it just fetched, not the older one the failure record names, and a switch that did not happen because the old version was still running says so in plain words instead of asking you to close other windows. If an update keeps failing on an older version, quit Namzu completely (also from the tray), end any Namzu entry left in Task Manager, and start Namzu again: the new version is already unpacked and starts by itself.

## 0.8.84

### Patch Changes

- Updated dependencies [0287125]
- Updated dependencies [410bb7c]
  - @namzu/sdk@85.2.0

## 0.8.83

### Patch Changes

- 6e4e56b: The approval card for a command now says why Namzu is asking, in one quiet line under the command, when the engine knows the cause. Nothing is shown when it does not. Nothing to change on your side.
- 44d729a: The buttons in the conversation top bar no longer flicker between folded and unfolded at some window widths: they now fold into View options in the same frame the bar narrows.
- Updated dependencies [6e4e56b]
- Updated dependencies [e1fe953]
- Updated dependencies [6ba1a62]
  - @namzu/sdk@85.1.0

## 0.8.82

### Patch Changes

- Updated dependencies [52e9b76]
- Updated dependencies [58139d7]
  - @namzu/sdk@85.0.0
  - @namzu/computer-use@4.13.0

## 0.8.81

### Patch Changes

- cbb8ace: A new Desktop profile opens on one first-run page instead of the empty welcome: the models that are already set up are marked Ready, more can be connected with a sign-in or a key, and a button finds the folders you worked in from other tools' session history (folder paths and git remotes only, never messages) so you can tick which to add. Nothing is trusted unless you tick a folder and press the button that says so, and Start and Skip never trust anything. Two switches, Notifications and Computer use, sit on the page. Skip and Start both end it for good; a profile that already has projects never sees it.
- d0221e9: The Record your screen windows follow the app's light or dark choice as soon as it changes, and changing the choice no longer logs an error for the small recording windows that have no caption buttons to repaint.

## 0.8.80

### Patch Changes

- bd2a11f: An update no longer stops at "Couldn't update Namzu" on every restart when Namzu's own background service or an engine was still running. Before it switches version, Desktop now ends what it started in its own install folder (a few seconds at most) and leaves everything else alone. When something it did not start still holds the install, the message says which kind (the background service, or another copy of Namzu with its process number) instead of blaming other windows, the installed version stays whole, and Try again checks again. A failed-update message older than a day is dropped instead of coming back at every start. The background service no longer starts again in the middle of an update, and it is started again afterwards; when something outside Namzu holds the install, Namzu leaves its own background service running. A machine that is already stuck on an older Desktop needs one step: quit Namzu from the tray and run the newest installer from the downloads page (the longer manual steps are in the Desktop updates page of the docs).

## 0.8.79

### Patch Changes

- Updated dependencies [1360730]
  - @namzu/sdk@84.0.1

## 0.8.78

### Patch Changes

- ae0ae41: With "Project overview and threads" on, a project's Overview has a side panel: a Threads tab listing its threads by state (needs you, working, done) with the step, time and tokens, Stop, and a thread's transcript opened beside the conversation, and a Context tab with the project's instructions, memory and the folders it can use (give, allow or remove one). A folder chip sits beside the Overview's name, an empty Overview greets and offers starters, and the project's Overview row says how many threads run. Nothing changes with the setting off.

## 0.8.77

### Patch Changes

- 42ae375: A project can be given folders with a plain consent. Choosing "Give access to a folder" (the folder chip of a project with no folder, the No folder card, or Project settings, Environment) opens the folder dialog and then says which folder, what conversations may do there (read and edit files, run commands, including in folders inside it), that nothing is sent, merged, pushed, published or deleted without asking, and how to take it back. A project can hold several folders (up to 16, a folder covers the folders inside it) with one default, or Namzu asks which folder to use for each new conversation. Removing a folder, or turning "Your computer" off, stops work started in it and Namzu asks again; folders switched off stay listed until you allow them. A project with no folder that gains one keeps its earlier conversations in its own files and starts new ones in the folder. The composer footer of a project with no folder says "No folder" instead of "This computer", and the card no longer repeats "No folder yet". The extra folders and the computer switch now live in `project-records.json`; `project-folders.json` and `project-access.json` are still written beside it, with the folders that are on, so an older Namzu reads the same lists.
- 850b3ad: New experimental setting `coordinator.enabled` ("Project overview and threads", Settings, Experimental; off by default, your own config file only). With it on, a project in Desktop has a pinned **Overview** row: one long-lived conversation that coordinates the project and starts a thread for each piece of work (`start_thread`, `message_thread`, `list_threads`, `read_thread`, `stop_thread`). A thread is a teammate that carries the project's id, so it runs on the existing teammates machinery; there is no cap on how many (the provider's own limit is the brake). In the terminal, `/overview` turns the conversation into an Overview, `/overview threads` lists the threads and `/overview stop <name>` stops one. Nothing changes for you unless you turn the setting on. `namzu/project/context` also accepts an optional `overview` ({ sessionId, projectId, projectName }) naming the conversation that is the project's Overview.

## 0.8.76

### Patch Changes

- Updated dependencies [107e877]
  - @namzu/sdk@84.0.0
  - @namzu/computer-use@4.13.0

## 0.8.75

### Patch Changes

- 5c5cc55: The open checklist keeps the latest finished step above the active one and its overflow row says how many hidden steps are done (`… +3 done`), so a list of seven no longer looks as if the first steps were skipped. A compaction (manual, idle or automatic) carries the checklist with its statuses. Under hypermode the model is told that a one-scope task also gets a workflow (two agents at least, one an independent check), and workflow agents asked for JSON are told to end with the JSON alone. Under hypermode the first edit of a turn that has no workflow is followed by one short reminder to start one (never blocking), and `wait_for_task` on a workflow run id says the result arrives as a new turn.
- Updated dependencies [5c5cc55]
  - @namzu/sdk@83.1.0

## 0.8.74

### Patch Changes

- 976e68b: A project no longer needs a folder. New project, with no folder added, makes a project that works in its own files folder under the Namzu home, instead of a `New project` folder in Documents; its home shows a "No folder yet" chip and card, and "Give access to a folder" adds one (the same folder step as Project settings, Environment). A folder project opens as before with its folder. The project list is now a record written beside `projects.json` and `project-access.json`, which stay as they are, so an older Namzu opens the same folder projects; deleting `project-records.json` builds the record again from them. The Default projects folder setting no longer decides where new projects go.
- 0729824: A project's "What do you want to work on?" note now reaches the model as a short "Project goal:" block in every request of a project conversation (it was labelled "Project brief" with a longer framing). Nothing to change in your setup; the note is still request-only context and is not stored in the conversation.

## 0.8.73

### Patch Changes

- 406712a: A conversation that is not running can be moved to another project: choose Move to project in its menu, or Move in the sidebar when several are selected, then pick the project or Don't work in a project. Namzu first lists what stays behind (scheduled tasks, project memory, files in the old folder, goals and background work, the pin) and you can tick Don't ask again, or turn the question off in Settings under General, Confirm before moving conversations. A conversation that is still replying stays where it is, and the notice says to wait. The original is kept under Archived.
- 8b2c059: A command the permission rules refused now reads Declined in a neutral style instead of a red Failed, and the conversation tab keeps the start of its title in a narrow window instead of shrinking to an empty chip.
- fad978a: A reply that rests on web pages or documents now shows its sources under the answer: small pills that name them (pages from one site fold into "example.org +2"; a document passage reads "lease.pdf, page 3" and shows the passage when you point at it), and a numbered Sources list with the pages first. Clicking a page opens it the way other links in a reply open. The reply's own words stay clean, and nothing is fetched to draw the pills. A new **Copy with citations** button in the reply's actions copies the reply followed by a "Sources" list.
- Updated dependencies [fad978a]
  - @namzu/sdk@83.0.0
  - @namzu/computer-use@4.13.0

## 0.8.72

### Patch Changes

- 8058700: The installer now carries the zip library that Export everything needs. The 0.8.71 installer failed its pack check for want of it and was never published.

## 0.8.71

### Patch Changes

- 5a00f74: Tool servers now have View logs and Edit config in Settings, and Settings > Desktop app has an Export row that saves your chats and plans as a zip file after you choose where.
- 138dfde: Project settings has a Schedules section with the scheduled tasks that work in the project's folder, and a New scheduled task that starts in that folder. The Scheduled page has a project choice (All projects, each project, No project).
- 9515fef: After Namzu replies, the empty message box shows a short suggested next message in dimmed text. Press the right arrow (the left arrow in right-to-left text) to use it, or Tab when no reply is running; typing, Escape or sending drops it. It is on by default and can be turned off in Settings under Your Namzu, Prompt suggestions. It adds one small request to your usage per reply and sends only your last message and the reply.
- 697606c: The Recents heading has a Group and sort menu: group by date, folder or not at all, sort by last updated, date created or name, ascending or descending, show or hide empty folders, and reset to defaults. The defaults are today's look and the choice is kept across restarts.

## 0.8.70

### Patch Changes

- a701de3: If Namzu closes unexpectedly, the next start tells you once and offers Open crash folder. The crash report stays on your computer in the Namzu data folder (old ones are cleared after 30 days or 100 MB), nothing is sent anywhere, and Settings ▸ About lists the folder as Crash reports.
- 1a06d21: A PDF in the document viewer now shows "Page N of M" with a page number you can type, moves one page with PageUp and PageDown (keeping your zoom), and has a Print button that opens the system print dialog.
- 4c69ac2: Pictures in a reply now show in line and open large when you press them. The viewer can zoom (buttons, the + and - keys, the mouse wheel, Fit and 1:1), rotate, save a copy and copy the image. Pictures from the web still show only their description.
- 9c0de27: Namzu now tells you when a scheduled task finishes, stops with an error, skips a step that needs your approval or is held back by a safety setting. You get one notice in the app and one system notification per run, each with an Open button that shows that run. Nothing appears while you are looking at that conversation, and Settings > Notifications decides which kinds you see.
- 50e7721: Ctrl+/ (Cmd+/ on a Mac), the Help menu and the command palette now open one Keyboard shortcuts sheet. It lists every shortcut by group (General, Conversation, Composer, Navigation, Panels), can be searched by name or by key, writes keys the way your system does, and shows the shortcuts you changed in Settings.
- b2ea794: A waking laptop no longer shows errors: waking or unlocking rechecks the engine connections and sign-ins quietly. With no network, a quiet line above the message box says "You are offline. Namzu will continue when the connection is back.", and a message you send is held and goes out when the connection returns.

## 0.8.69

### Patch Changes

- cffab25: Changing a custom endpoint in Settings keeps the `contextWindow` written for it in the settings file.
- Updated dependencies [cffab25]
  - @namzu/sdk@82.0.0
  - @namzu/computer-use@4.13.0

## 0.8.68

### Patch Changes

- Updated dependencies [533e151]
  - @namzu/sdk@81.0.0
  - @namzu/computer-use@4.13.0

## 0.8.67

### Patch Changes

- cbc8f51: Background work reads as one continuous reply: a reply and the turns that follow it when subagents or background commands finish are one message with one footer, the running subagents and commands are one group (**Open**, **View live output**), and what finished is one folded row ("Finished a subagent", "Finished 2 background commands") above the reply that names it. The "Report from subagent" rows are gone. A background command that ends while nothing is being written now starts a reply that says which finished.
- fd3f782: A command you stopped reads "Stopped while running" and is not counted as failed, and a file you sent no longer returns to the message box after Stop. The approval card for a command that runs a script says what it is for and has Open script. A refused command row keeps its copy button, with the command in an expandable block. Reply notifications show words, not Markdown marks. A note Namzu saves to memory is a row with Open, and deleting a memory says that earlier conversations may still mention it. Background runs of scheduled tasks turn on by themselves once a task is active, unless you turned them off.
- Updated dependencies [b105d5a]
- Updated dependencies [fd3f782]
  - @namzu/sdk@80.2.0

## 0.8.66

### Patch Changes

- 21f71b8: Restart now is instant. "Namzu X is ready. Restart to update." appears only after the new copy is unpacked, so the button never waits for it, and the restart no longer waits for the Pal computer's machine to stop (a stop that could take about 5 seconds) or for a process sweep an installed copy does not need. The log gains a `shutdown_timing` line per shutdown phase.

## 0.8.65

### Patch Changes

- Updated dependencies [8bd418a]
  - @namzu/sdk@80.1.1

## 0.8.64

### Patch Changes

- 60d3792: The conversation you are working in now leads its project's list and Recents. Sending or receiving a message, or a reply starting or ending, lifts that conversation to the top at once, even when the saved time has not caught up; streamed text does not move rows.

## 0.8.63

### Patch Changes

- Updated dependencies [60332cd]
  - @namzu/sdk@80.1.0

## 0.8.62

### Patch Changes

- 97cbcae: The sidebar no longer lists the temporary folders of chats without a project (names like `2026-12-06-5b7949`) under Projects for a moment after Desktop starts. They were listed because the first frame is drawn from the saved project list before any folder is looked at; such a folder is now recognised by its place under Namzu's scratch folder and shown only under Recents as "No project", in every list the window reads. Nothing is deleted or moved.
- 36abe65: Restarting to update no longer opens an "Installing update" window on an installed copy: Restart waits for an unpacking that is still running, switches at once and shows at most a small "Restarting to update..." line. The update log records the feed line as info and names why an update step failed (network, http, parse, verify, no feed).

## 0.8.61

### Patch Changes

- Updated dependencies [634532d]
  - @namzu/sdk@80.0.0
  - @namzu/computer-use@4.13.0

## 0.8.60

### Patch Changes

- db28665: The model can run a workflow in Desktop. A card asks before it starts, the call reads "Ran workflow" with a small card under it (name, agents, time, one dot per agent, Stop), the run is listed under Background tasks with its phases and what each agent did, one quiet line says when it ended, and a run stopped when Namzu closed offers Continue it.

## 0.8.59

### Patch Changes

- e27f668: Two small timing slips in the Desktop window are fixed. A message waiting for a Pal that sat in the Pal's page could vanish ("1 unread message" and its Start button) when the earlier check of the Pal's inbox, made before the message was delivered, answered after the later one, because the Pal's computer was slow to report; the page now keeps the answer to the newest check. And opening the app again from the tray right after its window closed could fail to open a window when the closed window had not yet let go of its place; the new window now opens as soon as it has. Nothing to change on your side.
- 566b279: Scheduled tasks: turning on "Also run tasks when Namzu is closed" while Desktop is open keeps the task (the waiting daemon now reports itself in its own file, and a failure names a plain reason); "Set up manually" runs on the model new conversations use, even with a subscription sign-in and no saved preferences, and adds a Model row and a Once frequency; opening a scheduled run continues on the model it ran on, and when that service is signed out the follow-up is blocked with a sign-in line instead of going to another service. Nothing to change on your side.
- 06d4336: Desktop: Appearance "System" now follows the device when Windows switches between light and dark, instead of staying on the colour it had at launch; the "Update..." button on a program update notice opens that program's row in Settings (and waits while a dialog is open); a new conversation starts with the reasoning effort you last chose for that model; a project in the sidebar shows when one of its conversations is waiting for you, also when the project is folded; a new "Default projects folder" setting (and `NAMZU_PROJECTS_DIR`) decides where new projects are made, the New project form shows the path, and a test profile keeps its projects inside the profile; attached and made PDF, Word, Excel and PowerPoint files show their own icon, colour and format name. Nothing to change on your side.
- Updated dependencies [e4e5f17]
- Updated dependencies [73824d5]
- Updated dependencies [b756952]
- Updated dependencies [a543d98]
  - @namzu/sdk@79.7.0

## 0.8.58

### Patch Changes

- 8f78e53: Desktop project settings: what you write under "What do you want to work on?" is now read by the model in every conversation of that project, and the model and effort you pick for "Helper agents" are what agents a conversation starts run on. The model pickers show the model in effect with a Default entry, the five pages share one look (no native drop-downs, one heading rhythm, a proper empty Usage page), the name and icon are one field, an archived project offers Unarchive, and a settings gear in the project's header opens the dialog. Nothing to change on your side.

## 0.8.57

### Patch Changes

- 41b4c32: The row of buttons under a message is a compact toolbar: the copy, branch, rewind, retry and edit buttons sit 2 px apart (they were 6 px apart under your own messages) with 16 px icons in 24 px buttons, and the time keeps a little more room before the first button. Your messages, replies and failed replies share the same spacing.
- c8c4fd9: Desktop notices a new release within minutes instead of hours. It checks the update feed and the engine's feed every 15 minutes while it runs (a conditional request, so an unchanged feed costs a 304), and also when the window gains focus, the computer wakes or unlocks or the network comes back, if the last check is five minutes old. A failed check backs off up to an hour. A new version still downloads in the background and shows "Restart to update" as before.

## 0.8.56

### Patch Changes

- c9f6b8c: Tooltips, menus, popovers, hover cards and selects no longer open under the window's minimize, maximize and close buttons: near the top of the window they open below their trigger instead of being cut off.
- 0c084bf: Notice toasts now come up centred on the conversation pane (or on the page's own area on Scheduled, Plugins and Settings) instead of at the bottom left, and a wrapped line lines up with the first line's text.

## 0.8.55

### Patch Changes

- cbc845c: Updates work again. Desktop 0.8.51 to 0.8.54 shipped without an update feed, so Settings said "This copy can't update itself" and no copy received updates. The feed is now written into every packed copy and the build refuses to produce one without it, and a copy with no feed in its files uses the built-in one. Copies on 0.8.51 to 0.8.54 cannot fetch this fix themselves: install the new version by hand once; after that updates arrive in the background again.

## 0.8.54

### Patch Changes

- 6f823cf: A window whose page has crashed is no longer sent a program-update notice, which wrote an "Error sending from webContents" line to the log each time the window was reloaded.
- 9f8b8b0: When the engine lists no model service at start (its read of the saved key hit a lock or a scan), Desktop now asks it once to look again and reads the list again, instead of showing "Connect a model to start" for a key that is saved.
- f08d830: While a program update runs in Settings, the row says "The update is running in the background." when it runs without a terminal tab, which is how Desktop runs it; it said "in its own terminal tab" even when no tab was opened.

## 0.8.53

### Patch Changes

- 734d5a8: While your own use of the computer holds a computer-use run, the status line under the running step now says so in plain words ("Paused: you are using Notepad. Going on when you stop.") until the run goes on.
- Updated dependencies [7cfcac2]
- Updated dependencies [734d5a8]
- Updated dependencies [40fdc7c]
- Updated dependencies [14b5387]
  - @namzu/computer-use@4.13.0
  - @namzu/sdk@79.6.0

## 0.8.52

### Patch Changes

- f7ffc47: The keyless Zen free models are removed, because the free route no longer works.

  `@namzu/zen` (major): `new ZenProvider()` with a missing, blank or `public` `apiKey` now throws `Zen requires an API key.` (it used to run anonymously, defaulting to `space-bunny-free`); the default model is `glm-5.3-flash`. Removed exports: `ZEN_FREE_TIER_BASE_URL`, `isExperimentalFreeZenModel` from `@namzu/zen/catalogue`, and the `ZenModel.supportsAnonymousAccess` field (the bundled snapshot and the catalogue generator no longer carry it; a saved catalogue that still has the key is read and the key dropped). What to do: pass `apiKey` from opencode.ai/zen. Models priced at zero stay listed as ordinary models and are called with your key.

  `@namzu/cli` (major, changed defaults): with nothing connected there is no automatic model any more, so a fresh install opens the setup screen instead of starting on Zen; `OPENCODE_API_KEY=public` is treated as no key; `--provider zen --model <free id>` without a Zen key fails with the missing-credential message; the Zen registry default is `glm-5.3-flash` and it requires a key; `isAnonymousZen` is no longer exported. The model-list `group`, the connection `state: 'free'` / `how: 'free'` and the `anonymous` flag are gone from the Desktop host wire (an older Desktop ignores them). A saved choice of a free Zen model with no Zen key is cleared once at the next start with "The free models were removed. Connect a model to continue." What to do: connect a provider (a sign-in, an API key, or a local server), or set `OPENCODE_API_KEY` to a real Zen key.

  `@namzu/desktop` (patch): a computer with nothing connected shows "Connect a model to start" with a Connect a model button; the first-open free-model note, the Settings free row and the free-model 403 copy are gone.

  `@namzu/sdk` (patch): a note in the agents guide no longer describes the keyless route.

- Updated dependencies [f7ffc47]
  - @namzu/sdk@79.5.1

## 0.8.51

### Patch Changes

- 571af4e: Settings, Plugins no longer repeats the Plugins page. It now shows only the plugin settings, with a Manage plugins button that opens the Plugins page; the list, chips, filter and Add are on that page only. A link or search for Extensions opens the Plugins page on the Extensions chip.
- 99b445f: The update helper that ships with Desktop learns to prepare a new version in its own folder in the background: unpack, verify every file against a manifest, run the new app's self-check and clean up older versions, without renaming anything that is in use. Nothing changes for a person yet; the app does not call these commands until the new updater lands, and the existing swap update works as before.
- 93b09e6: Groundwork for updates that run the new version on the next start without installing again: a small launcher program and its rules (one folder per version, a pointer file, a 60-second trial with automatic rollback, cleanup of old versions). The app does not use it yet, so nothing changes when you update or run Desktop.
- cbe3b91: Updates no longer run an installer. Namzu downloads and unpacks the next version in the background while it runs; Restart to update, or the next start, opens the new version in a second or two, and the previous version stays as the way back if the new one does not start. The first update from this release is still done by the old way (one last install that converts your folder); after it, no installer window appears for updates. Your conversations and settings are not touched.

  A scheduled task on Windows no longer stops working after an update: it starts the launcher, which runs the current version. Closing Namzu normally within seconds of an update is no longer counted as a failed start.

## 0.8.50

### Patch Changes

- 691421f: The app can wear a brand pack: wherever Namzu writes its own name (sidebar, start screen, window titles, tray, dialogs, notifications, Settings, About, the Plugins list) the pack's product name is written instead, in the same typography, size and colour, and a pack's small logo takes the place of the small mark. Nothing else changes: no colours, no badge, no new layout. Without a pack nothing changes.
- 73fc103: The spreadsheet preview now shows the charts in a workbook. A chart sits over the cells it is anchored to, follows the grid when you scroll, and keeps its title, legend, axis titles and series colours; column, bar, line, area, pie, doughnut and scatter charts are drawn, and a kind that is not drawn (such as radar) shows a box with its title and a plain line saying to open the file in a spreadsheet app. Before, a workbook that opened with charts in a spreadsheet app showed only the cells. Nothing to change on your side.
- Updated dependencies [691421f]
  - @namzu/sdk@79.5.0

## 0.8.49

### Patch Changes

- f72dc4e: The installer carries the computer use driver (cua-driver 0.73.1, the same pinned build the engine downloads), so computer use on Windows works the first time and offline. The command tool on a PC without Git for Windows runs lines in the portable Git's own shell instead of asking for approval per cmd.exe line. Settings ▸ Desktop app ▸ Programs Namzu works with lists each program the app carries (Node.js and npm, Git, Command shell, Windows helper, Computer use driver) as Installed or Missing (read from the files, nothing is started), with a reason when missing. A build that lost any of them fails at packaging, and the install smoke starts each one with nothing but System32 on PATH.
- Updated dependencies [f72dc4e]
- Updated dependencies [e8d308d]
- Updated dependencies [6da672c]
- Updated dependencies [d9124b6]
  - @namzu/computer-use@4.12.0
  - @namzu/sdk@79.4.0

## 0.8.48

### Patch Changes

- 70cac77: A file link in a reply opens the viewer again when it names a `file://` address, a Windows drive path, a name with spaces in angle brackets, or a file made outside the project folder. Save a copy now offers the file's own type (Excel workbook, Word document and so on) first and keeps its extension.
- 8040cf8: Python that comes with Namzu no longer reads "Not working" on a slow first start, and nothing waits for it to be ready. On a fresh Windows install the first start reads thousands of new files while the virus scanner looks at each one, so the old 5 second import check timed out and the shell never got Python. Now the shell puts Python on PATH whenever its folder is present and valid (a file check; no process is started, nothing is timed), the model's prompt line follows presence and says Python is for any scripting task, and the pip layer is made on the first `pip` command instead of at start. Settings shows "Python: Installed · 3.12.14 · 22 libraries (+2 added)" read from the files ("Missing" only when the folder is absent), and a Check button runs a real one-off check on demand (120 second limit) with a plain result. The row, `namzu runtime status` and the prompt line call it "Python".

  SDK (additive, one default changed): new `presentPythonRuntime()`; `healthyPythonRuntime()` is now `@deprecated` and returns the same thing, the runtime when present, not only after an import check passed. `checkPythonRuntime` is now a plain on-demand check with a 120 second default limit (was 5 seconds) and no cache; `PythonRunner`, `PythonRun`, `IMPORT_TIMEOUT_MS` and a `runner`/`timeoutMs` option are added, and `home`, `fresh`, `now` and `clearPythonHealthCache` are `@deprecated` no-ops. `settledPythonLayer()` now creates the layer on first use. To keep the old behaviour of putting Python on PATH only after an import check, call `checkPythonRuntime` yourself first.

- 7a11345: The subagent pane can be dragged wider like the Files and Browser panes: drag its left edge, use the arrow keys, double-click to reset, or use the wide button; the width is remembered.
- Updated dependencies [8040cf8]
  - @namzu/sdk@79.3.0

## 0.8.47

### Patch Changes

- a36d234: Computer use keeps a step trail you can read afterwards. Nothing breaks and no default narrows: the new setting `computerUse.trail` is `text` unless you change it, which keeps one line per step the agent took on your screen (what it did, in which app, whether it worked; typed text only as a character count, never field values, addresses cut to their host). Set it to `off` to keep nothing, or to `pictures` to also keep small pictures of the screen (off until you choose them). Read the lines with `namzu computer trail`; Namzu Desktop lists them under "What I did" in the Session pane. `@namzu/computer-use` exports `createTrailStore`, `readTrail`, `formatTrailRow` and the `trail` option of `SubprocessComputerUseHost`.
- 557f84b: Settings, Computer use: a row "Use my keyboard and mouse" (Ask me, Never, Whenever you are still) for what Namzu does when a step can only be done with your real keyboard or mouse.
- 16598ce: While Namzu works on your computer, Desktop draws a soft glow along the edge of every screen on macOS and Linux (Windows uses the native helper). It dims while the model thinks and goes when the turn ends. The setting is `computerUse.screenSignal` under Settings, Computer use.
- 0b17f4d: A file the person asks for is now saved in the folder the conversation works in instead of the hidden scratch folder, and Desktop's Outputs lists files a shell command made or named, plus every file the agent hands over (a file in a temporary folder shows a hint and Save a copy). Pressing a file chip or card opens the in-app preview beside the conversation, also for a handed-over file outside the folder; the system app is the menu's Open in default app. Nothing to change in your setup.
- cc76d49: The Plugins page sits in the middle of the window again, in the same column as the other full pages, with the sidebar open or collapsed.
- a53d4b1: The collapsed navigation rail now lists Scheduled and Plugins under New conversation and Search, in the same order as the open sidebar, and keeps only the Settings gear at the bottom.
- Updated dependencies [0b4c188]
- Updated dependencies [a36d234]
- Updated dependencies [28fecf8]
- Updated dependencies [f605fcf]
- Updated dependencies [4fdd8ef]
- Updated dependencies [557f84b]
- Updated dependencies [557f84b]
- Updated dependencies [92009a4]
- Updated dependencies [9220fd7]
- Updated dependencies [16598ce]
- Updated dependencies [e0a10b4]
- Updated dependencies [831217a]
  - @namzu/computer-use@4.11.0
  - @namzu/sdk@79.2.0

## 0.8.46

### Patch Changes

- b68a06b: `computer_use` now reads `action` as `type`, so a model that names the operation `action` is no longer sent back to retry; a call naming two different operations is refused with a plain message. A request the tool refuses now says what was wrong ("The request named a field the tool doesn't know: action") instead of "Namzu sent the tool a request it couldn't read".
- da00918: The installer carries its own Python 3.12 with the document libraries (openpyxl, python-docx, python-pptx, pypdf, pdfplumber, reportlab, pandas, numpy and others) under resources/runtime/python, so making a Word, Excel, PowerPoint or PDF file needs no Python on the machine. The installer is about 145 MB larger unpacked. Nothing to do on your side.
- 5e2329b: Settings now says plainly which engine Namzu uses: its own, kept up to date, with the command line version you see in `namzu --version`. An older stored engine that the new app simply outgrew is no longer reported as a "newer version that failed its checks", and old give-up notes disappear after a week. "Use this app's own engine" moved under Advanced, and Check for updates on that page also looks for a new engine.
- 3b51407: Settings ▸ Desktop app ▸ Programs Namzu works with gains a "Python for documents" row: it says Ready with the Python version and library count, or Not working with a plain reason, and Check again runs the check again. The app tells the engine it starts where its own document Python is, and local speech looks for its Python in that same folder first.
- e34e141: The spreadsheet viewer in the Files pane now looks like a spreadsheet: sheet tabs along the bottom with their full names, a name box and a formula bar for the selected cell, column letters and row numbers, and the workbook's own fills, fonts, borders, number and date formats, merged cells, widths and frozen panes. A workbook whose every element carries a prefix opens instead of failing, a formula with no stored result shows its calculated value instead of an empty cell, and a large sheet no longer stops at 1,000 rows (the limit is 50,000 rows, 200 columns). Nothing to do on your side; the viewer stays read-only and "Save a copy" and "Open" are unchanged.
- 82ef8bb: The sidebar's header band and the top bar's hairline end on one line again: the band had grown 6 px taller than the top bar, so the two lines no longer met. Nothing to do on your side.
- 71e00ac: The Plugins page has a Plugins chip beside Connectors, Skills and Extensions, which lists plugin packages only. The first section's heading follows the chip (Yours under All, then Your plugins, Your connectors, Your skills, Your extensions), each chip says its own words when it is empty, and "No plugins are installed for this project." no longer appears above a list that has rows.
- 80b385e: The document Python can install libraries. A `pip install` in the shell tool now lands in a writable layer in Namzu's own folder (`~/.namzu/runtimes/python-env/<version>`; Desktop keeps it in its data folder), never in the system or in the read-only runtime, and the preinstalled libraries stay visible. Libraries added are remembered and reinstalled when a newer runtime replaces the base. New SDK exports: `ensurePythonLayer`, `readAddedPackages`, `recordAddedPackages`, `inspectPythonLayer`, `pythonEnvPaths`, `readyPythonLayer`, `settledPythonLayer`; `withPythonRuntime` takes an optional layer as its fourth argument, and a shell command's environment gains `PIP_DISABLE_PIP_VERSION_CHECK=1` and `VIRTUAL_ENV` (a person's own `VIRTUAL_ENV` is removed there). The model is told it may `pip install` what is missing instead of that the libraries are fixed. New terminal commands `namzu runtime status` and `namzu runtime setup` (setup says the download is not published yet). Desktop's Python for documents row shows how many libraries were added. Nothing is removed; no existing export changed.
- 57cf70a: The engine Desktop carries reads spreadsheets from any program, including `.xls` and `.ods`, and works out formula values a file leaves out.
- Updated dependencies [b68a06b]
- Updated dependencies [80b385e]
- Updated dependencies [22483fb]
- Updated dependencies [57cf70a]
  - @namzu/sdk@79.1.0

## 0.8.45

### Patch Changes

- 1115191: Desktop gains an Edit project dialog: a project can carry several source folders, and the engine can read and edit the extra ones in new conversations. The desktop host now answers `namzu/project/folders` (new, optional; an older Desktop never calls it and an older engine that lacks it is simply not told about the extra folders) and passes the folders it is given to each new conversation as additional directories, after checking each is an absolute path to an existing folder; nothing changes for the terminal or `exec`, and no existing method, flag or default changed.
- 665d5cb: Sources, attachments, output cards and the file trees show a mark for each kind of file.
- ad251d0: Project settings gains three pages. Environment turns the computer on or off for one project and lists extra folders Namzu may read and edit there without asking (each is chosen in the folder dialog, a drive, the home folder or a system folder is refused, and the list reaches the project's engine as `--add-dir` when it starts). Usage shows the tokens the project's conversations used, as input, output, cache write and cache read, with a bar and a table by conversation. Advanced pauses a project (its engine stops and it takes no new work until resumed, also after a restart) and restarts its engine.
- 77d42c2: A project in the sidebar shows a card when you rest the pointer on it (name, pin, number of chats, folder, Edit project), and its menu now has Pin, Edit, Open in the file manager, Archive chats (asks first) and Remove project. Pinned projects stay at the top. Rename project is now part of Edit.
- 0275deb: Desktop has a Project settings dialog, opened from a project's menu. General sets the project's name and icon, a short note about the work, the model new conversations start on, and archives the project. Memory edits the project's instructions (up to 16,000 characters), lists its saved memory, and sends a request to change it as a new conversation.
- de7fc94: A machine on your Namzu network now goes by a made-up two-word name such as `quiet-harbor` instead of its host name, which often carries a person's name and was sent to every machine on the network. The name is made once and kept; a name you set with `network.machineName` or `namzu peers rename` is kept, and clearing the setting goes back to the made-up one. A machine that had saved its host name as its name gets a made-up one at its next start. Machines are still told apart by their key-derived id, so peers keep matching after both update. SDK: new `generateMachineName` and `generateAnotherMachineName` (also at `@namzu/sdk/machine-name`); `createNamzuNetwork` no longer falls back to the host name when no `machineName` is given, so a host that relied on that must pass the name it wants. To keep the old behaviour, pass `machineName: os.hostname()` (the old default was the host name up to its first dot). A saved name that equals the host name is also replaced by a made-up one at the next start, unless `machineName` is given. Desktop shows the name in Settings with a **Generate another** button.
- 6e18bff: Opening a made file from Outputs no longer says "That path is not inside this project" when the file is inside the project under another spelling (drive-letter case, slashes, a `\\?\` prefix, `/mnt/c/...`, a linked folder). A file outside the folder that the conversation made or handed over opens read-only.
- 0ad2b39: A plugin can now carry extensions. Put signed `.nzx` packages (at most four) in an `extensions/` folder at the plugin's root; `namzu plugin install` checks each the way `namzu extension add` does, lists what it asks for in the install preview, and adds it off, so turning it on still shows its notice. A package that fails the checks is left out and the plugin installs without it. `namzu plugin uninstall` removes an extension only when no file and no other plugin still added it, and keeps what it collected unless `--delete-data` is given. Nothing breaks for plugins without the folder; the `namzu/plugins` results gain optional `extensions` fields and `namzu/plugins/uninstall` takes the optional `deleteExtensionData`, and `namzu/extensions/list` rows gain `origins`.

  Desktop manages plugins and extensions in one place: an Extensions chip, a kind tag on each row, real state words for an extension, and the old Extensions link opens Plugins on that chip.

- 50c2c2d: The Plugins page lines up: the title has a more menu on its line, the search takes the free width beside one segmented control, the filter and Add, and each row shows its badge, a dot and its source under the name.
- 3493f43: A message sent into a running reply now shows above the answer to it, not at the end of the previous answer.
- Updated dependencies [de7fc94]
- Updated dependencies [e0364d0]
  - @namzu/sdk@79.0.0
  - @namzu/computer-use@4.10.0

## 0.8.44

### Patch Changes

- 629d1ea: Dropping files onto the window works while a conversation is still opening or a message is going out, and on the New conversation screen: the files wait and are added when it is ready. The drop overlay blurs only the conversation area and says "Drop to attach" in its middle. Attaching a file no longer holds the main process (the control-character scan, the drafts write and picture re-encoding were moved out of the way), and the diagnostic log records `ui_stalled` when the main process is held for a quarter of a second.
- d41775b: Folder choosers such as "Use existing folder" open at once, starting in the last folder or Documents. Resolving the chosen folder no longer freezes the app, and the log records how long each chooser took.
- fcafb76: Choosing an existing folder asks "Trust this folder?" at once, before anything is started in it, and checks the folder for programs that would start by themselves while the dialog is open. Trust adds the project row immediately and the engine starts behind it, so "Use existing folder" no longer waits for a slow check or an engine start. Cancel stops the check and adds nothing.
- 151a68d: The bottom of the sidebar, open or collapsed, shows only the Settings gear. A waiting update is now a small dot on the gear, which opens Settings > Updates, instead of a separate download button beside it. Plugins stays as a row under Scheduled.
- c110b5c: A program Namzu works with that is not installed (Codex CLI, Claude Code) now installs from an Install button in Settings and in the chat engine picker, in the background, with no terminal; the row shows the progress, the installed version or a plain reason, and the command is only behind "Install another way".
- f48990c: Settings: the Updates rows lead the Desktop app page with the version, the update state and a Check for updates button, About shows the same state and buttons, and a waiting update puts a small dot on Settings and on Desktop app. Searching "update" or "güncelle" finds them. Nothing to do on upgrade; automatic downloads stay on.
- Updated dependencies [86aee5e]
- Updated dependencies [59b65bd]
  - @namzu/sdk@78.5.0

## 0.8.43

### Patch Changes

- 5fc054e: Right-clicking the message box (or selected text, a link, an image) now opens the standard menu with Cut, Copy, Paste and Select All, greyed when they do not apply.
- cc41324: The usage ring beside the model now follows the provider of the selected model: another provider's full usage window no longer paints it red. The red sentence under the composer is removed; when the selected provider is at its limit the ring turns red and its tooltip names the window and the reset time.
- Updated dependencies [88f3a34]
  - @namzu/sdk@78.4.1

## 0.8.42

### Patch Changes

- 61099fb: The Customize page is now the Plugins page: plugins, your own skills, connectors and programs you added from a file are one list with the chips All, Connectors and Skills, instead of three tabs. Your plugins, what your marketplaces offer and what is built in each have a section, and the same list is Settings, Plugins (the section that was called Extensions, which also absorbed the tool servers panel). The sidebar has a Plugins row under Scheduled. Nothing you installed or saved changes, and links, slash commands and searches that use the old names (Customize, Extensions, Tools) still land in the right place.
- adb952b: When a connected tool needs signing in and your first message cannot start, the error card shows which tool and why again, behind Details, so you can open Settings, Plugins and sign in. It had shown only "Your message wasn’t sent".

## 0.8.41

### Patch Changes

- 561dda0: `ask_user_question` can ask an open or numeric question: a question takes `kind` (`choice` by default, `text` or `number`), `placeholder` for text, `min`, `max`, `step`, `defaultValue` and `unit` for number, a `description` helper line, and the call takes an optional `title`. Options are required only for a choice; a field on the wrong kind is refused with the shape it expects. Nothing changes for existing calls. A host that draws questions should show `UserQuestionItem.kind` (absent means choice) and send the typed text back in `freeText`; the terminal, Desktop and AG-UI already do.
- d30a9f1: The question card is tighter: a muted header, a bold question with the pager and a close, compact rows with number boxes and thin dividers, and a last row for your own words with Skip.
- 58c02a3: Settings is regrouped by what a row does. The Agent page is gone: "Your Namzu" holds instructions, memory, replies and what Namzu learns, and "Capabilities" holds web and browser, computer use, helpers, goals, guardrails, long conversations and the network. Tools is split between Capabilities and Extensions, Telemetry moved into Privacy, Updates and Speech into Desktop app, the global shortcuts into Keyboard and the spending limits into Usage. Nothing you saved changes, and links or searches that use the old page names still land on the right rows.
- 57964da: New conversation goes back to the draft you left in New (its text and attached files) after you visit a past conversation or restart the app, instead of opening another empty conversation and leaving your text behind. Nothing to change on your side.
- b4f1f50: The Windows task behind background runs no longer starts a hidden, encoded PowerShell, which security software blocks and Windows answered with access denied so no daemon ran. A Desktop install now runs `Namzu.exe --schedule-daemon`, a launcher the app handles before it opens anything; a command-line install uses `conhost.exe --headless`. A task made by an earlier version is registered again in the new form when Namzu starts, with the same name and triggers, and **Repair** uses it too. Nothing to change on your side.
- e6b5401: The Scheduled tasks page matches the reference layout and gains a Set up manually dialog; the "installed but not answering" line no longer sits on an empty page, and turning on background runs is now checked.

  For callers of the desktop host: `namzu/schedule/create` is new (additive), `namzu/schedule/service` may carry a `reason`, and `namzu/schedule/service/set` accepts `repair: true` with `enabled: true`. Turning the service on now answers `ok: false` (and removes the task it made) when no daemon heartbeat appears within 15 seconds; before, it reported success after the task was only registered. Nothing to change in your code to keep the old calls; expect the refusal where the system will not start the task.

- Updated dependencies [561dda0]
  - @namzu/sdk@78.4.0

## 0.8.40

### Patch Changes

- d30a9f1: The question card is tighter: a muted header, a bold question with the pager and a close, compact rows with number boxes and thin dividers, and a last row for your own words with Skip.
- 224f360: A file the agent made or handed over now shows as a small chip (a grey type badge such as DOCX, the name and the size) right inside the reply, after the paragraph that names it, instead of a large card under the reply. Click opens the preview, Ctrl or Cmd with click opens the file with its app, and the "..." button or a right-click gives open, show in folder, save a copy and copy.
- 4d7c0a4: The picture viewer now fits the window instead of running past the bottom, its close button no longer sits under the window's own buttons, and those buttons dim together with the page when a dialog or the viewer is open.
- d81daa6: A new conversation no longer keeps the Session pane open before it has a message, and the line under the title bar now runs the full width on the home screen when a pane is open.
- 85988c5: A chat without a project now shows its own temporary folder in the Files pane: files open as previews, paths in replies and steps are clickable again, and a file the agent hands over keeps its card instead of disappearing when the reply names it.
- ca303d3: The sidebar's Search is now a row directly under New conversation, with its keys shown on hover, instead of a small icon beside the word Namzu. The collapsed rail keeps a Search icon under New conversation with a two-line tooltip.
- 753e6fa: The Sources rows in the Session pane can now be clicked: a picture opens in the viewer with the conversation's other pictures, a file takes you to its message, and a "…" menu on each row offers Open picture, Show in conversation and Copy file name. It also opens by right-click, the menu key or Shift+F10.
- df1be8a: An opened command step shows its output under a header row with the exit code at the left and the copy icon at the right, so the icon no longer sits on top of the output text.
- dd86b71: A tooltip no longer flashes open when a reply finishes and its action row, with the time, appears under a pointer that is resting. Tooltips now open when the pointer is moved onto the button or it takes keyboard focus.

## 0.8.39

### Patch Changes

- e54a383: Pressing Escape ends a computer-use burst on Windows with the packed native helper, as it did with the PowerShell scripts. Nothing to do.
- 98b7d00: The Windows installer now carries the native helper, and the app hands it to the engine, so computer use on Windows reads and drives the desktop through it instead of running PowerShell scripts. Nothing to do: a helper path you set yourself in `NAMZU_NATIVE_HELPER` is still used instead.
- 2bf7bd5: Restarting to update Desktop on Windows is faster and can no longer be interrupted by opening the app again. Once the new version has been unpacked in the background, Restart now (or a quit that installs it) hands the last step to a small helper that waits for Namzu to close, swaps the new copy in, shows a short "Updating Namzu..." window with a bar, and starts the new version; if the new version does not start, the previous one is put back. Opening Namzu while that happens shows "Namzu is updating and will open in a moment" instead of starting a second copy. If anything goes wrong, one line on the next start says what was kept. Nothing to do on your side; conversations and settings are never touched. Without the helper the installer updates as before.

  The update now always runs the helper that ships with the new version, falling back to the installed helper and then to the installer, so an update can never end without a way to finish. The installer's own swap of an unpacked copy now works (it silently fell back to unpacking before).

- d987661: Updating Desktop on Windows no longer removes the installed copy before the new one is in place. The installer keeps the old folder beside the new one until the new copy is complete, puts it back and starts it again if the update fails, and recovers it on the next run if the installer itself was stopped. Nothing to do on your side; conversations and settings are never touched. The new version is also unpacked quietly beside the installed one while you keep working, so Restart now only swaps it in, and a ready update shows as a quiet line at the top of the window instead of a dialog. Later installs it when you quit. If any step fails, your current version is kept and started again.
- be6b771: Desktop no longer deletes an update it is unpacking in the background. A cleanup that runs a minute after start could remove the half-unpacked copy, so Restart installed the update the slow way. Nothing to do on your side.
- Updated dependencies [e54a383]
  - @namzu/computer-use@4.10.0

## 0.8.38

### Patch Changes

- c8933e9: The window drop overlay, attachment list, image viewer, new-project screen and an unsent message row now take their corner radii, shadow and layer from the shared scales, so they look the same with only rounding differences of a pixel or two.
- 576a056: The desktop host answers a new `namzu/agents/send` method, which writes a message to a running subagent of an open conversation, and the `namzu/agents/list` and `namzu/agents/read` answers carry more fields (title, model, tokens, tool calls, start and end times, the agent's task, and whether it was stopped or saved). Nothing is removed or changed for an existing caller; an application that does not use the new method and fields needs no change. Desktop shows a subagent as a row, a working chip and a right panel with a message box.
- Updated dependencies [36fda5d]
  - @namzu/sdk@78.3.1

## 0.8.37

### Patch Changes

- 713e272: On Windows, when there is no usable Claude Code or Codex sign-in in your Windows account, Namzu now also looks in the WSL distributions that are already running and uses the sign-in it finds there, in place; a stopped distribution is never started, and a credential is never copied out of WSL. The provider list gains two optional fields, `fromWsl` (the distribution in use) and `wslStopped` (stopped distributions that may hold a sign-in); nothing existing changes. In Desktop, a conversation on Namzu's own provider never shows terminal sign-in advice any more. The card for an expired Claude sign-in has Sign in to Claude (opens the browser, takes the pasted code, then tries the failed reply again), Use another model, and a Retry that says "Still signed out" when nothing changed. Settings, under Models, says when a sign-in comes from WSL.
- 01a63fa: Updating a separately installed command line from Settings no longer asks you to open a trusted folder first. The update runs in the background and the row shows its progress and result; where a terminal is needed it starts in Namzu's own folder.
- 4fbb8b9: A file the agent made now shows Open and Save a copy on its card without hovering, and keeps them on touch screens. Made files can also be shown in their folder, and the Files pane header has a Save a copy button.
- 78938cd: Namzu Desktop no longer shows a terminal command to use the app. A held or unconfirmed scheduled task has Review and confirm, which shows what the task will run and confirms it; a signed-out outside engine has a Sign in button that opens its own sign-in in a terminal tab; New task, templates and Edit start a conversation with Namzu; an update Namzu cannot run says to update the program the way it was installed. The desktop host gains `namzu/schedule/confirm/review` and `namzu/schedule/confirm` (group `scheduleConfirm`), additive; the schedule job file may now record `desktop` as the surface that confirmed it. Messages the schedule actions return to Desktop no longer carry terminal commands. Nothing existing is removed.
- acc5e1f: The Scheduled tasks page in Namzu Desktop no longer shows a terminal command; a switch "Also run tasks when Namzu is closed" installs or removes the optional schedule service. The desktop host gains the method `namzu/schedule/service/set` (`{ enabled: boolean }`), an additive surface; nothing existing changes.
- e3a4789: Changes now lists staged and untracked files in a folder with no commit yet instead of loading forever, a new PDF or other untracked binary file shows as new (U) rather than modified, the Files breadcrumb starts with the real folder name after a project is renamed, and the model choice on Customize your Pal no longer opens blank.
- 0fa03de: Settings changes show at once and a new project opens at once: its row and home appear while the folder's git setup and the project's engine start behind them.
- c3de3c5: A second launch while Namzu is stuck no longer does nothing: it is logged, and after a few seconds without an answer a dialog offers to end the old Namzu and start. A missing update feed file now reads "Couldn't reach the update feed. Try again later." instead of "Up to date".
- 72fb291: Error and notice cards in Namzu Desktop lay out properly: actions sit at the top right beside the title, the command to run is a block of its own with Copy inside it, and narrow windows stack the actions under the title.
- 5608ef4: A normal multi-step turn now shows its checklist: the plan card appears at the top of the turn even without plan mode or delegated work.
- 7bae2ad: A reply no longer ends because a provider was briefly unavailable or a conversation file was held by another program. The Desktop engine host waits out a paused network, server or rate-limit failure and resumes the same reply (up to four times, in view of the person), the session log waits out a short hold on append before failing the record, and a failed reply's Try again and Details are icons with a tooltip that says why an action is unavailable. Nothing to change on upgrade.
- dbc3767: A message that failed before its reply started is now shown as not sent. The host tells Desktop when a prompt never reached its conversation, and Desktop draws the message muted with a "Not sent" mark and a Send again button, puts its text back in an empty message box, and no longer says "Your message is saved" or offers Try again when nothing was saved. Nothing to change on upgrade.
- Updated dependencies [5608ef4]
- Updated dependencies [9b44fed]
- Updated dependencies [7bae2ad]
- Updated dependencies [dbc3767]
  - @namzu/sdk@78.3.0

## 0.8.36

### Patch Changes

- c3634ff: Copy is now the first icon in every message action row (reply, your own message, failed reply and side chat); the other icons keep their order.
- 78938cd: Namzu Desktop no longer shows a terminal command to use the app. A held or unconfirmed scheduled task has Review and confirm, which shows what the task will run and confirms it; a signed-out outside engine has a Sign in button that opens its own sign-in in a terminal tab; New task, templates and Edit start a conversation with Namzu; an update Namzu cannot run says to update the program the way it was installed. The desktop host gains `namzu/schedule/confirm/review` and `namzu/schedule/confirm` (group `scheduleConfirm`), additive; the schedule job file may now record `desktop` as the surface that confirmed it. Messages the schedule actions return to Desktop no longer carry terminal commands. Nothing existing is removed.
- acc5e1f: The Scheduled tasks page in Namzu Desktop no longer shows a terminal command; a switch "Also run tasks when Namzu is closed" installs or removes the optional schedule service. The desktop host gains the method `namzu/schedule/service/set` (`{ enabled: boolean }`), an additive surface; nothing existing changes.
- 4f9cb6e: A failed reply's Try again and Details are icon buttons like the other message actions, aligned with the reply. On an older failed reply the Try again icon is dimmed and its tooltip says only the latest failed reply can be tried again.
- 72fb291: Error and notice cards in Namzu Desktop lay out properly: actions sit at the top right beside the title, the command to run is a block of its own with Copy inside it, and narrow windows stack the actions under the title.
- 64bf31c: The skill save screen now shows full paths and labels the two places by meaning (All projects, This project). In a conversation with no project of its own, such as one run from the home folder or a Desktop chat folder, it offers only the user place, and `save_skill` refuses a project answer there instead of writing the same file twice.
- 7bae2ad: A reply no longer ends because a provider was briefly unavailable or a conversation file was held by another program. The Desktop engine host waits out a paused network, server or rate-limit failure and resumes the same reply (up to four times, in view of the person), the session log waits out a short hold on append before failing the record, and a failed reply's Try again and Details are icons with a tooltip that says why an action is unavailable. Nothing to change on upgrade.
- f8dd6de: On Windows, a reply no longer fails with "EPERM: operation not permitted, rename" when an antivirus scan, the search indexer or a sync client briefly holds a Namzu file. The SDK adds `renameResilient` and `renameResilientSync` (and `RENAME_BUDGET_MS`), which retry a held rename with a growing pause (up to 10 s async, under a second synchronously), then throw the original error and remove the temporary file; its own atomic writes use them. A session lease renewal that fails is kept and retried instead of ending the turn; only another process taking the session stops it. The CLI and Desktop saves (settings, credentials, conversations, checkpoints and others) use the same helper. Nothing to change for callers.
- Updated dependencies [7bae2ad]
- Updated dependencies [f8dd6de]
  - @namzu/sdk@78.2.0

## 0.8.35

### Patch Changes

- e1fc6b7: In a very narrow window or pane the row under the message box no longer runs past the box's edge: the effort level shortens first, then "Hypermode" becomes a small icon (the word stays in its tooltip and the control's accessible name), and last the model's name is cut with an ellipsis. At normal widths the row reads as before, with the word Hypermode.
- 3810b62: In every menu that marks a chosen row, the check now sits at the right edge, centred on the whole row (including two-line rows like the speed menu), and "Don't work in a project" is a normal row with its check on the right.
- 791be8a: The sidebar's plus opens a new-project screen instead of making a project called "New project" at once. Give the project a name, say what you want to work on (saved as its instructions in `AGENTS.md`), and optionally add a folder. With no folder, Namzu makes `Documents/Namzu/<name>` (numbered when the name is taken); a folder you add is used as it is. Cancel and Escape go back to the view you were on.
- 4ce52c7: Renaming a project that Namzu made now renames its folder too, and its conversations, history and settings follow it. If something is using the folder, or work is running in the project, only the shown name changes and Namzu says why. A folder you chose yourself is never renamed. The new-project screen's picture shows one card instead of a card inside a card.
- 6c4aa83: The menu under a message's Rewind button no longer opens behind the composer: it sits in the popover layer like every other menu and keeps clear of the window edge.
- 23b6cd7: The Settings search is now in the middle of the title bar, wider, and shrinks with the window (an icon in a very narrow one); Ctrl+F or Cmd+F focuses it.
- 96da225: The temporary side chat now looks like the main conversation: your messages are right-aligned bubbles, replies are rendered Markdown with code blocks, lists and links and a Copy button, the box at the bottom is the compact message box with the return-arrow send button, and the header has a close icon and a line saying nothing is saved.
- 440a6f4: The Terminal pane in Namzu Desktop now starts a shell as soon as it opens, in the project folder or the home folder when the conversation has no project, instead of showing "No terminal is open"; closing the last terminal closes the pane. The terminal host also lets a terminal start in the home folder itself. Nothing to change on your side.
- ac6feaa: The top bar of a conversation that has no message yet shows only Terminal and Browser; Session, Changes, Files, Background tasks and the "..." menu appear with the first message, and their shortcuts do nothing until then.
- Updated dependencies [5180e99]
  - @namzu/sdk@78.1.0

## 0.8.34

### Patch Changes

- ace901f: Files dragged over any part of the window are taken: the window blurs and dims, a frame and a "Drop files here" pill show, and the files attach to the open conversation, or the pill says why they cannot. A drop made while an earlier one is still being added now waits its turn instead of being ignored, so several pictures all attach. Pictures in the message box show as a row of large thumbnails that scrolls sideways.

  Pictures are shrunk before they are sent (only when over 2000 px or 512,000 bytes), a message takes up to 20 pictures and 20 other files of up to 30 MB each, and the file chooser opens on "All Files". Sent pictures show as a grid of up to four per row and open large in a viewer with a "7 of 10" pager, Escape to close and the arrow keys to step.

- 6fb68f6: The notice about a default model that needs signing in again is quieter: it shows once per app run, closing it hides it until the sign-in state changes, and its wording is shorter.
- 0e11b90: The Scheduled and Customize pages no longer scroll their title up under the window's top bar and over its buttons; the page now starts below the bar and the title stops at its line.
- e39c41e: A text field no longer draws the green ring when you click into it: its border turns a little lighter instead. Buttons and other controls keep their ring for keyboard focus.
- 682ec68: Desktop: a chat without a project now works in a temporary folder of its own instead of one folder shared by every chat, so files one chat makes no longer mix with another's. The folder is made when the chat is opened, the model is told it is a temporary folder (the engine reads the folder's marker), and an empty one nobody came back to is removed after a week; a folder with any file in it is never deleted. Chats you already have keep their old shared folder. Nothing to change on your side.
- 60ec15b: In Settings, a button that adds or changes something now opens a dialog instead of a form under it. Add endpoint and Add server sit at the right of their section title; adding or editing an endpoint, an API key, a tool server, a rule, a check, a site or a list entry happens in a dialog, and long text settings (instructions, output style, commit text) show a short summary with an Edit button that opens the text in a dialog. Nothing to do on upgrade.
- d315ff1: The word Namzu at the top of the sidebar sits lower: the room above it is the window's corner radius, so it clears the rounded corner and its top margin matches the inset on its left. The search button stays centred on the word's line and the rows below move down with the header.
- 0791775: Settings > Usage in Desktop is no longer empty until a reply. The Desktop host now answers `namzu/limits/refresh` by asking each signed-in Anthropic and Codex subscription for its current usage (read-only requests, never a message; an answer is kept for a minute) and takes an optional `force: true` for the new Refresh button; the notice gains an optional `unavailable.reason` for an account whose usage cannot be read. Additions only: nothing to change when upgrading.
- Updated dependencies [2a909e2]
  - @namzu/sdk@78.0.0
  - @namzu/computer-use@4.9.0

## 0.8.33

### Patch Changes

- f5f6e4d: Copying a reply now pastes it as formatted text (bold, lists, links, tables, code) into Word, Docs, Outlook and Teams, and as clean text without `**` or `#` marks into plain editors. The code block's own Copy button still copies its raw code. Nothing to change on your side.
- 8e34512: The buttons under a message line up and explain themselves. Under your own message: the time, Fork from here, Rewind to here, Edit message and Copy message, right-aligned. Under a reply: Copy reply, Branch from here, Read aloud, Retry and the time, aligned with the reply text. Every button has a two-line tooltip, and a message's time reads "Just now" or "Today" with the full date on hover. Nothing to change on your side.

  Two things are no longer shown in a reply: the "Done in 3m 16s · 1 file +1 −0" line under it (the Changes button in the top bar opens the same files), and rows like "Loaded tools: task_create, task_update", which were the app loading tools for the model. Undo and Redo of a whole reply, which were in that line, are now at the top of the Changes pane: each reply that changed files has a group there with "Undo these changes" and, after an undo, "Redo", with the same preview and confirmation as before.

- a00da6e: A finished command in a Desktop conversation opens as an input and an output: the step's own title, **Failed** in red with the step already open, the command in a dark box, the exit code on its own line, then what it printed.
- Updated dependencies [a00da6e]
  - @namzu/sdk@77.3.0

## 0.8.32

### Patch Changes

- b4ff0f5: The composer's speed choice is now a lightning-bolt button just before the model name, shown only where the model offers a faster speed. It opens Standard, Fast and Ultrafast (where offered) with the cost of each and a check on the one in use. The model menu no longer has a Speed section. The choice still applies to your next message.

  The model menu's rows are as they were before, with the name, its line, the check and the shortcut number and no favourite or hide buttons. Favouriting and hiding a model are now in **Manage models**, which lists the models with a star and a hide button each.

- 24baa67: A turn's plan now shows as one card at the top of the turn: a check for done steps, a spinner on the working step (in its present-tense wording), dashed circles for waiting steps, muted text for all but the working step. The card stays after the turn ends with its final states, and the plan is no longer repeated inside the work block. Nothing to do on upgrade.
- 32d291f: A slow engine no longer shows the red "Namzu did not answer" banner in Desktop. A request that takes over 30 seconds shows a quiet "Still working on it" notice and is still answered; an engine that says nothing for two minutes is restarted and reconnected by the app, and the conversation continues. On Windows, a settings save waits for its permission checks at most 6 seconds in all (3 per helper program) and no longer re-checks a folder it already could not narrow, and ending a tool's process tree waits at most 5 seconds. Desktop also says plainly when `NAMZU_HOME` was changed in Windows after the app started. No change is needed from callers.
- Updated dependencies [32d291f]
  - @namzu/sdk@77.2.1

## 0.8.31

### Patch Changes

- 41e137a: A saved default model whose service is no longer on the computer (for example a Claude sign-in that expired) no longer makes every new or restored conversation show "This model is not set up yet". The conversation opens on the first service that is available, the model label shows the model it really uses, and one line says which sign-in is needed with Sign in and Switch model. No action is needed to keep the old behaviour; sign in again to return to the saved model.
- 7571c5e: Attaching several files at once works: a file that cannot be attached is named in a note and the others still go through, up to 20 files per message. Large pictures are scaled down instead of refused, and PDF, Word, PowerPoint, Excel and long or older-encoded text files can be attached; the model reads them from a copy saved in the project's `.namzu/attachments` folder.
- d42da64: Desktop reaches a usable screen much sooner after a restart: the engine's file check is remembered between runs (the full hash still runs after the first screen), the engine starts earlier, saved messages and the last provider list show at once, and a Claude sign-in that has expired on this computer is named as expired instead of "not set up".
- 5eceb69: A command such as `npm list -g @namzu/cli --depth=0` is no longer stopped as "its program or subcommand is selected at runtime". Lines that only list, show, install or update the CLI's package run as before; a line that can run `namzu send` is still refused.
- 63ce43b: Settings no longer ask for a confirmation when a switch goes back to the value Namzu ships with (for example Read web pages, Plugins, command line updates, Disable auto mode). Only a move toward the risky side asks. The Use default button now keeps its place beside a switch, so a row no longer grows when a value is saved, and the Desktop app's own switches (system tray, keep awake, metered downloads, hardware acceleration and the rest) have it too.

## 0.8.30

### Patch Changes

- d1e8c88: The approval card for a skill now reads "Let Namzu use the “document” skill?" instead of "Allow Namzu to skill?".

## 0.8.29

### Patch Changes

- 5661afc: A reply that made files now reads more calmly: its file cards are taller and sit close under the text, a file the text already links gets no separate card, and the copy and retry row comes after the cards. The message box's send and microphone marks are redrawn. Nothing to do on upgrade.

## 0.8.28

### Patch Changes

- 0f2a731: The Files pane now shows Word (.docx), spreadsheet (.xlsx), presentation (.pptx) and PDF files, and a Table view for CSV and TSV files, instead of saying the file is not text. They are drawn in a sandboxed page with no access to the network or to the app; a file that is too large, protected with a password or older than the preview can read gets a plain sentence and Show in folder. Nothing to change on upgrade.
- d60bf45: The message box footer shows the share of the conversation's memory in use (for example `4%`) and no longer adds the cost or "included in your plan" beside it; the cost stays in the tooltip and the context panel. A working line shows one time, the turn's total, instead of a running step's own seconds beside it.
- 189f293: A picture you sent no longer turns into "Preview unavailable" after you restart Desktop, reopen the conversation or send many pictures. Desktop reads it back from the conversation's saved record, and a picture that cannot be shown says "No preview for this file" instead. A HEIC photo is refused with how to save it as JPEG or PNG.
- Updated dependencies [7006cbd]
- Updated dependencies [241ddc7]
  - @namzu/sdk@77.2.0

## 0.8.27

### Patch Changes

- cca2ca6: Settings ▸ Updates no longer marks every program "Could not check" after one failed attempt. The update server is asked up to three times when the network fails or it answers 429 or a 5xx; a failed check keeps the earlier answers (an answer older than a week shows as "Newest known" with its date); and the note above the list says whether the network or the update server failed, with the time of the last good answer.
- 8512a6a: When the engine process ends with an error right after it starts, Desktop now says why: the exit code and the last lines it wrote (with folder paths hidden) appear in the connection error, in the diagnostic log and in the reason shown for a newer engine that was given up. A background engine that keeps exiting at once is no longer restarted without end; after three tries Desktop pauses for five minutes and gives one message that says to open the log folder, update or reinstall.
- 6cfe673: Start from scratch no longer leaves a stray `New project N` folder when the project cannot be opened (for example while the engine is disconnected), and an empty leftover from an earlier failure is reused, so the next project gets the lowest free number. A folder that holds any of your files is never removed or reused.
- ebf28b1: Reconnect after a failed project open no longer clears the error and leaves the screen unchanged: a reconnect that ends in the same failure keeps its text, the failed tab's project is shown with Try again, and a repeated failure says what to do next.
- 6092595: An update that cannot replace the old files no longer fails silently. Before it hands over to the installer the app ends helpers still running from its install folder, and if the old version is still running after the restart it offers the update again with a plain message and a retry. The installer ends leftover programs and says in words when the old files could not be removed. Your conversations and settings are never changed by the updater; the app now compares how many conversations it saw before and after.
- 7bcc938: `web_fetch` no longer ends the whole process when a site answers with a status outside 200 to 599 (a social network answers bots with 999). Before, the host died, the turn showed "Work incomplete" and every tool of the same batch showed "Interrupted". Now the tool says the site refused the request and that the page needs a signed-in browser. Nothing for a caller to change.
- Updated dependencies [1eb8fcd]
- Updated dependencies [7bcc938]
  - @namzu/sdk@77.1.1

## 0.8.26

### Patch Changes

- Updated dependencies [d123dd0]
  - @namzu/sdk@77.1.0

## 0.8.25

### Patch Changes

- 5f76bfe: Browser-window approval now distinguishes a question Desktop could not show from a person's refusal. The assistant points to the browser-window approval card and can retry the request on a later turn.
- 5f76bfe: Browser actions return the type and message of a pending page dialog so the model can answer it directly. Action effects report input dispatch, navigation commits and whether the page is paused, quiet or still changing.
- 036a558: After you allow clicking and typing in an open browser window, Namzu now acts in that window by computer use when its browser tool is not attached to it, instead of refusing and sending you to Settings. Loading the browser tools no longer loses which window you meant. The grant is now per window (the approval card names it) rather than per browser. `createComputerUseTool` gains an optional `browserAttachedToWindow` check; when a host reports the browser tool is attached to that window, the tool points to the browser tool. No action is required to upgrade.
- 5f76bfe: Restore keyboard focus after a permission card closes so typing can resume in the message box.
- 5f76bfe: Fix Browser pane reads timing out after Hand back when you navigated to a new page during Take over. Popups opened while you have control stay yours. The driver can initialize new child frames as soon as they are announced.
- 5f76bfe: Restore the Browser tabs you opened in each conversation. Tab titles, addresses and the selected tab return on restart, and each page loads when you activate it.
- 5f76bfe: Fix page clicks and navigation stalling after Take over in the Browser pane. Empty tabs now prompt you to enter an address.
- 381864a: Open the engine’s command line in a new terminal tab from an existing conversation, even while a reply is running. The model picker explains when CLI is unavailable.
- 5f76bfe: Add named custom model endpoints to Desktop and the CLI settings. Save an endpoint and choose its models from the picker. Desktop can check the connection and stores the credential privately. The HTTP driver can disable redirects and omit remote error details for private endpoints.
- 5f76bfe: Show the running Namzu engine version in Settings > Updates so it matches About. If the running engine version is unknown, Updates still shows where the engine came from.
- 5f76bfe: Edit and save project text files in the Files pane. When a file changes on disk, choose whether to reload it, overwrite that revision, or keep the unsaved draft.
- 381864a: Keep failed replies readable in Desktop after reopening a conversation, reconnecting, or sending another message. Restore the saved error when available and show a plain fallback when the journal has no message.
- 5f76bfe: Bring the most recently focused available workspace window forward on another launch. Save sidebar and view state and window bounds when the system signals logoff or shutdown, so the next launch can restore interface choices.
- 5f76bfe: Improve Default light syntax contrast in diffs, file views, reply code blocks and the Settings sample. Give finished activity times the same size and readable muted colour as their sentence.
- 5f76bfe: Attach selected lines from Files or Changes to a message. Open the range from the chip or send it as a quoted excerpt.
- 5f76bfe: Show what Desktop is waiting on after a tool finishes. The activity line names model replies and computer helper startup, and calls out steps that are still running after one minute. Desktop explains when a model reply times out.
- 5f76bfe: Run Desktop end-to-end tests directly on macOS and report launcher errors. Show macOS shortcut names and use Command for the command palette, sidebar and dictation so Control-based text editing works in the message box. Installer staging rejects targets other than Windows x64 before writing files.
- 5f76bfe: Authorize HTTP tool servers from Desktop Settings. Failed rows offer a connection test and retry, and signed-in rows let you remove the saved authorization. Project and plugin servers still require approval before these actions are available.
- 5f76bfe: Pick a model in Desktop while a reply runs. The pick is saved for the next message and stays visible if the engine cannot apply it. The model settings response now advertises supported speed tiers and their cost, so Desktop can offer them before you send.
- 5f76bfe: Reopen recently closed conversation tabs after a restart. Rename conversations on external engines with a title saved in Desktop.
- 5f76bfe: Desktop can redo an undone reply while its saved file versions are available and the files have stayed as Undo left them. The Rewind menu on a prompt can restore covered files, fork the conversation from before that prompt, or do both. Update the Desktop app and its CLI together to see these controls.
- f9c3f5f: Scheduled tasks run while Namzu Desktop is open, including in the tray. The schedule service is optional and can run tasks while Desktop is closed. Task proposals in Desktop can open their confirmation card without waiting for provider discovery again.
- 5f76bfe: Find older and archived conversations by title or indexed content, open archived history in read-only mode, and page through the Archived view. Permanently delete an idle archived conversation and its saved session data from that view while keeping project files and worktrees intact.
- 5f76bfe: Open each Desktop Settings section at the top when switching sections. Search results still scroll to the matching setting.
- 5f76bfe: Filter Recents across projects and select multiple conversations to pin, archive, or restore. A batch archive reports skipped conversations and offers one Undo.
- e8bcc00: A reply that Namzu's engine ends as stopped while nobody pressed Stop no longer reads "Stopped." with no answer. Desktop shows "Namzu stopped this reply by itself; nothing you did caused it", keeps the conversation, and records an `unasked-stop` diagnostic; "Stopped." stays for a stop you, the working pill, your voice or Send now asked for. The SDK writes an error line to the log when an approval request fails and so stops a turn, so such a stop has a named cause. Nothing a caller does has to change.
- 5f76bfe: Expand completed searches to open a sample of matching files. Tool result images can be opened, copied and retried from their rows. SDK hosts can use the optional search sample and image descriptors on completed tool calls when they want to show these result views.
- 5f76bfe: Find scheduled tasks and marketplace plugins regardless of case, accents and Turkish I variants.
- 85d7ff4: After quitting and opening Namzu the chosen model stays usable: when the engine says a provider is not configured, Desktop asks it once to look for credentials again before showing the "not set up" banner, and a sign-in that could not be read is named as such.
- Updated dependencies [717f6bf]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [036a558]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [e8bcc00]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
- Updated dependencies [5f76bfe]
  - @namzu/sdk@77.0.0
  - @namzu/computer-use@4.9.0

## 0.8.24

### Patch Changes

- ef4d812: The Desktop Browser pane can recover from a failed open and supports additional agent tabs within the conversation's cap. When a pane open fails and the engine opens its own browser, the first result carries a typed reason and Desktop shows a notice.
- ef4d812: See which computer-use backend started, why it fell back and how long it spent on each stage. Set `computerUse.timings` to false to hide the timing summary in tool reports.
- ef4d812: Save a narrowly scoped allow rule from an eligible Desktop approval card. The editor shows the input pattern and where it will be saved before you confirm.
- ef4d812: Desktop restores unsent text, draft message settings and file attachments when a conversation comes back from the archive, including after a restart. The conversation list accepts optional `protect` IDs so the idle sweep can skip pinned, open and draft-bearing conversations, and optional `archivedDraftIds` to report journals removed from storage.
- ef4d812: Reuse open Browser tabs when following reply links. Ctrl/Cmd-click or middle-click reverses the link destination for one click. Open project HTML files as pages from the Files header or a reply file link's context menu.
- ef4d812: Change, clear or reset in-app command shortcuts from Settings → Keyboard. Shortcut hints update when a binding changes, and changes are kept across restarts.
- ef4d812: Choose Conversation edits in a Git project to review the changes captured for the current conversation. Reply change rows reopen their captured patches, commit comparisons name both sides, and the Changes pane restores its base, expanded files, and file position.
- ef4d812: Show delegated work in Desktop with live activity, a read-only child transcript, and a child-specific stop action. ACP hosts can use the optional child identity and status on delegation updates and the conversation-scoped `namzu/agents/*` methods.
- ef4d812: Fork a Desktop conversation from a prompt to copy the preceding history and open a new tab with the selected prompt saved as a draft.
- ef4d812: Refresh open file previews, file tree Git marks, and the Changes review when files change outside the app.
- ef4d812: Star favourite models, return to recent picks, and hide models from the picker. Choose a fixed model for new conversations or keep starting with the last model you picked.
- ef4d812: Move keyboard focus between visible panes and return to the conversation from a terminal or a focused Browser page.
- ef4d812: Desktop conversations in Plan only show the finished plan above the message box. Choose how to continue, or send feedback to keep planning. If the plan changes, review the updated version before approving. ACP clients can opt in to the plan card by advertising `namzu/plan-approval-card`.
- ef4d812: Sign in to supported providers in Desktop’s Models settings. Follow the browser instructions, then see the connection update in the same row. The CLI host offers sign-in methods and stores credentials in the existing private store.
- ef4d812: Desktop asks before quitting when known background tasks are still running, even after the reply has finished. Choose **Keep working** to leave the tasks running.
- ef4d812: Restart an unresponsive project engine from its project menu or timeout notice. Namzu asks before interrupting active replies or pending permission requests and keeps saved conversation history.
- ef4d812: If the Desktop window keeps failing, choose **Restart without extensions** on the recovery card. Namzu skips optional installed extensions for that launch and uses your saved choices again when you open it normally.
- ef4d812: Desktop can follow a running shell command, open saved output in pages, and copy the command, visible output or error. Hosts can read the optional ACP progress window and opt into the `namzu/tools/output` method when the CLI advertises it.
- ef4d812: The transcript and the approval cards now follow the engine: events are applied in the order the app numbered them, a missed event or a lost connection makes the window read the conversation again, an approval that was answered or withdrawn no longer stays on screen (stopping a reply closes its cards at once, and a closed tab no longer keeps or misses one), and usage and outcome notices no longer reappear stale or get lost. A window whose snapshot lags the events it holds reads again a bounded number of times with a growing wait, and an event it could not keep keeps the conversation marked as behind until a snapshot or an event reaches it. Nothing has to change.
- ef4d812: Keep Desktop turn state in one in-memory ledger per conversation and include its snapshot in the window's ordered event stream. Sending, stopping, and answering cards keep their current behavior.
- ef4d812: A message written while an approval, a question or a plan is waiting for the person now settles it, so the reply no longer runs beside a request nobody will answer. In the Desktop app and the terminal, the approval card comes down, the call is answered to the model as not run ("Nobody refused it, so this is not the user's decision") and the message follows it; a question is answered "talk it over" and a plan is kept open for approval again. New in `@namzu/sdk`: `ResumeContext.waitForOperator`, `ToolReviewRequest.signal` on every review request when a host supplies it (it was only set for per-call review), and `AcpPermissionRequest.signal`; the ACP server sends `$/cancel_request` when it takes a request back, which a client that does not know the notice ignores. Nothing a caller does has to change; a host that supplies `waitForOperator` gets the new behaviour. The "Turn on computer use?" question closed by a message is no longer remembered as a no, and no longer expires after five minutes. In Desktop, a message that cannot reach the running reply (an engine that takes no new message, a Pal, an attachment) is queued behind it, the request stays open, and the empty bar and the queued row say so; a request that cannot be shown is answered to the model as not shown instead of as a refusal.
- ef4d812: Undo can restore files changed by foreground commands and blocking child agents in a Git checkout. Desktop shows the reply result line and Undo for such replies, shows which changes came from commands or delegated work and lists files Undo could not save. Workspace capture is enabled by default. Set `NAMZU_CHECKPOINT_WORKSPACE=0` before starting Namzu to disable it.
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [ef4d812]
- Updated dependencies [e2d4a4b]
- Updated dependencies [ef4d812]
  - @namzu/sdk@76.0.0
  - @namzu/computer-use@4.8.0

## 0.8.23

### Patch Changes

- b27b7b5: Keep the reasoning-effort slider and its endpoint labels aligned with the rows in the model popup at wide and narrow window sizes.
- 2641c95: Keep the streamed portion of a stopped reply visible in Desktop, with the same text shown when the conversation is reopened.
- ba20d47: Clean up a failed local speech installation when the voice directory is reached through a symbolic link.
- c057cb5: Show a labeled **Try again** button when a reply stopped by a network failure can be retried. If retry is unavailable, explain why and what to do next.
- 3582f4e: Start a conversation from the collapsed sidebar with the New conversation icon. Desktop shows proposed content for new files in conversations without a project, names delegated tasks in work summaries, and identifies its host as Namzu Desktop in the assistant prompt.
- c655be1: Attach chat images up to 20 MB through the picker, drag and drop, or paste. Desktop automatically resizes images over 3 MB and shows image and text file limits before selection.
- ff92f23: Desktop offers **Try again** when a saved reply fails. The engine starts a new turn from the conversation’s saved message and attachments, so the message appears once in the transcript. The ACP server also exposes `runHostPrompt` for scoped host extensions that need the normal prompt admission, updates, and cancellation.
- 84116ec: Treat a model's usage-credit requirement as a non-retryable usage limit. Desktop explains that the model requires usage credits and opens model settings so you can choose another model.
- Updated dependencies [6de24f0]
- Updated dependencies [ff92f23]
- Updated dependencies [84116ec]
- Updated dependencies [6c8820c]
- Updated dependencies [df3df00]
- Updated dependencies [be84688]
- Updated dependencies [7abb30f]
- Updated dependencies [018cdf8]
- Updated dependencies [76833db]
- Updated dependencies [958c932]
- Updated dependencies [4bb1a0c]
- Updated dependencies [d9685d9]
- Updated dependencies [72d47cd]
- Updated dependencies [cf2aeba]
- Updated dependencies [d99996a]
- Updated dependencies [06f714e]
- Updated dependencies [3ed8cbc]
- Updated dependencies [1d7d382]
- Updated dependencies [fc8ce98]
- Updated dependencies [bb8a28b]
  - @namzu/sdk@75.0.0
  - @namzu/computer-use@4.7.1

## 0.8.22

### Patch Changes

- a9a9b37: A project tool server's approval card no longer sits in front of a running reply's own permission or question. The reply's request is shown first, and the approval card follows once it is answered.

## 0.8.21

### Patch Changes

- a8d0d37: Conversation cost includes delegated work in the terminal, spend report and Desktop. The terminal reads the active conversation’s saved log when displaying cost. Subscription requests display their tokens as included in your plan. The spend report adds `includedTokens` for recorded subscription usage.
- a8d0d37: Edit your own or project skills from Desktop Customize, or copy a skill and its supporting files under a new name and edit it independently. Desktop hosts advertise the optional `skillsChange` group for these actions.
- a8d0d37: Signing in to a site through an outside provider in the Browser pane (Continue with Google, a government sign-in portal) no longer stops on a blank tab. A popup the page opens is now the new tab itself, so the page can point it at the provider afterwards, receive the result, and close it; before, the popup's address was loaded into an unrelated tab and the opener was lost. Nothing needs to be done.
- a8d0d37: A notification for a finished reply now shows the reply's first 80 characters instead of "Finished" (a turn with no reply text keeps "Finished"), and the Windows app registers its identity so the toast is shown under Namzu.
- a8d0d37: Fix Windows installer builds that rejected optional WebAssembly fallbacks for the bundled native parser.
- a8d0d37: Keep View options reachable at minimum window width by moving pane toggles into the menu when the conversation header runs out of room.
- a8d0d37: Keep the Meet your Pal title clear of the window navigation buttons with the sidebar expanded or collapsed.
- 82bcb1b: Plugins can be turned on or off from Customize while a project's tool server approval card is open. The card no longer counts as active work.
- a8d0d37: Renaming a conversation from the sidebar while its reply is still running no longer fails with "busy"; the name is kept and saved when the reply ends. Closes #1334.
- a8d0d37: Reopen the last conversation when you click the tray icon, choose Open Namzu, or launch Namzu again while it is running in the tray.
- a8d0d37: Include Scheduled in the title-bar navigation history so Back returns to the previous screen and Forward reopens Scheduled.
- a8d0d37: Use `namzu schedule` from Desktop's terminal on Windows with the bundled runtime. The schedule service starts that runtime in Node mode after you sign in. The service list keeps its columns aligned for names with wide characters.
- a8d0d37: Use `namzu mcp add -s local` for a tool server you want to keep private to one project. The default scope remains `user`. New shared servers can be reviewed and started in an open terminal or Desktop conversation. `namzu mcp test` identifies servers waiting for approval, and the command gate accepts expanded arguments to a literal `namzu mcp add` command.
- a8d0d37: `/btw [question]` opens a temporary chat for follow-up questions. Closing it discards its messages. In Desktop, use **Fork** to keep a separate copy in the sidebar. In the terminal, press Esc to return to the main composer.
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
- Updated dependencies [a8d0d37]
  - @namzu/sdk@74.1.0

## 0.8.20

### Patch Changes

- 17daef3: A Desktop conversation that has no project now keeps its own empty working folder and its own stored memory, inside its session folder (`projects/<chats>/<session-id>/scratch-<date>-<hex>/` and `.../memory/`). Before, every such conversation shared one folder and one memory. A second no-project conversation, and every project conversation, no longer sees what the first one remembered. Conversations that began before this change keep the shared folder and memory they had. The composer's project picker lists "Don’t work in a project" at the top, and the sidebar row of such a conversation reads "No project". `SessionPaths.sessionMemoryDir(locator)` is new. Nothing a caller does has to change.
- 95df64a: The transcript and the approval cards now follow the engine: events are applied in the order the app numbered them, a missed event or a lost connection makes the window read the conversation again, an approval that was answered or withdrawn no longer stays on screen (stopping a reply closes its cards at once, and a closed tab no longer keeps or misses one), and usage and outcome notices no longer reappear stale or get lost. A window whose snapshot lags the events it holds reads again a bounded number of times with a growing wait, and an event it could not keep keeps the conversation marked as behind until a snapshot or an event reaches it. Nothing has to change.
- 4325f02: A message written while an approval, a question or a plan is waiting for the person now settles it, so the reply no longer runs beside a request nobody will answer. In the Desktop app and the terminal, the approval card comes down, the call is answered to the model as not run ("Nobody refused it, so this is not the user's decision") and the message follows it; a question is answered "talk it over" and a plan is kept open for approval again. New in `@namzu/sdk`: `ResumeContext.waitForOperator`, `ToolReviewRequest.signal` on every review request when a host supplies it (it was only set for per-call review), and `AcpPermissionRequest.signal`; the ACP server sends `$/cancel_request` when it takes a request back, which a client that does not know the notice ignores. Nothing a caller does has to change; a host that supplies `waitForOperator` gets the new behaviour. The "Turn on computer use?" question closed by a message is no longer remembered as a no, and no longer expires after five minutes. In Desktop, a message that cannot reach the running reply (an engine that takes no new message, a Pal, an attachment) is queued behind it, the request stays open, and the empty bar and the queued row say so; a request that cannot be shown is answered to the model as not shown instead of as a refusal.
- 8aa49fe: The repository now lives at github.com/bahadirarda/namzu, and every link, installer address, update message and attribution URL the packages carry names it. Nothing a caller does has to change. The Desktop app's update check accepts both the new address and the earlier one, so a build that still names the earlier one is not refused, and the engine feed and the installer's update feed point at the new address.
- Updated dependencies [17daef3]
- Updated dependencies [1d35f0b]
- Updated dependencies [10346f8]
- Updated dependencies [4325f02]
- Updated dependencies [848ca33]
- Updated dependencies [8aa49fe]
- Updated dependencies [1a2a066]
- Updated dependencies [6b5accf]
- Updated dependencies [fe84788]
- Updated dependencies [d4bee56]
- Updated dependencies [48dc873]
- Updated dependencies [f4e1f69]
- Updated dependencies [0fa01f7]
- Updated dependencies [0f99d06]
- Updated dependencies [7f79241]
- Updated dependencies [d2d9d50]
  - @namzu/sdk@74.0.0
  - @namzu/computer-use@4.7.1

## 0.8.19

### Patch Changes

- f7e2fa2: A scheduled job that one of its own runs paused reads "Paused by its own run" instead of "Paused by you".
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
- Updated dependencies [f7e2fa2]
  - @namzu/sdk@73.0.0
  - @namzu/computer-use@4.7.0

## 0.8.18

### Patch Changes

- bb10f4a: A reply stopped by closing Namzu always says "Stopped because Namzu was closed." when the conversation is opened again. Before, a close that left no recorded end for the reply showed "This reply could not finish." instead.
- bb10f4a: While Namzu is closing, the draft, message settings and files a window still asks for, for a project or conversation the app has already let go, are answered empty instead of being logged as a host error ("Unknown project.", "Open this conversation first."). Outside a close, those reads are refused as before.
- bb10f4a: The Pals page (and Customize, Scheduled and the other pages that replace the conversation) no longer closes by itself when the conversation list is read again while you are on it. The tab that was in front is opened again only once you are back on a conversation, so the model choice on "Meet your Pal" stays where you left it.
- bb10f4a: A Pal's Start no longer goes straight to starting its computer while Namzu is still checking what this PC needs; it appears once the check has answered, so setup is never skipped.

## 0.8.17

### Patch Changes

- 6d323c9: The app ships `ws` 8.23.1 (was 8.21.3), closing the `ws` advisory fixed in 8.23.0 (memory exhaustion from unbounded automatic pong replies).
- 3ba9d11: When Namzu browses in the app's Browser pane, a screenshot of one of its own background tabs now comes back promptly, also when it is asked for again. Before, the first one took about four seconds and the next ones got no answer until the call gave up after 30 seconds.
- 32fbc83: Nothing needs git or Node installed by hand. The installer now carries node, npm and npx (the app's own Node and a pinned npm) and, on Windows, a portable Git, and the engine uses them only when the computer has no usable one. A new setting, **Use Namzu's own Node**, runs tool servers, plugins and hooks on the app's Node even when the computer has one; it is off by default. Packaging fails, and the packed installer is started to check, when the toolchain is missing or its programs do not answer `--version`.
- 30c86ca: A reply cut off by closing Namzu says "Stopped because Namzu was closed." after the next start every time. When the engine had not yet written a stop before it went away, the conversation read "This reply could not finish." instead.
- b591618: The conversation no longer draws a few frames at its old width when the window is resized just as the panes beside it first appear.
- 3451a43: A read of the changes that runs past its ten-second bound (a large repository, a busy machine) is now answered by the host as a value instead of a rejected call, so it is no longer logged as a host error. The Changes pane still says "Reading the changes took too long." and asks again on the next refresh; a missing git, a bad request or an unreadable repository still fail as before.
- cf539d8: Opening or readying a conversation twice at nearly the same moment no longer loads it twice: the second request joins the first, and a conversation the engine already holds on the connection counts as open instead of showing an error.
- 3ba9d11: When the check of a newly downloaded engine could not finish, the log now says which signal ended it (for example "signal SIGSEGV") instead of "no code". On Linux the check also no longer decodes an image with the engine's image library, which crashed under Electron's own copy of glib and made the app refuse every new engine there; Windows is unchanged.
- 3383144: The log of the engine check (`updates.log` in the app's data folder) now says which step a check was in when it ended (fetching the description, its signature, the download, unpacking, the engine's own check), how long each step took and how late the app's event loop ran meanwhile. A check that is stopped or fails with a generic error such as "The operation was aborted" can now be placed, which a support log did not allow before. Nothing a person sees changes.
- 5847906: A newly downloaded engine is now proven to load its native image, parser and terminal parts on this computer before the app switches to it. An engine whose native part does not load is not used: the app keeps the engine it has and records why in its log.
- 2313a13: A refusal Desktop tells you in words (a conversation that moved to another window or changed while it was opening, a tab not open here, a folder not yet trusted, a window that is closing, a Pal that is busy with a change, a message that is too long or a full queue, a file that cannot be attached, something this computer lacks, a missing engine capability) no longer shows up as a failed host call in the app's log. The sentence on screen is the same; real faults still fail and are still logged. The same holds for a screen recording sent after it expired or was discarded, a second recording started while one runs, a voice reply replaced by a newer one, a skill file that cannot be added, a project name that does not pass its check and the trusted-folders list while another window holds it. A recording that cannot take its pictures, a window that cannot be hidden from them and a malformed request still fail and are still logged.
- 83a6713: Words typed right after a conversation takes the place of older tabs (a new conversation, a sidebar click, a project's draft, a chord that brings a draft forward) are no longer lost. The message box stays off until every tab being replaced has finished closing, even when two such moves overlap; Ctrl+N and the tab chords pressed in that moment are acted on once the pane settles; and a close that never finishes can no longer leave the box off for good.
- 440165b: A screenshot of one of Namzu's own background tabs in the Browser pane has one more way to be taken where the page was never on screen and gave no picture (seen on machines that draw with software only): the page is shown with one pixel inside the window for the capture. That pixel sits in the window's bottom-right corner for the moment of the capture. When a picture still fails, the message says how many tries were made and what the last refusal was.
- cd267d0: A message sent right after trusting a new project no longer ends up behind an empty conversation. The message box was usable while the project's first conversation was being made, so a message sent in that moment started its own conversation and the app then switched to the empty one, leaving a permission card the agent asked for in a tab nobody was looking at while the agent waited. The message box now stays disabled until the first conversation is in front.
- 454a883: A window opened or split right after the start no longer stops with a React error ("Maximum update depth exceeded"). The conversation listing kept answering with a new, identical catalogue while it waited for the first project's list, so the page rendered again without end.
- b89fc13: The pane buttons in the conversation bar no longer run past its right edge in a window of about 820 px with the sidebar open: the title gives up part of its minimum width in a bar that narrow. Nothing needs to be done.
- 5e02411: At a high zoom or in a narrow window, the permission menu in the message box could open partly off the right edge of the window and stay there, and in a narrow split pane the New tab button sat under the pane buttons so it could not be clicked. The menu now slides back inside the window, and a tab strip is never narrower than its buttons (New tab, More, New terminal and the list of hidden tabs). Nothing needs to be done to take the fix.
- 23aa335: In a window too narrow to show a pane beside the conversation, pressing the button of a pane that is open but behind the one in front now brings that pane forward instead of closing it, and opening a pane shows it at once. The conversation also keeps following the end of a reply after you press Accept on a card: before, the card closing under the click could be read as you scrolling up, and the view stopped following.
- b89fc13: Asking for the sizes of a conversation's output files while the conversation is not open in the host (a window closing, or a conversation not loaded yet) no longer logs `Open this conversation first.` as an error in the app's own log. It answers with no sizes, and the window asks again when the conversation's file list changes. A conversation that was removed still refuses.

  Clicking a project's row twice before its new conversation has been made no longer leaves a second empty conversation: the clicks share the one being made.

- 69f399a: The app no longer logs "Open this conversation first." when a Pal conversation asks for the messages you sent that Pal before the conversation has finished opening (or after it closed). That read now answers an empty list, and asks again when a turn starts or ends.
- 5cfa3bf: Clicking a project's name in the sidebar right after the app starts no longer leaves a second empty conversation behind. The row is drawn a moment before the project's conversations are listed, and a click in that moment did not see the empty conversation kept from before the restart and made a new one; the click now waits for the list and reuses it.
- b89fc13: The Scheduled row in the sidebar is drawn on the first frame when the previous start had it, so the Pals, projects and conversations under it no longer move down by one row when the schedule answers.
- b607fe2: The engine update check no longer leaves a `namzu-engine-check-*` folder in the temporary folder. The check used to stop the engine it was testing and delete that engine's scratch folder while the engine could still be writing into it, so the delete sometimes failed and the folder stayed. It now waits for the engine to exit first and retries the delete where Windows still holds the files. Nothing needs to be done; folders left by earlier versions can be deleted by hand.
- 516923d: A freshly installed Desktop with nobody signed in no longer shows "Couldn’t load your Pals. Retry" in the sidebar. The cause was the engine (fixed in `@namzu/cli`), and Desktop no longer files a storage or permission fault of the engine's own folders under `authentication-failed` (it is recorded as `storage-permission-denied`, and still shown). A real sign-in refusal of the Pal list or the scheduled job list reads as an empty list and is not logged as a failure; a network, engine or storage fault is shown.
- 3a89101: Switching conversations quickly with the conversation strip hidden no longer makes the app ask about the files and draft of a conversation whose tab has just been closed, which the app's host refused and logged as "This conversation moved to another window". Two quick moves that replace the same older tab now leave it to the first one, and a tab that is already gone is not read or closed again. A tab that holds an unsent draft or attachments still stays open.
- 8a8ab52: Opening the Terminal pane no longer flashes the shell over the conversation, and a second shell opened right after it (Ctrl+Shift+`) is no longer pushed behind the conversation by a late "put the conversation back". The pane's shell now joins the group behind the tab in front in one change, so Ctrl+Tab from the last shell returns to the conversation as expected. A size change that reaches a terminal that has already closed, ended or moved to another window is now ignored instead of logging a host error, and the model and engine lists are no longer requested for a conversation of a project other than the one on screen while you switch tabs (the host still refuses such a pair).
- b89fc13: A Markdown document the agent writes now opens by itself as a tab of the Files pane while the reply runs, as the setting "Auto-open files Namzu writes" says. Before, only a page or a picture opened (in the Browser pane) and a written document stayed closed.
- 5847906: `@namzu/sdk` now exports `temporaryPathFor(path)`, the scratch name a write-then-rename uses (pid, a counter and random bytes, in the same folder as `path`). Hook-module store writes, Desktop's model-list and engine-update caches, and the sandbox's restart marker and image record used the process id alone, so two writes in one process shared one scratch file and one rename could fail or publish half a write; they now use it, as do six more CLI stores that built their own name. Nothing to do on upgrade.
- 3077e5d: The Windows installer no longer carries the 323 MB Pal computer image: it carries the image's manifest, and the first time a Pal's computer is needed Namzu downloads the archive from the Desktop release, checks its size and SHA-256 against that manifest, loads it, checks the loaded image id and deletes the archive. The Pal row shows the download size before anything starts and the bytes done while it runs; an interrupted download continues where it stopped, and a file with the wrong digest is deleted and fetched once more before a plain "try again" sentence. A PC that already loaded the image downloads nothing, and an installer that still carries the archive beside its manifest loads that file as before.

  `@namzu/sandbox` (major, two breaking changes): a Windows setup plan for a PC without the image now has a `download-image` step before `load-image`, so a caller that switches over `WslcSetupStepKind` or `WslcSetupFailureCode` should handle `download-image`, `image-download-failed` and `image-download-corrupt` (a caller that only prints the step's label, as `namzu computer setup` does, needs nothing else); an exhaustive `Record<WslcSetupStepKind, ...>` stops compiling until it has them. `readiness.image.bundled` is now set whenever the manifest is readable, even when the archive is missing, and carries `archivePresent`; it used to be absent when the archive was missing. A caller that read `bundled` as 'the archive is here' must read `bundled?.archivePresent === true` instead. New exports: `downloadPalImage`, `palImageUrl`, `PAL_IMAGE_RELEASE_URL`, and an `imageSource` option on the setup entry points (`baseUrl`, `fetch`) to point the download elsewhere. `loadWslcImage` takes an optional `archivePath`.

- Updated dependencies [42cf601]
- Updated dependencies [6d323c9]
- Updated dependencies [5847906]
- Updated dependencies [f83d999]
- Updated dependencies [5847906]
- Updated dependencies [5847906]
- Updated dependencies [87ab8b6]
- Updated dependencies [36a697a]
- Updated dependencies [96d29cf]
- Updated dependencies [4832585]
- Updated dependencies [32fbc83]
- Updated dependencies [e9c5fca]
- Updated dependencies [5847906]
- Updated dependencies [e9c5fca]
  - @namzu/sdk@72.0.0
  - @namzu/computer-use@4.7.0

## 0.8.16

### Patch Changes

- 565bd14: The installed app starts: its archive now carries `zod` and `@opentelemetry/api`, the peer dependencies of `@namzu/sdk` that the packer used to leave out, so the main process no longer fails with a missing module. Packaging also fails, naming each missing package, when the packed app, its workers or its engine import something it does not carry.
- 400a942: Quitting Desktop no longer prints a handler error for each request that was still in flight, and a window that lets go of a terminal that has already ended no longer gets an error back. Nothing to change on your side.
- fa5c317: The app carries the engine library it was built with: the installer packs `@namzu/sdk` and `@namzu/computer-use` from the source tree instead of downloading their published versions, so an installer built before those versions are published no longer fails, and one built from an unreleased fix carries it.
- 91de568: A saved setting or project file that no longer fits what this version expects no longer stops Namzu: the config registry keeps the keys that are still valid, drops the one that is not and warns once with the file and key, and a project file the session store cannot read is skipped instead of failing the lookup. Desktop reads engine replies it does not fully know without failing the list: an unknown status or state shows as unknown, one unreadable row is dropped, and an engine validation error is shown as one plain sentence. Nothing to change on your side.
- Updated dependencies [9642d5d]
- Updated dependencies [9642d5d]
- Updated dependencies [9642d5d]
- Updated dependencies [1da3f30]
- Updated dependencies [9642d5d]
- Updated dependencies [1da3f30]
- Updated dependencies [9642d5d]
- Updated dependencies [1da3f30]
- Updated dependencies [1da3f30]
- Updated dependencies [91de568]
- Updated dependencies [9642d5d]
  - @namzu/sdk@71.1.0

## 0.8.15

### Patch Changes

- Updated dependencies [d358124]
  - @namzu/sdk@71.0.1

## 0.8.14

### Patch Changes

- 6cdede3: Conversations in the app can search the project's code and open a page in your browser when you ask.
- 49ea26b: The top of Namzu Desktop's sidebar is quieter. Its first row now shows the word Namzu in a plain serif (Geist Serif, in the text colour, on the same left edge as the rows below) with the search button at the right, instead of the green pixel lettering over a dotted band with a Beta pill, a chevron and a one-item workspace menu, which are gone (New conversation is the row right under it). The menu, sidebar toggle, back and forward stay at the left of the main header, where they were. Nothing you could do before is gone, and no setting moved; "Your device's" for the interface font draws the word in the machine's own serif. The same serif now sets the title of Customize and the headings of a document page, in place of whatever serif the machine had ("Your device's" keeps the machine's serif for all three). Geist Serif is under the SIL Open Font License; its notice is in the app's third-party notices.
- 91fff73: The app can now read the person's scheduled jobs, their recent runs and whether a schedule service is running, through four read-only reads in the main process. Nothing new is drawn yet, so there is nothing to change on your side.
- 49ea26b: Ask Namzu in a conversation to schedule something and it shows the whole task on a card above the message box: name, when, folder, what it will do (prompt or script), permissions, budget and expiry. Nothing is saved until you press Confirm, and after that the conversation shows a link to the task in Scheduled. A task's schedule line no longer has a gap when it has no time zone.
- 6fdd9ed: Desktop has a Scheduled page: a Scheduled row right under New conversation in the sidebar, and a clock button in the collapsed rail (each with a dot when a run waits for you or a task failed), a list of your scheduled tasks with search, filter and sort, a page for each task, and Run now, a switch to pause or resume, and delete. Making or editing a task from the page shows the terminal command for now. The entry appears only when the installed engine can answer, so nothing changes for an older engine.
- 6cdede3: Desktop's keep-awake, sound and Changes pane start on, and `@namzu/cli` reports the new defaults in the agent's list of Desktop settings. Old and new values: `keepAwakeWhileWorking` false -> true, `keepAwakeOnBattery` false -> true, `notificationSound` 'none' -> 'system', Changes pane Show files false -> true, Changes pane Side by side false -> true (side by side still needs 560 px of room). Only fresh profiles, and settings files that do not yet hold these keys, change; a choice already saved is kept. To keep the old behaviour, turn each off in Settings (Agent and Notifications) or in the Changes pane's "..." menu. A caller that reads these defaults from the agent's settings list and compares them to the old values must expect the new ones; the major on `@namzu/cli` is for that reported default change only, nothing else in the CLI changes.
- a6b9e66: A packaged Desktop would have failed to start with "Cannot find package '@namzu/computer-use'". The screen recorder loads that package when the app starts, and the installer did not carry it. The installer now ships it, and the build refuses to produce an app that lacks it. No installer with the fault was released, so there is nothing to change on your side. The app now also ships `@namzu/sdk`, which its main process imports for the safe git settings of its own git calls.
- 861c1f9: Command output no longer shows terminal escape codes in Desktop or to an AG-UI client. Since the kernel started passing a command's output on as it was printed, Desktop's live tool row and the adapter's `TOOL_CALL_RESULT` (and `fromNamzuMessages` for stored results) carried colour, cursor and link codes as text, and a progress bar as every one of its redraws. Both now show plain text with a bar at its last frame. `@namzu/sdk` adds the export `plainTerminalText(text)` they use; a host of your own that shows output can call it too. Only the results of `bash`, `job`, `wait_for_job` and `run_code` are read as terminal output; any other tool's result is sent as it is. `@namzu/ag-ui` now needs `@namzu/sdk` 70.1.0 or later (its peer range is `>=70.1.0`), because it imports this export: with an older SDK the adapter fails to load, so update both together. A bash progress line cut to its last 160 characters no longer starts inside an escape sequence.
- a6b9e66: A folder written to look like a bare git repository (`HEAD`, `objects/`, `refs/` and a `config`) can no longer make git run a program. Before, a model that was allowed to write files could write one, then run `cd` and `git status` as two read-only looking calls and git would run the program the folder's `config` names (`core.fsmonitor`); git that Namzu starts itself, such as the workspace change check, ran it with no model call at all.

  What changes for you: a `git` or `gh` line is no longer approved as read-only when the folder it starts in, or one above it, looks like a bare repository, so you are asked. Every command the model starts (`bash`, background jobs, `monitor`, and commands in the local sandbox) now carries `safe.bareRepository=explicit` and an empty `core.fsmonitor` through `GIT_CONFIG_COUNT`, appended after any entries you already set. Your own commit hooks still run for a commit the model makes. Git that Namzu starts itself also turns hooks off for that call. If you rely on running git from inside a real bare repository (`cd repo.git && git log`), name the repository now: `git --git-dir=. log`. A normal checkout, a subfolder, a linked worktree and a submodule are unchanged. git older than 2.38 ignores these settings.

  For hosts: new exports `withSafeGitConfig`, `withHostGitConfig`, `withGitConfig`, `hostGitEnv`, `hostGitConfig`, `SAFE_GIT_CONFIG` and `isGitProgram` for code that starts git itself, a third argument to `isReadOnlyCommandLine` (`{ directory }`), and a `directory` argument on `withShellSession`.

  Also: the remaining places Namzu starts git itself (the remember-this-rule ignore check, the project-state move, the Desktop commit and header reads, project compare, and a plugin hook's own git commands, and the history lookup behind the example text in an empty prompt, which ran at start-up with no model call) now carry the same settings; a `GIT_CONFIG_COUNT` such as `+1` no longer makes the helper overwrite your own `GIT_CONFIG_*` entries; and edits through the Windows spellings of `.git` (`.git.`, `GIT~1`, `.git::$INDEX_ALLOCATION`) now ask like `.git` does. A subfolder of a real checkout that itself looks like a bare repository also refuses git from inside it; use `git -C <checkout root>`.

- Updated dependencies [b4d9ffb]
- Updated dependencies [866823c]
- Updated dependencies [861c1f9]
- Updated dependencies [861c1f9]
- Updated dependencies [861c1f9]
- Updated dependencies [4356391]
- Updated dependencies [75883a2]
- Updated dependencies [a091417]
- Updated dependencies [861c1f9]
- Updated dependencies [9d3fe18]
- Updated dependencies [5fc3a4f]
- Updated dependencies [49ea26b]
- Updated dependencies [49ea26b]
- Updated dependencies [49ea26b]
- Updated dependencies [a6b9e66]
- Updated dependencies [866823c]
- Updated dependencies [9d85c30]
- Updated dependencies [a6b9e66]
- Updated dependencies [a650622]
- Updated dependencies [a6b9e66]
- Updated dependencies [262b865]
- Updated dependencies [2dc890e]
- Updated dependencies [2dc890e]
- Updated dependencies [864d2da]
- Updated dependencies [f6e125a]
- Updated dependencies [5fc3a4f]
- Updated dependencies [a3a2626]
- Updated dependencies [affe54e]
- Updated dependencies [a6b9e66]
- Updated dependencies [2dc890e]
- Updated dependencies [a6b9e66]
  - @namzu/sdk@71.0.0
  - @namzu/computer-use@4.7.0

## 0.8.13

### Patch Changes

- d3b240e: A plugin update now asks for a yes again when its manifest changes in a way that matters, where it used to apply silently. Before, an update that edited only `plugin.json` (for example adding `tools: ["lib/x.js"]`, a file that is then imported into your session when the plugin is turned on, or new `instructions`) went through with no question, and so did a changed `plugin.json` in any subfolder. Now only a change to version, description or author in the plugin's own manifest is silent; any other manifest change shows `the plugin manifest changed` and asks. A plugin installed before this release asks once on its next update, because the manifest digest was not recorded then. A manifest's `tools` files now appear in the install and update preview as modules that run inside the session, and the preview lists every script instead of stopping after twelve. The Customize plugin list now shows the skills of a plugin in the common layout. In Desktop, adding a marketplace first reads it and shows its owner, how many plugins it lists and the commit, and only then adds it at that commit (a repository that moved on in between is refused and shown again); a Namzu engine without this step leaves marketplace adding in the app unavailable until it is updated. The new host method is `namzu/marketplaces/review`. There is no switch to keep the old silent update for a manifest-only change: review it and answer yes.
- 7026889: Plugin hooks modules and `pre_tool_use` hooks now refuse where they used to let a call through. A hooks module that fails to load (its `register()` throws, or it does not finish loading) used to answer every event with "continue", so a guard that never loaded waved tool calls through; a `PreToolUse` call is now refused with the reason, a skill's shell command is skipped, and a permission request is left to the person. The same holds for a module the scan refuses (a name it does not allow, say): the scan may not have seen which events it hooks, so all three guarding events are answered as a failed guard, not passed, and every tool call of that plugin is refused until the module is fixed or the plugin turned off. A hooks module the CLI cannot start (two modules named, or a data folder overlapping the plugin) is now said as a warning. The host answers a module's `$` calls only for the calls its own scan declared. The trust screen, `namzu plugin validate` and the Desktop plugin view now say a module that hooks `PreToolUse`, `PermissionRequest` or `PreSkillShellCommand` "can approve, deny or change tool calls without asking you", and describe the worker as running "with your permissions" instead of "isolated". The exported `hookModuleConsentLines` and the saved `HookGrant.runs` text are reworded. A module with a top-level `let x;` no longer stops the plugin runtime from starting. Nothing to change on your side; a plugin that relied on a failed module letting calls through now sees the refusal. A hooks module's context now has no `Error.captureStackTrace`, a fixed `Error.prepareStackTrace` and `stackTraceLimit`, none of `WebAssembly`, `WeakRef`, `FinalizationRegistry`, `Atomics`, `SharedArrayBuffer` or `queueMicrotask`, frozen intrinsics, and a failed call on `$` now throws a frozen object with no prototype (`name`, `message`, `stack`, `toString`) instead of an `Error`, so a module that tests `error instanceof Error` on a `$` failure reads `error.message` instead. Every refusal message of a module says to update or fix the plugin, start a new session, or run `namzu plugin disable <name>`. A module can no longer extend built-in prototypes (`Array.prototype.last = ...` throws), and `new Error(...).stack` is an empty string; define helpers as plain functions instead. A failed hook now says "Fix the hook, or turn the plugin off with `namzu plugin disable <name>`" because the module stays loaded.

## 0.8.12

### Patch Changes

- 2132667: Desktop has one Customize page for skills, connectors and plugins, in place of the Plugins page: a Customize button beside Extensions and Settings, a skill's detail with a switch, Try in chat and its files, a plugin's detail, and a table of tool servers with their approval. `/plugins`, `/mcp` and the saved-skill card's link open it on the matching tab. Nothing needs doing; the switch writes the same `skills.disabled` setting Settings does.
- 96ac423: The app's main process learns the plugin and marketplace methods of the engine (a `pluginsManage` capability group), reads their answers through checked readers, and opens a plugin file dialog (`.zip` or `.plugin`, up to 200 MB, checked for the zip signature) and a folder dialog through the same path registry as skills.
- 96ac423: Customize, Plugins: **Add** offers Add marketplace, Upload plugin and Create with Namzu; once a marketplace is added, Yours and Discover show the installed plugins by marketplace or a card grid of what the marketplaces offer; adding a plugin shows what it adds and runs and asks for a yes to that digest; each plugin can be turned off or on, checked for updates, updated and removed. The desktop host's `namzu/plugins/list` now also lists the plugins installed for this folder or for the person that the plugin folders do not hold, so a plugin installed from a marketplace or an upload shows with no conversation open. Nothing changes for an app that does not call the new methods. Add marketplace now accepts `owner/repo`, a Git address or an https address, says what it will add (`Will add github.com/acme/tools (default branch)`), and Update now on such a marketplace says when it is already current or pinned.
- 96ac423: The plugin consent card shows what a plugin runs in full, with the same details as the command line (hook type, module isolation, script sizes, needs setup, what was left out), and keeps Install in view for a long plugin. Cancel now reaches a project's own host, a plugin read stops when its place changes or the page closes, a pending update has an Update button, and Create with Namzu reuses an empty conversation.
- da59f91: The Connectors table lists the remote servers of installed plugins with the source `Plugin <name>`, an Approve button while one waits and a Needs setup status (with the missing variable in its tooltip) when it names a variable that is not set. Approve starts the server in the conversations that are open.
- 68af504: Record your screen: on Windows, Customize, Skills, Add has a "Record your screen" item (only where the native helper is present and the computer is not a remote session). A chooser says what is recorded, then a small pill shows the time, with Pause, Done and Discard, while Namzu takes pictures of the display you chose, notes the controls you press, keeps text left in ordinary fields and, if you turn it on and listening is downloaded, your voice as text. Every Namzu window is hidden from the pictures, a password field pauses the recording, nothing is written to disk, and nothing goes anywhere until you read the recording on the review sheet and press Send. Namzu then asks the model to turn it into a skill through the usual save card. No key is ever recorded. Settings, Privacy has a switch to remove the menu item.
- c8e781b: Adding skills from the Customize page is steadier. Adding a second file, removing a card or retrying after a partly failed add no longer asks you to choose the files again. The skill and connector dialogs say why Create or Save is off, and Escape, the backdrop and the X wait while a request runs. The trust tick applies only to the file it was given to. An engine that cannot add skills no longer shows Upload skill, Create a skill or Remove.
- c8e781b: The app's main process can open a file or folder dialog for skills, take a dropped file, and ask the engine to stage, install, make or remove a skill. Only paths the person chose or dropped, and that passed a file check, are sent to the engine. Nothing visible changes yet.
- c8e781b: The Customize page can now add and remove things. On Skills, Add holds Upload skill (choose, drop or pick a folder, read what each skill would do and what it can run, then add them) and Create a skill; a skill of your own or the project's has Remove in its menu, which keeps a copy in the backups. On Connectors, Add custom connector opens a dialog for a name, an https address and an optional header written as an environment reference. A notice raised on the Customize page now shows over it instead of being hidden.

## 0.8.11

### Patch Changes

- cc45e90: The skill save card says "Save skill" and "Save to project" (it said "Save to my skills" and "Save to this project"), and Settings, Skills has a "Create skill" button and says "No skills yet" when empty.

## 0.8.10

### Patch Changes

- d8a7b95: Desktop draws the question "Let Namzu click and type in this browser in this conversation?" as an approval card with Allow for this conversation and Not now, and lists the new Browser windows setting under Computer use.

  Under Ask, a browser is asked about once: the first action in it shows the browser card (Allow for this conversation or Not now), whose yes also allows the app for the conversation, instead of that card after Desktop's own Allow Namzu to use card. Browsers are named Brave, Chrome, Edge, Firefox.

  A screenshot or list of windows aimed at a browser no longer raises the browser card, and taking a browser back in conversation details now also takes it back in Namzu's engine. Cards still open when a reply is stopped are cleared.

- 567db45: A conversation that generates an image shows an image card (with a picture icon) under the reply: the picture itself (up to 30rem wide), the prompt, and Open, Show in folder, Copy (as a picture) and Save a copy. The turn's activity line reads "Generated an image" rather than "ran a command".
- 9811dab: Settings, Skills has a New skill button, the message box offers `skills new`, and a skill Namzu drafts in a conversation shows a card with the whole file, the two places it can be saved and what it would replace, with Save to my skills, Save to this project and Cancel. A saved skill leaves a card that says it is usable from your next message and links to the Skills list, which shows it at once.
- f314853: The Storage view shows the scheduler services' homes (`services/` in the Namzu folder) as their own part, "Scheduler services", instead of counting them under conversations. It is never cleared from there.

## 0.8.9

### Patch Changes

- 2842ccd: The agent's tab in the Browser pane is no longer closed when the engine's browser is disposed: it lets go and the tab stays for you, so a page you signed in on survives a delegated run, a profile switch or a release. A delegated run under another profile, or a switched profile, uses the engine's own browser, so its cookies stay apart from the pane's. An empty site rule set is now sent when the open request is made, replacing stricter rules an earlier engine left. `signInNotice` takes an optional fifth argument, the place the person signs in (default "the browser window"), and the pane path passes "the Browser pane".
- cbcc424: `namzu "<prompt>"` starts the interactive session on that first message, and `namzu -p "<prompt>"` answers a prompt and exits, running exactly what `namzu exec "<prompt>"` runs. With `-p` the root takes exec's options with the same meaning (`--output-format text|json|stream-json`, `--input-format`, `--max-budget-usd`, `--mcp-config`, `-c`, `-r <id>`, `--model`, `--provider`, `--permission-mode`, `--allowed-tools`, `--disallowed-tools`, `--append-system-prompt`, `--no-session-persistence`, `--fallback-model`, `--max-output-tokens`, `--effort`) and reads piped input as exec does; `namzu exec -r <id>` now means `--resume <id>`. A prompt that begins with a dash or is a command name goes after `--`: `namzu -- "providers"`.

  Without `-p`, `--output-format`, `--input-format` and `--max-budget-usd` are refused with one line saying they need `-p` (exit 64); before this, `--max-budget-usd` was refused with a line pointing at exec. `--message` still works, hidden from `--help`, because builds already installed pass it; write `namzu "<text>"` in anything new. Nothing to change in scripts that call `namzu exec`. Desktop's terminal tab now starts Namzu with the composer's text after `--`.

- 2842ccd: The agent now browses in a tab of the Browser pane, where you can watch it and sign in yourself, instead of a separate browser window. A new setting, _Where Namzu browses_ (Settings, Tools, next to _Keep cookies_), chooses between _In the built-in browser_ (the default) and _In its own window_; it reaches a project the next time it opens. If the pane cannot be used, Namzu opens its own browser as before and says so. The agent's tab is dropped when its engine restarts and closed when the conversation is removed.
- 2842ccd: Desktop's Browser pane can now hold tabs for the agent, kept apart from yours: their own cookie partition, their own limit of four per conversation (your eight are untouched), and a take-over state. Nothing changes for you yet: the agent's browser still opens in its own window until a later release switches it to the pane.
- 2842ccd: When the agent works in a tab of the Browser pane, you can now see and steer it: the tab is marked "Namzu is using this tab" with a dot that shows when a call is on the page, the pane shows itself the first time (without taking the focus from the message box), and Take over and Hand back pause and resume the agent. A sign-in that Namzu needs from you in the pane says "Sign in to <site> in the Browser pane", with a quiet Show the tab action at the left, Stop and Continue together at the right on one row, and no terminal command. Nothing changes until the engine uses the pane.

  While you hold a tab Namzu was using (to sign in, say), Namzu is told only where the page is, never what you type or submit, and taking over stops what it had running there. Site rules a conversation's first open set can only get tighter while the same engine holds the tab. A narrow window no longer covers the conversation with the pane for a sign-in pause; Show the tab opens it. Keep cookies now says that pages Namzu opens share sign-ins across conversations unless it is set to per conversation.

- cbcc424: Desktop stops an idle Pal computer with `namzu computer stop idle`, the new two-word spelling, instead of `computer stop-idle`. Nothing changes for you: Desktop's engine understands both, and the hyphenated form stays accepted for Desktop builds already installed.
- dd59c26: Extensions in Settings: Unlock (administrator lock) now works, where it used to answer "That is not an extensions method". The unlock dialog also shows a readable failure instead of staying busy, and clears the typed passwords every time. The "What is collected" page shows one compact summary per kind of data (description, example, retention, records), and the recent-records table disappears when the extension is turned off.
- 096202b: A file the agent hands over shows as a card under its reply: the name, a "Shared" mark, the one line the agent gave, and buttons to show it in its folder, save a copy, copy the text or open it. A file in your project folder opens beside the conversation; one outside it (a file the agent made in a scratch folder) opens in its own program, or in its folder when Namzu does not open that kind of file itself.

  On the extension screen _What is collected_, each kind's retention and record count now sit at the right edge of the row, like the rows on the extension's other screens, and _Show recent records_ sits at the right.

- 096202b: A Desktop started with its own `--user-data-dir` (a test copy beside your own Namzu) now says so: the window title and the tray tooltip read `Namzu (test: <folder name>)` and the tray icon carries a small orange dot. Your normal profile looks as before, and opening it a second time still brings the open window forward.

## 0.8.8

### Patch Changes

- ce8b85d: The "Trust this folder?" dialog now reads every Namzu settings file in the folder, `.namzu/settings.json`, `.namzu/settings.local.json` and the earlier `namzu.config.local.json` as well as `namzu.config.json`, and names the file each finding comes from; when `.namzu/settings.local.json` and `namzu.config.local.json` hold the same settings, they are listed once. The trust-again check covers `.namzu/settings.json` too; a folder without that file keeps the fingerprint it had, and a remembered answer saved to the local file never makes Desktop ask about the folder again. Commit changes leaves Namzu's settings for this computer out and says so.
- 1e2106a: The `/release-notes` command in the message box is now `/release notes`; typing
  the old spelling shows one line naming the new one.
- ce8b85d: Removing a folder from Trusted folders now waits for the engine when it is saving the same list, and reads the list again first, so a folder the terminal trusted a moment earlier is no longer dropped. The list as it was is kept in `backups/trust.json.backup.<time>` in the Namzu home first, entries Desktop does not show are kept, and a list written by a newer version is shown as unreadable and left alone. When the list cannot be read, Trusted folders now offers **Start a new list**: it keeps the old file in `backups/trust.json.corrupted.<time>` first and says where, and trusting a folder in the meantime says to use it. A lock left by a process that has exited, or an empty one, no longer blocks the list. Nothing to change on your side.

## 0.8.7

### Patch Changes

- db1019a: When Namzu asks to change one of your settings, the approval card names the setting and shows what it is now and what it would become, in the words Settings uses, with no "allow for this conversation". Notification, sound and keep-awake changes you allow are saved by the app and show in Settings at once.
- db1019a: Settings gets switches the system applies, and nothing changes until you use them, except one: the system tray is on by default, so closing the last window now leaves Namzu running with an icon beside the clock (choose Quit from it, or turn _System tray_ off under Desktop app to quit on close as before). New: _Run on startup_ (Windows and macOS), _Keep computer awake_, _Keep computer awake while working_ with _Keep awake on battery power_ (under Agent), and _Pause downloads on low data_ (Windows; app and engine downloads that start by themselves wait while the connection is metered). A change the system refuses is said in one line under the row. Old settings files load with the defaults. New under Desktop app: _Quick Entry keyboard shortcut_ (Ctrl+Alt+N by default; press it anywhere, type a line, press Enter to start a conversation), _Dictation shortcut_ (Ctrl+D by default, in the message box) and _Voice shortcut_ (off until you set it). A shortcut another app already holds is not registered and the row says so. If Ctrl+D in the message box matters to you, set the Dictation shortcut to Off.

  Also under Desktop app: _Storage_ shows how much space Namzu uses by part and clears logs and caches after asking (conversations, settings and keys are never cleared there); _Trusted folders_ lists the folders Namzu trusts and removes one on request, so it asks again the next time; _Extensions_ opens the Plugins page. The notes under About, Data folders, now name the right trust files.

- db1019a: Settings > Appearance gets more choices, and nothing changes until you use them. The theme is a three-part control (System, Light, Dark). The interface font can be one installed on this computer (press Find installed fonts). New rows: a response font for replies only, the transcript's text size (small, medium, large) and width (narrow is the width you have now, medium, wide), Motion (System, Reduce, Full), whether notices close by themselves, and whether parts of a long conversation that are off screen are left undrawn. Old settings files load with today's values.
- c385adc: Background commands and monitors now have their own pane, Background tasks, opened from a button in the top bar (shown once the conversation has a task) or from the composer. It lists what runs and what finished, shows how long each took and how it ended (Failed, Stopped, Ran out of time), lets you open a task to read the end of its output live, stop it, and clear the finished ones. The Session panel keeps only a short list with a link to the pane, the composer's "shells" count now reads "running tasks" or "tasks finished", and a command that went to the background says in the conversation whether it is still running, finished, failed or was stopped. Nothing to change on your side.
- db1019a: The Browser pane is now a real browser page: tabs with the page title and a plus, Back, Forward and Reload, and an address bar you can type into that shows the whole local path of a file or the web address. A page a turn writes opens in it by itself with its own scripts and styles, and `http` and `https` addresses work. Each conversation's pages run in a separate, non-persistent browser session with no Node access, no preload and every permission (camera, microphone, notifications, downloads) denied, and a local file opens only from the conversation's work folder. The conversation menu gains "Keep computer awake" (this conversation only), the message box hint is one short line that no longer makes the box two lines high ("Ctrl+Enter to queue" while a reply runs), and the time and buttons under a reply, a command's output and the rows of an opened group line up.
- db1019a: Settings, Projects: _Allow bypass permissions mode_ is shown turned off and cannot be changed while the administrator, the project or your config file has forbidden bypass mode, with one line saying who. Settings, Tools, _Denied apps_: app names are drawn in the interface font.
- db1019a: A file Namzu could not write now shows a card that says so, and a file being written shows one while it runs; both were missing for real write calls. A card's buttons no longer take room from its text on a narrow screen, and the file-type label no longer covers the picture on the tile.
- db1019a: Conversation edits: a changed file's row no longer lets a long path run under its line counts and buttons. A Windows path is split at its backslashes too, so the file name stays readable and the head of the folder is cut with an ellipsis. A file outside the project is written with the home folder as `~`; the full path stays in the tooltip.
- db1019a: A conversation whose saved mode was Full access (or Auto) no longer keeps showing it, and having its next message refused, once Settings has turned that mode off. The composer shows Ask first instead, sends with it, saves it, and says once under the box that the mode is off in Settings.
- db1019a: Settings > Appearance gets choices for code, and nothing changes until you use them. Pick the colours of code in replies, diffs and file views for the light and the dark window (Default, Soft, Vivid, High contrast, Warm), with a sample under each row. Set a code font (any monospace font installed on this computer) and a code size from 11 to 18 px; the terminal uses them too, and open terminals take them at once. Terminal settings link to these rows. Old settings files load with today's values.
- 5fe9473: On an extension's What is collected page, a group whose heading already says the whole description no longer repeats it in a What it records row.
- db1019a: A reply no longer ends with a list of cards for every file it wrote. Only a document made by the document skill gets a card, now one compact row with its name and a state word; code, pages, pictures and plain files show in the activity line, in the reply's links and in the Outputs list. The activity line shows the lines added and keeps a short reply's time in its tooltip, and the line at the end of a reply is quieter.
- db1019a: The message box has three menus. Typing "/" lists the commands this window runs (model, plan, permissions, side chat, fork, the panes, Settings pages and more), each with a short note beside the highlighted row; choosing one never starts a reply, and a command that takes text leaves "/name " with a grey hint. The "+" button opens a menu with Add files or photos (Ctrl+U, Cmd+U on a Mac), Slash commands, Tool servers and Plugins, and Esc now closes it in one press per level. Typing "@" lists the project's files and writes `@path ` where you chose. The empty box reads "Type / for commands" in an open conversation. A message that starts with "/" and is not one of these commands is sent as before. A file picked from the "@" list stays coloured in the box. The model and mode popups number their rows 1 to 9 and a plain number key picks the row; a click on Plugins or Tool servers opens its side menu; a pointer resting on the "/" list no longer moves the highlight.

  Pressing the Terminal button after closing the pane shows the shell that is already running instead of starting another; only the pane's "+" starts a new one. The Changes "…" menu keeps clear of the window edge, and in a pane narrower than 400 px it says that the file list needs a wider pane.

- db1019a: The approval card for a computer action now reads "Allow Namzu to use your computer?" instead of "Allow Namzu to computer use?".
- b39dfb0: Computer use in Desktop asks once per application ("Allow Namzu to use Notepad in this conversation?": Allow, Allow once, Deny) instead of on every click, and actions that close, delete, send or submit still ask. A small always-on-top pill shows which application Namzu is using and the last step, has Stop, and answers the questions itself, so the application being driven no longer hides them; each computer call shows a small picture of what the model saw with the click point; a covered Namzu window is brought forward once for a question in a turn that used the computer. The conversation's details list the applications used and let you take one back.
- db1019a: Settings, Tools gains a _Computer use_ heading with _Enable computer use_ and _Denied apps_ (the list shows a note while the switch is off), and Settings, Projects gains _Allow bypass permissions mode_ next to _Disable bypass permissions mode_. Full access in the permission chip appears only after that switch is on, and turning it on asks first. Computer tools are off in a conversation until _Enable computer use_ is on.
- db1019a: The usage-limits popover beside the model also says where the conversation's context goes, and a document card opens its file in the Files pane.
- db1019a: Pressing the context ring opens a panel that shows where the conversation's memory goes: how much is used and what of, a thin bar in colours, one row each for messages, built-in tools, tool server tools, Namzu's instructions, skills and project notes, the tools that are only loaded when needed, the room kept free, and the tool servers folded with their tool counts. A line says whether the total is exact or Namzu's own estimate. It refreshes while it is open, in light and dark.
- db1019a: Desktop has a details column: a button in the title bar shows where the conversation runs, its context, tool servers, the files it wrote and its changes with a button that opens them, as a 320 px column on a wide window and as a tab of the side panel on a narrower one. Pressing a file opens it beside the conversation. A document opens as a page with one slim header (its menu holds Open in app, Show in folder, Save a copy and the path), a floating outline button, lighter headings and square tables, and the context panel is lighter: a thinner bar, no section labels or notes on screen, and the sentence about shortening only once the conversation is 80% full.
- db1019a: A Markdown document the conversation wrote now opens beside it as a page: headings in a serif, a comfortable line length, tables that scroll sideways, the pictures the document holds, and an Outline button that lists the headings and jumps to them. It has Copy, Open in app and Show in folder, follows the file when it is written again, and opens from a link in the reply. A run that uses a skill reads "Used the document skill, wrote 1 file" in the activity rows.
- 5fe9473: An extension that an administrator locks shows "Locked by your administrator" with the extension's reason and an Unlock row; turning it on asks for an administrator password (typed twice), and turning it off, removing it, stopping its start at sign-in, changing the licence or the key asks for it in a dialog.
- 5fe9473: An extension's screen in Settings no longer opens with Today's record and says nothing about collecting on the list: Data holds a Records row that opens the extension's own page full size and a What is collected row that opens a Settings-style page (what it records, an example, how long it is kept, how many records, never recorded, where it is kept). The Activity log is now the Event history, with one sentence saying what it is.
- 5fe9473: What is collected on an extension card shows today's counts as each kind's own description and a record count, not the extension's raw answer with field names and dates, and its recent rows use those descriptions as column headings.
- 5fe9473: Turning off or removing an extension with a wrong administrator password no longer closes the extension's open page, and an update that adds the administrator lock asks for the password on its notice screen.
- e98fdcd: An extension's page shows "Opening" in its slot until the page is drawn instead of a blank area, and Desktop no longer re-reads the extension list every 4 seconds while a page is open (state changes still refresh it, in one batch).
- 5fe9473: An extension's page, opened from its Settings screen while Settings was still closing, could stay blank under Namzu's strip. The page now takes the newest size of its place when it is made.
- 5fe9473: An extension's own pages, the Start when I sign in switch and the licence screens in the Extensions page. A page opens from the rail, from a button on the extension's card, or from its status chip, under a strip Namzu draws. The notice screen shows the sign-in switch with its words before you acknowledge, and the licence dialog for a publisher's service takes the key, shows when it was last checked, and offers Check now and Release this computer.
- 5fe9473: An extension's page can no longer paint over Namzu's own strip, title or buttons, and it closes with its window. The page is cut to the part of the dialog you can see and hidden while one of Namzu's own dialogs or notices lies over it. Closing a page while it is still opening, closing the window, or reloading the screen leaves nothing on top. Each page has its own network rules, and a page that declared no network can no longer reach one through video calling.
- 5fe9473: An extension page that declared no network can no longer make a WebRTC peer connection. The install dialog and the What is collected screen use plain words only, with no capitalised level tags or field ids.
- 5fe9473: Extensions moved into Settings. Settings has an Extensions section after Tools with one row for each extension and an Add from file button; a row opens the extension's own screen with its switch, its record for today, background start, what it collects, its settings, licence and notice, and Remove, in the same rows Settings uses everywhere. The rail's Extensions button now opens Settings there, and the full-window Extensions page is gone. An extension's own page opens as a page of the window, with a thin strip on top and Back or Escape to return where you were, instead of a dialog. The recording marks that sat in the title bar are gone: what an extension is doing is written in its row, and recording belongs to the extension's own tray icon, never Namzu's. Namzu's own tray icon has a new look in a light and a dark version that follows your system, and never carries anything from an extension. The Settings row that opened the Plugins page is now called Plugins.
- 5fe9473: Adds an Extensions page (Add from file, the install dialog, the notice screen, What is collected, My record, licence key, settings, activity log) and an always-visible mark in the window while an extension runs. The page appears only when the engine offers extensions; with a Namzu that does not, nothing changes.
- db1019a: Settings > Projects has a _Respect .gitignore_ switch (on by default). Turned off, the project file list, search and file reads include files that `.gitignore` names; `.git` and `node_modules` stay hidden, and the app asks before you turn it off.
- 4df64da: When a tool needs you to do something outside the chat, such as signing in to a site, finishing a second step or passing a check, Namzu now says so and lets you carry on. Before, the reply just read "Paused", the only text said it was "waiting for a decision", and sending a message was refused, so the conversation was stuck and you had to start another. Now a card above the message box says what to do in plain words ("Sign in to github.com in the browser window Namzu opened, then choose Continue."). Continue picks the reply up where it stopped without sending anything again, Stop (Esc) ends it and keeps the conversation, and typing a message instead moves on without it. If the browser Namzu drives has no window on this computer, the card says so and gives the one command that opens a window to sign in with.
- 123e225: The hooks view names the new hook events in plain words (before the model changes, when a tool server asks you a question, when a command you typed expands, and the rest), so a hook on one of them reads as what it does.
- db1019a: The message box's permission menu no longer offers Auto or Full access when your settings forbid them ("Forbid auto mode", "Forbid bypass mode"); before, the rows were there and the engine refused after you picked one. The limits and other engine settings you save also take effect in Desktop conversations now.
- db1019a: The effort panel has a _Hypermode_ switch under the slider, for this conversation and any level, and the model button names it after the effort. `/effort hypermode on` and `/effort high hypermode on` do the same from the message box. The switch says why it cannot be turned on while _Dynamic workflows_ is off in Settings. Settings no longer has a Hypermode row, and the workflow size rows are hidden while Dynamic workflows is off.
- db1019a: A conversation the engine archives for being idle now leaves the sidebar, and Settings, Appearance shows the Label conversations by status row, which was filed there but never drawn.
- db1019a: Settings, Agent, Memory gains Instructions (text Namzu follows in every conversation, shared with the terminal app, cleared by emptying the box) and Your memory, a Manage button that opens what Namzu has saved for the open project: search, open one, edit it, or delete it after a confirmation. Both rows appear only when the engine can serve them.
- 6ce60fc: Layout fixes found by looking at the running window: the conversation title is no longer cut to "New c…" in a narrow window (the project label gives way first), the Session panel uses one rhythm (24 px headings, 32 px rows, inset hairlines, a 28 px close button, a context legend whose names fit), composer menus are sized by their rows (permission rows are one line, the model menu is at most 340 px, the plus menu keeps a 6 px gap above the box), a Changes, Files or Browser pane opens at three fifths of the workspace (a terminal keeps a third), and the collapsed navigation rail keeps a Search button under Home.
- 6d860d2: Switching from Ask first to Full access while Namzu is working now takes effect at once: the next call in that reply no longer asks, a card already on screen that Full access would not have shown is approved, and messages waiting in the queue follow the new mode. Cards that no mode settles (your own ask rules, protected paths, removing a home folder, the first look at the screen) stay open. A mode Namzu refuses is no longer left showing in the menu: it goes back to the previous mode and says why.
- db1019a: Settings, Agent, Memory gains Generate memory from conversations and Search and reference conversations (both on). A choice row no longer draws a second line that only repeats the row's description.
- 5fe9473: The "Never collected" row on an extension's Settings screen separates the things it never collects with semicolons. They used to run together into one string with no break between them.
- 4c2b94f: The working line no longer shows the same seconds twice ("Reading your message 6s · 6s") while the first step is the whole turn so far; the step's own clock appears once a later step starts.
- db1019a: A reply that makes a page, a document, a picture, a sheet or slides now ends with a card for each: its name, what it is and how big, a line of its start, and a small picture of an image or page. Press a card to see the file beside the conversation; on hover or with the keyboard you can open it in the browser, open it with the app for that kind of file, copy its text, or save a copy where you choose. A file still being written says so, and one that could not be written says why. Files made by a command now show up as outputs too, in the cards and in the Outputs panel.
- 8b945d2: Desktop now shows what a turn made. A new Outputs tab in the side panel lists the files the conversation wrote and previews the one you pick: a web page in a locked frame (no scripts, no network, no way to leave the frame), a document as formatted text, code with line numbers and a copy button, an image as itself, with "Open in browser" and "Show in folder". It opens by itself when a turn writes or edits a page or a document. The host reads a file for the pane only if it is in the conversation's folder or one the conversation wrote. A turn that only ran a command, or was not checked, no longer ends with "A command ran that may have changed files · cannot tell" or "not checked"; a failing check and the "2 files +30 −4" line still show. The line at the end of a turn that changed files names "View changes" and, while the turn can be undone, "Undo", which opens the same confirmation as before. The preview shows the file's path in a read-only address line. While a turn runs, the status line names the step with its own seconds ("Running command 12s · 1m 4s"), says "Waiting for you" during an approval without counting that wait in the time, and keeps the last two steps in view. The model's name for a conversation (a short title in the conversation's language) now replaces the first words of the message in the sidebar and the header.
- db1019a: The panel beside a conversation is now a grid of panes: Terminal, Changes, Browser and Files, plus the session panel. Each button in the top bar opens its pane and closes it again; panes stack in at most two columns, the conversation keeps at least 360 px and is no longer covered by a pane in a window of ordinary width, and the layout is remembered for each conversation group. The Outputs and Activity tabs are gone: a page a turn writes opens in Browser and other files in Files, whose tree marks new and modified files. Terminal opens on Ctrl+' (Cmd on a Mac), Browser on Ctrl+Shift+B and Files on Ctrl+Shift+F; Ctrl+B still folds the sidebar. The sidebar no longer folds when a pane opens.

  The top bar now reads Session, a divider, Terminal, Changes, Browser, Files and "…" (Side chat on Ctrl+; and Keep computer awake). The conversation's actions moved to a "∨" after the title, and a click on the title renames it in place. The conversation-details popover is gone: its folder menu, last commit, Applications and Sources are in the Session pane. A terminal opens in the project's folder (the home folder when there is no project). Long lines in the Changes diff and the Files preview wrap by default. The Browser page stays visible, as a picture, while a menu lies over it.

  The Changes pane stacks every changed file in one scroll, with the base chip "main → working tree" in its header instead of a "This reply | All changes" switch. Pick All changes, Uncommitted changes, another branch or a commit from the chip; Go to file (Ctrl+P) jumps to a file; the "…" menu holds the file list (Ctrl+Shift+Y, from 400 px wide), grouping, separating test, build and generated files, collapse and expand, side by side, word wrap (on), changed-word marks and hide whitespace. A file can be marked as viewed, and a click on a reply's change row opens the pane on that file.

- db1019a: Errors, tool rows, approvals and update messages in Desktop use plain words. A failed start or stop shows "Namzu couldn’t start" or "Namzu couldn’t close cleanly" with a sentence and the original under Details; a tool row says "Didn’t finish (code 2)" or "Namzu couldn’t use that tool"; an approval says "Waiting to read a web page" instead of "Waiting to web fetch"; the end of a turn says "Tests passed" or "Tests failed" (the command is in the tooltip); the context ring says "6% of this conversation’s memory used" and "Shortening the conversation…". Nothing to do on upgrade.
- db1019a: Output style and Commit and pull request text in Settings are boxes that wrap and keep line breaks, so a longer text stays in view while you write it.
- 4df64da: When Namzu needs an answer from you, it now asks in a card above the message box. Before, a question from the agent had nowhere to appear: it could only guess, or run a command that waits for a keyboard nobody has. The card shows one question at a time, each choice with a number you can press and a line saying what it means, a "Recommended" mark on the choice Namzu suggests, an "Other" row to answer in your own words, and boxes you can tick when you may pick several. Skip (Esc) carries on without an answer; Send (Ctrl+Enter) hands your answers over. Enter on the main keys and on the number pad both work. The conversation shows "Question waiting" while it asks, stopping the reply closes the card, and the Questions row in Settings > Notifications now does something.
- 4df64da: A question from the agent that Desktop cannot show (a very long question, or a choice with too many options) is now skipped instead of leaving the reply waiting for a card that never appears, and Esc in the box for your own words leaves the box without discarding what you typed.
- db1019a: Cards under a reply are steadier. Files made by a command are found by the time they were written, and a turn in a very large folder shows none rather than a partial or wrong list. Older Word, Excel, PowerPoint and rich-text files stay cards you can save a copy of, but no longer open with the system's program. A stop that fails and a voice download that fails say what happened in plain words. A card no longer shows the file path on hover, and its picture carries the file type.
- a3eda0e: Send now on a waiting message no longer stops the reply that is running: the message, and any held ahead of it, goes into the reply at its next step. Send now on a message already in the reply does nothing. Where a reply cannot take a message in (a Pal, or a message with files) it still stops the reply and runs the message. Nothing to change on your side.
- a3eda0e: Send now no longer shuffles waiting messages when the reply ends or live input closes while it works: a message stays queued, in order and once, until the reply has it. Nothing to change on your side.
- db1019a: The session panel lists the files a conversation made under Outputs (a page or picture opens in the browser pane, a document or code in the files pane) and shows the whole context breakdown instead of only a bar. In the files pane a Markdown file is drawn as a document page with an outline button, and its header has a Rendered / Source switch.
- db1019a: A session panel beside the conversation (Environment, Context, Tool servers, Changes, Background tasks with running time and a finished count), off until you turn it on; the plan card now lists every step in ordinary project conversations and stays in view until all are done; the indicator beside the model opens a usage limits popover; and Changes has a Commit changes button that commits only the files the conversation changed, through a dialog with an editable message. Nothing changes if you do not open them.
- 003496c: The Session panel keeps its numbers across a restart. A reopened conversation shows the context figure its log last recorded (marked as from the last reply), or an estimate from its stored messages where the model's window is known, and the context ring fills at once. The Environment section now always leads the panel: This computer, the folder with a shortened path, and the branch when there is one. A chat shows its own folder as "Chat folder" with no branch.

  Window and interface state (layout, panes, collapsed sections, panel tabs, whether a window was maximized or full screen) now lives in one file in the app's data folder instead of the page's local storage, so it survives anything that clears the page's storage and is restored before the first paint. Your existing saved layout is copied in on the first start after the update. After a crash the last checkpoint is restored and a conversation's open panel tab starts over.

- db1019a: Settings: a row now says when something other than your own file decides its value. When an environment variable, the project's config or your administrator's file sets a setting, the row shows that value, turned off, with "Set by an environment variable (NAMZU_X)", "Set by this project" or "Set by your administrator". In Models, a provider with a key in the environment and a key saved in Settings says the environment key is used.
- db1019a: Settings rows now show their real default and a line saying when a change applies (at once, to new conversations, the next time Namzu starts, or the next time the app opens). Switches that are on by default show On while unset, choice lists use plain words with one line of help for the chosen option, and Locate on a project says it asks you to trust the new folder. Search also finds rows by other apps' words: "chat font", "ui font", "text size", "startup", "tray". The graphics card, engine and engine-update rows are now found by search too.
- db1019a: Settings no longer pretend. Number boxes show their range, take minutes and seconds for times (5m, 90s) and 786k or 1m for sizes, and their hints fit the box. Rows that warn about a risky choice ask only for that choice (default permission mode, web search, memory with a model, refusal handling), and saving what a setting already holds never asks. Rows that live in the config file name the file. Updates says "Not checked yet" before the first check and "Last checked" keeps counting while the page is open. Removing a project now also clears this app's own record of the folder, and the dialog says so. The wait-for-a-busy-provider row sits with the agent rows, the update channel row says it is the command line's channel, and the plugin-folders row that could never be saved is gone.
- db1019a: Clearing the default permission mode in Settings no longer shows the risky-mode warning, since clearing puts it back to the safe default. Settings whose default is itself the risky choice (web search live, for example) still ask before a clear.
- 6ce60fc: In a narrow window, the light and dark code theme menus in Settings > Appearance keep their full width instead of shrinking to just the arrow. The default code colours read "Default" instead of "Default · Default".
- db1019a: Settings now opens as a dialog over the app instead of replacing it: the conversation, your draft and the panes stay where they were, and closing (the X, Esc or a click outside) returns you to the control you came from. The sections sit in four groups with the search at the top, and Settings reopens on the section you last visited, also after a restart. Nothing about the settings themselves changes. Asking for a section while Settings is already open clears what you had typed in its search.
- db1019a: When your config file is broken, every Settings page now says so once, with the file, the line and the column, and "Fix it and choose Try again." Tool servers and Hooks wait with "Shown once your settings can be read." instead of repeating the error, and the hooks list no longer adds a "Not loaded" row for the same read failure. Two row descriptions that started in lower case now start with a capital.
- db1019a: Three more Settings rows are plain controls. Extra folders (Projects) lists each folder with Remove, adds one through the system folder picker, marks a folder that does not exist, and asks only when a folder is added. Turned-off skills (Agent) lists every installed skill with a switch, and keeps a name in your file that no skill has, with a note and Remove. Tool servers (Tools) can now add, change and remove the servers in your own settings: a name, then a program with arguments or a web address; adding or changing a program asks first, and variables and headers stay in the file, untouched and never shown.
- db1019a: Six Settings rows that were raw JSON boxes are now plain controls. Notifications (Terminal) is three event checks, off when none is ticked, and says what "Waiting for you" is. The workspaces key is a pick that offers only keys that work. Each composer trigger has its own Arm, Suggest or Off choice with its default marked. Tool-result screens are checks with a list of tools the repeat-the-request screen lets through, and ask before one is dropped. What to save from a conversation file is a check per event type (all by default, with a note when none is ticked), and hiding secrets is one switch that asks before it goes off. Saved values are unchanged.
- db1019a: Settings, Models: the small model is a box that offers the models Desktop knows, Automatic routing is a form (default, fast and large model, how a task is sized, time to decide), and the auto mode reviewer is a model box and four lists, instead of JSON boxes. Changing the reviewer's model, or letting one of its lists allow or trust more or block less, asks first and names the change. The small model row says when `NAMZU_SMALL_MODEL` is set and used instead.
- db1019a: Settings, Projects and Tools: the permission rules, the permission self-checks and the browser sites are lists you add to and remove from, instead of JSON boxes. The rules list changes only the rules, so the permission mode, the two switches that close bypass and auto mode, the outside-folder choice and the auto mode reviewer are never touched, and Use default now clears only the rules (it used to clear those too). Each asks first only when a change lets more run without asking you, and says which: an allow rule added or loosened, a deny or ask rule removed, a check removed, a site that becomes Act or stops being denied. The self-check and site examples are valid ones now.
- db1019a: Settings: a refused save shows the engine's own sentence under the row (for example a browser site that is not `scheme://host`, or a routing default with no provider) instead of "Couldn't save the setting". A permission self-check whose tool is spelled `Bash` is refused on the spot with "write bash, in lower case".
- db1019a: Settings rows now sit where their effect is. A new Desktop app section holds Use hardware acceleration (it was under General). Terminal now has three headings: Terminal tabs (Default terminal shell, which says it is Windows only, and Restore terminal tabs, both moved out of General), Terminal app, and Command line (output format and quiet output, now worded as settings for one-shot commands). Updates ends with a Command line group for the update channel and the two update checks, Tools holds the browser switch and code analysis, and Hypermode moved to Agent. Nothing saved changes: every key and value is the same, and an old remembered section still opens.

  Engine rows read in plain words and sit under sub-headings (Choosing models, Limits, Memory, Terminal app: look, and so on). Under a row there is no "Default: X." line and no apply line: a choice marks its default (_Default · X_), a number or text box shows it as the placeholder, and a row that waits for a restart carries an _After restart_ badge that spells the sentence out on hover and to a screen reader. Models, Agent, Tools and Projects say once, under the title, that most changes apply to new conversations.

  The app's own rows read the same way: Permission requests and questions, Response errors, Finished long responses, Notification sound, Restore terminal tabs, Auto-dismiss popups, Virtualize conversations, Light and Dark code theme, Quick Entry keyboard shortcut, Providers and API keys, Read replies aloud and Microphone access. Each old name still finds its row in search. Sub-headings (Notifications, Providers, Code, Accessibility, Namzu Desktop, Tool servers and hooks, Your projects) and default marks inside choices were added, and the Quick Entry box now follows the app's light or dark look and font. Nothing saved changes.

  Notifications has its own section after Appearance, under one heading, On this computer. Permission requests and Questions are each Off, Badge only (the count on the icon) or Banner (a system notification), Task complete is Off or Banner with a Long response time in seconds (30 unless you change it; a shorter response never notifies), Response errors is Off or Banner, and Notification sound is System sound or None. Your old notification switches carry over: on becomes Banner and off becomes Off, except that a permission or question banner you had switched off keeps its icon count as Badge only. Nothing changes for a file saved before these rows.

  Tools has a Built-in browser group after the engine's Browser rows. Auto-open files Namzu writes (on) decides whether a page or picture Namzu writes opens in the Browser pane by itself; pictures now open there too. Keep cookies (Until you quit, Across restarts, Per conversation) sets how long a sign-in in the Browser pane lasts, and a change reaches new tabs only. Open links in built-in browser (on) opens a link in a reply in the pane instead of your default browser; turn it off to keep links going to the system browser. Connected browsers shows the Browser pane and the Browser Namzu uses, with Recheck. The pane's sign-ins were already forgotten when the app closed and are still, unless you choose Across restarts, and Per conversation, one set for each conversation, stays the default; Until you quit is one set shared by every conversation.

- db1019a: A setting you save in Settings now reaches new conversations without restarting Namzu; open conversations keep what they started with. Settings shows a plain message and a Try again button on every page when your settings cannot be read, refreshes when the config file changes or the window regains focus, puts a typed value back when you cancel a confirmation or press Use default, finds every row it lists (and none it does not draw), keeps the Tool servers row with a message when no project is open, and shows one Hooks row. When the settings files cannot be read again, a new conversation keeps the last good settings and the reason is written to the log.
- e1f4678: Settings pages use the whole width of the column. Each Usage limit is one full-width line with its name and reset time, a long bar and the percent at the right edge; stacked choices, number fields, the Extensions list and Telemetry's event list also reach the column's edges, and a narrow window gives a row's text the wider share.
- db1019a: Settings, Speech: Speech language now reads as plain text (Turkish), because it could only ever save Turkish. Free memory when idle is a choice of 1, 5 (the default), 15 minutes or Never instead of a switch; a saved 5 minutes or Never keeps its meaning. Voice style and speed are not offered, since the voice engine has one voice and no speed setting.
- 003496c: A window that writes just after a clean quit no longer makes the next start look like a crash, so a quit with a late resize or panel change still restores everything. The context panel and ring now say a reopened conversation's size is out of date when Namzu shortened it after the last count, instead of calling it "From the last reply".
- db1019a: The sidebar follows the new Label conversations by status setting: with it off, conversation rows show no status mark and no status words.
- 003496c: In a reopened conversation the Session panel's one stored context row is called "Used so far" instead of "Messages", since the count includes Namzu's instructions and tools, not only messages.
- db1019a: Settings: a text row the engine marks as a folder (Worktree location) gets a Choose folder button that opens the system folder picker. The engine also adds Branch prefix, Worktree folders and Archive inactive conversations rows under Projects; they appear without a Desktop change.
- db1019a: A text setting no longer keeps showing a refusal after you type the saved text back into the box.
- 3774a59: On Windows the menu button, the sidebar toggle and the Back button at the top of the window now respond to a click. Before, pressing them did nothing and Windows started dragging the window instead. Empty space in the title bar still drags the window, and a double click on it still maximises it.
- 5fe9473: Today's record on an extension's Settings screen now shows the whole of today. It used to read only the first hundred rows an extension kept, which from the second day on were earlier days, so the totals and the day strip came out empty or short.
- f2e5fa8: After a conversation turn that ran a tool, the first message you send is now followed to the end like any other: before, the view stopped about 100 px short, "Jump to latest" appeared and the reply was not followed. A view you scrolled up yourself still stays where it is. A running step is also shown once in the live header instead of again as a row under it.
- 70839f6: Text and icons that were too big now sit on the size scale. Text with no size of its own reads at 14 px instead of 16 px, the error banner is body size and normal weight, the waiting-update button is a plain 28 px rail button with a small accent dot instead of a filled green circle, button and add icons are 16 px, the effort thumb is 24 px, and conversation, panel and tab titles are weight 500.
- d03b0ac: The usage limits popover is clean: one panel with the plan in its title, a row per limit that says when it resets (or "Starts with your first message"), and one Context row with Details instead of two Context blocks. A provider that reports nothing no longer shows a "not reported" line. The last numbers are kept across a restart and shown with their age, and reset times now show (they were dropped before).
- e1f4678: The usage popover has a "See all" link that opens Settings at a new Usage section, which lists every provider's limit windows with the popover's rows and the plan when known. The optional spending budget field moved from the popover to that section; a budget you already set is kept.
- 4c2b94f: A message you send while Namzu is replying now shows as a normal message at the end of the conversation, above the working line, with Send now, Edit and Remove under it, instead of in a strip above the message box. Several waiting messages stack in the order they will be used, and each becomes a normal message in place when Namzu takes it in. Nothing to change on your side.
- 4c2b94f: A message you send to a Pal while it is replying now shows at the end of the conversation with Send now, Edit and Remove, like in any other conversation. Before, it was not drawn at all and ran silently when the reply ended. Nothing to change on your side.
- 5fe9473: After a wrong administrator password, the wait is said as "1 second" or "2 seconds" instead of "1 seconds".
- 5f0611a: A long paste into the message box is kept apart from what you typed when it reaches the model. The box looks and behaves as before; the stretch you pasted (more than 800 characters or more than two line breaks) is followed as you edit around it and sent with the message to an engine that supports it.

## 0.8.6

### Patch Changes

- 45f5535: On a screen scaled to 125 or 150 percent, the main screen no longer jumps up and down several times a second: the heading, the suggestions and the message box stay where they are, and no scrollbar flashes in and out beside the conversation.
- 0c3f02f: Clicking a project's name in the sidebar after starting a new conversation in that project now opens its conversation with a message box you can type in. Before, the box stayed greyed out and nothing you typed went anywhere until you opened another conversation.
- 19d3fcc: The sidebar no longer jumps by 4 px a moment after it first paints: a conversation row that had not been laid out yet was held at its old 32 px placeholder height, not the 28 px a row now has, so everything under it (the Recents heading and its list) slid up when the row was measured. The placeholder now follows the row height token.
- 97f44f9: In the sidebar, a project's conversations now sit inside a thin line that runs down from the project's folder, and their titles start a step to the right of the project's name. Before, they lined up with the name and looked like separate projects. Recents is unchanged.

## 0.8.5

### Patch Changes

- 833a4e7: In a narrow window the sidebar now opens right beside the icon rail instead of a rail's width further in, so it no longer covers part of the conversation and its top-left no longer looks cut off.
- 89707b2: The sidebar's Recents list is tighter. A day heading is smaller and sits close to its conversations, with less room between one day's group and the next, and the conversation rows in Recents and under a project are a little shorter and closer together, so more of the list fits without scrolling. The project name beside a Recents title is kept.

## 0.8.4

### Patch Changes

- 0adefe4: The message box is one line when it is empty, with slightly tighter corners, and the control at its right is Send only once you have typed something or attached a file (the voice control while the box is empty, Stop while a reply runs). The box now sits at the bottom of the window on the home screen as well, exactly where it is in an open conversation, so it no longer jumps down when you send your first message; the heading and the three starters are centred in the space above it, and the heading stays put when the box grows with an attachment or a longer draft until the box would reach it, when the starters go first. The row of settings under the box is a little shorter, sits closer to the window's bottom edge and no longer keeps a gap at its right end for an arrow that only showed under the pointer. The box, that row and the conversation's text are all one column that keeps at least 32 px free on each side of the pane (16 px in a narrow pane).
- 0adefe4: The window frame and the sidebar line up on one set of sizes. The bar above a conversation and the sidebar's header are both 36 px high, with the strip of tabs or without it, in Settings and above the collapsed rail, so switching between a conversation and Settings moves nothing. Only the main side draws the line under its header: the sidebar's header has none, the home screen has none, and Settings, Plugins and Pals now get the same line across the pane that a conversation has. Rows in the sidebar are 32 px high with 2 px between them and rounder corners, and every label starts at the same place whether it is New conversation, a Pal, a project, a conversation or a Settings section; a conversation's state mark (running, unread, error, waiting for you) sits at the left of its row instead of the right, and conversations are no longer pushed in under their project. Section titles sit a little further from the rows above them, are a touch firmer, and start in line with the icons; the buttons at the end of a row are smaller. The foot of the sidebar is a 45 px strip with a line above it and smaller buttons, and the selected row is a little brighter in both themes.
- 0e53ca8: Menus and dialogs look the same everywhere. Every menu, popover and picker (the permission menu, the model picker, the plus menu, a conversation's and a project's actions, the engine panel and the effort panel) has rounder corners and less padding, rows that are 28 high (46 when a row has a description), one soft highlight for the pointer and the keyboard, a check at the right edge of the chosen row, and opens the same short distance from the control that opened it, which stays shaded while the menu is open. Dialogs are tighter: a confirmation is 400 wide with a smaller title, text and buttons, and the dimmed window behind it covers the sidebar and the header in both themes. The permission menu keeps its full descriptions; a row grows by one line of text for each extra line a description needs. Nothing you could do before is gone.

  Settings is a calmer page. Its content is one column of at most 768 pixels in the middle of the window, with larger spaces between groups of settings and a smaller search field. Switches, chosen radio buttons and ticked boxes are now drawn in the text colour instead of green, so green stays for the one main action on a screen; an off switch is an outline with its knob on the left. The search overlay (Ctrl+K) is wider and roomier, sits a little below the middle of the window, shows a close mark at the right and a line of key hints at the bottom, and shows a row's shortcut or project only on the highlighted row. Models, Speech and Updates follow the same rows, and the buttons in the Models list are no longer green. Nothing you could do before is gone.

- d92754b: The window now starts with its header: on Windows and Linux the strip of File, Edit, View and Window above it is gone, so your own content begins 32 px higher. The sidebar's header and the main header are one 36 px band at the top, with the window's own buttons at its right end. At the main header's left there is a menu button (not on macOS, which keeps the system menu bar), the sidebar toggle, back and forward. The menu button opens one menu with File, Edit, View and Window; each opens its commands to the side with its shortcut shown, Alt opens the menu, and the arrow keys, Enter and Escape work. Every shortcut still works with the menu closed. The window's title is no longer written in the band.

  The side panels have more room and one set of sizes. A diff, a file or a preview now takes 60 percent of the window beside the sidebar (the diff opened 520 px wide before, and a file 600), and the Activity panel takes 40 percent; the conversation keeps the rest, and when it would keep under 360 px the panel covers it as before. The edge between them can be dragged (double-click it to put it back, or use the arrow keys when it has focus), and Namzu remembers a width for each kind of panel. A panel's header is a little taller (44 px) with its buttons 28 px square, the list of changed files moved to the right of the diff, and a button in the top bar whose panel is open is lightly filled. A width you had dragged before this version is not carried over.

- 3b4a91b: The conversation reads more calmly. Text now sits in a narrower column than the input box, so long lines no longer run from edge to edge of it. Your message has smaller corners and sits closer to the reply under it. Lists in a reply use small square bullets, and inline code is a tidier chip. The folded line about the work has its arrow after the words, and opening it shows the steps in one box with a thin edge, the action in grey and what it touched in the full text colour. While Namzu works, the line reads "Thinking" or the step it is on in one grey tone with four small dots that light in turn (they hold still if you reduce motion), and the plan is one box under your message instead of hiding inside the folded work; it folds into the work when the answer arrives. The counts on the result line are a size larger, and the Jump to latest button is a round button above the message box. Asking for permission is laid out afresh: a header band holds the question, the file's path has a row of its own, the change is a framed block with a solid bar on added lines and a hatched one on removed lines, and the buttons are smaller and further apart. Reject is a quiet grey button, not red text; the lasting yes has a small arrow that opens what it covers; and the keys that answer (Esc, Ctrl+Enter) are drawn on the buttons. The message box grows upward line by line with the plus and Send staying at its bottom corners, Send is a rounded square, Stop is a plain square instead of a red circle, a notice above the box is taller, and the three starters on the home screen are bordered rows under the heading. Numbered and bulleted lists in a reply start on the same line, a list inside an item sits close under it, a command too long for its row is shown once in full instead of twice, and a menu that is open while the window is resized or zoomed settles where it belongs instead of sometimes staying at the old size's place.

## 0.8.3

### Patch Changes

- ede0056: Settings now shows what runs by itself. **Settings > Tools** lists the hooks of the project you are in (or your own, when no project is open), grouped by when they run: what each one starts, where it comes from, where to change it, and whether it runs, is off, waits until a skill or agent is used, or could not be loaded, with the reason. A hook that could not be loaded is shown where it would have been, not in a log. The list is read-only and never shows a secret: an `env` value or a header is not in it, and a web address loses its query and credentials. A new switch, **Run hooks**, turns the hooks from your own and a project's files off and on (it is the `disableHooks` setting turned the other way round); when your administrator's file or the `NAMZU_DISABLE_HOOKS` variable decides, the switch is greyed out and one line says so.

  The "Trust this folder?" dialog now lists everything a folder would start by itself before you answer: the hooks of its config files as before, and now the hook entries of its plugins and the hooks carried by its skills and agent files, each named with where it comes from. It takes this from the engine, so it needs an engine that knows the question; with an older engine the dialog reads the config file as it did and says in one line that its list may be incomplete. Nothing to do when upgrading, and nothing here starts a hook.

  The dialog still warns when a folder's configuration cannot be read at all. After you switch **Run hooks**, Settings says that a project already open keeps its hooks until Namzu connects to it again. A change to a skill in a folder's `.agents/skills` or `skills` now asks about the folder again, as one in `.namzu/skills` did; a folder you trusted that has those folders is asked about once more.

## 0.8.2

### Patch Changes

- 33b320e: The "Trust this folder?" dialog names the hooks a folder's config declares even when they are written in the common hook contract's shape (a group with a `hooks` list): Details shows the command, the `POST` address or the question inside each group, where it used to show "(more settings, not shown)". An `http` or `prompt` hook in either shape is named too. Nothing to do.

## 0.8.1

### Patch Changes

- 2a19c69: The engine release started by a package publish no longer ends quietly when the npm registry is slow to show the new version. It now goes ahead when the release tag for that version is on main, or when the registry has it, and waits up to 25 minutes for the registry only when no tag is there. Nothing for an installed app to do.

## 0.8.0

### Minor Changes

- 3f4c78f: Namzu Desktop now keeps its engine current by itself. The first public signing key is listed in the app, so an installed app reads a signed description of the newest engine 30 seconds after launch and every four hours, in the background, with no dialog. Before anything runs, the app checks the signature against the listed key, the size and hash of every file, the file list, and a run of the unpacked engine in a clean environment; the engine it fetches starts the next time a project opens, two versions are kept, and the engine inside the installer is the fallback. The app asks only the public release address, sends nothing about you or your computer, and never takes a key from the network.

  To turn it off, switch off **Keep the engine up to date** in Settings > Updates: the app then makes no request and runs the engine it was installed with. The first newer engine arrives after the first signed description is published; until then the app asks, is told there is nothing yet, and both Updates and About stay quiet. An app that is not installed (a development run or a preview) never contacts that address unless it is given another feed address explicitly.

- ccf40c0: Namzu Desktop can keep the engine it runs current by itself, in the background, once a build carries a signing key. This build carries none, so nothing changes for a person yet: the app makes no request and Settings and About read as they did. With a key, a signed description of the newest engine is read 30 seconds after launch and every four hours, the archive is checked (signature, hashes, file list, a run of the unpacked engine in a clean environment) before it is kept, and the new engine starts the next time a project opens; two versions are kept, the engine inside the installer is the fallback, and a fetched engine that does not start is given up and the open is tried once more on the next one. Settings gains **Keep the engine up to date** (on by default; off means no request) and, under Updates, a row that says what runs, where it came from and how the last check ended, with **Use this app's own engine**. About names the engine that runs and where it came from.

### Patch Changes

- ccf40c0: Nothing changes for a person using Namzu Desktop. This lays the inner parts of the engine updates described in the Desktop page: reading a signed description of the newest engine, unpacking an archive of it safely, keeping two versions, and going back to the app's own engine. The list of keys the app trusts is empty, so the app makes no request and shows exactly what it showed before; nothing calls these parts yet.
- ccf40c0: Repairs to the engine updates after a final review on real engines. A newer engine that could not be downloaded or stored (a full disk, a connection that cuts the download) is no longer shown as "up to date" in Settings > Updates: the row says it could not check for a newer engine, and the same version is not downloaded again at every check (it waits 24 hours, and a restart tries once more). The signed description, its signature file and the engine's file lists are refused when they start with a byte-order mark, the same as the publishing side. A give-up is logged once per engine. "Use this app's own engine" is no longer offered while the setting is off. Nothing changes for a person yet, because no build carries a signing key.
- ccf40c0: The pieces of the engine delivery now agree with each other and with the published command line, before any build carries a signing key (so nothing changes for a person yet). The app reads the same public key list file as the publisher and the release workflow; its archive and signed-description readers refuse exactly what the publisher's refuse (entries out of order, a file list or a signature file that is not in its exact bytes, a prerelease version, a name Windows cannot hold); a start of a project, a terminal tab or a short command goes on the engine inside the installer whenever the engine folder is damaged, held, full or missing, and never fails because of it; and a release that was cut between uploading the archive and the signed description can be published again.
- ccf40c0: The engine delivery was run end to end on real engines and one defect came out of it. An engine that a description withdraws is now always shown as withdrawn: before, a start that was checking its files while the withdrawal removed its folder could replace that reason with a "file vanished" one, and Settings > Updates would then have said "Could not use engine ..." about something the publisher took back on purpose. Nothing changes for a person yet, because no build carries a signing key.
- ccf40c0: Repairs to the engine delivery before any build carries a signing key (so nothing changes for a person yet). With a key, an engine the app fetched would have failed its own check against the real command line (the check now makes the home folder the command line requires); the first start of a fetched engine in a run hashes every file and refuses an extra one; a lost or edited state file no longer lets an older signed answer or a lower floor back in; a failed start goes on to the previous engine and then to the engine inside the installer in the same project open; a running check no longer undoes **Use this app's own engine** or the switch being turned off, and quitting stops it and writes its log; a file another program holds for a moment no longer gives an engine up for good; redirects are checked before they are requested; the command line row in Settings > Updates names the engine that runs now and says it keeps itself up to date; **Use this app's own engine** is shown only while a fetched engine runs or would run.

## 0.7.0

### Minor Changes

- b084077: The home screen's heading now draws the project's name in a pixel typeface (Geist Pixel, shape Square), a little lighter and squarer than the rest of the sentence, which stays in Geist. A project folder can be named with any characters: the name is drawn in pixel letters only when the face has every character of it (Latin letters, Turkish letters such as ç ğ ı İ ş ö ü, digits and common punctuation); a name with a Cyrillic, CJK or emoji character, or any other character the face lacks, stays whole in Geist, never a mix inside one name. The heading keeps its height and its baseline. Settings, Appearance, Interface font set to "Your device's" turns the pixel letters off with the other shipped faces, at once, with no restart. Nothing else is drawn in the pixel face, and no setting moved. Geist Pixel is under the SIL Open Font License; its copyright notice is in the app's third-party notices.
- 5c9760b: Publisher side of the engine that Namzu Desktop will keep current by itself (nothing in the installed app changes yet). The installer's command line folder gains a `kernel.json` at its root (command line and engine versions, `desktopContract`, `dataEpoch`, platform and arch, written from what the staged command line answers); every other file in it is byte for byte as before, and the installer staging and the new kernel staging now run one shared function. New plain `.mjs` commands under `packages/desktop/scripts/kernel/` stage, pack (a deterministic `.tar.gz` plus `files.json`), assemble a manifest, sign it with Ed25519 (the key only from `NAMZU_KERNEL_SIGNING_KEY`), verify it with an independent reader, make a key pair, and run the whole release locally. `packages/desktop/kernel-keys.json` is the public key list, empty until a real key exists. `.github/workflows/kernel-release.yml` publishes to the rolling release `kernel-latest`: it builds only when the command line is newer than the current manifest and on the registry, signs in the `kernel-release` environment, and re-issues the manifest weekly. See `docs/cli/desktop-engine-bundles.md`.

## 0.6.0

### Minor Changes

- d5af4d7: Namzu Desktop now draws with its own typefaces: Geist for text and Geist Mono for code, the same on every operating system, instead of whatever sans and monospace the machine happens to have. Letters are a little wider and rounder than the system's, code is no longer drawn in a typewriter-like face on machines that lacked a good monospace, and the numbers that change while you watch (times, counts, percentages, a table's cells) now hold their width exactly. Emphasis in a reply uses a true italic; italic code is the upright mono slanted. To keep your platform's fonts, open Settings, Appearance, and set Interface font to "Your device's": it takes effect at once, with no restart, for text and code. The terminal keeps Geist Mono either way. Nothing else changed and no setting moved. Geist is under the SIL Open Font License; its notice is in the app's third-party notices.
- 2b10f8b: Namzu Desktop now says honestly which command line and engine it runs. The command line and engine inside the app are the ones it was built with, and they only change with a new installer. When the npm registry holds a newer version of either, Settings > About says so under the version ("A newer one exists (51.0.1). It arrives with an update of this app."), and the command line's row in Settings > Updates, which used to read "Up to date", names the bundled version, the newest known one and that it arrives with an app update. Nothing is downloaded or installed by this, and the row has no button and names no command to run. Nothing is said when the check has not succeeded, when you are offline, when the bundled version is the newest, or when this copy of the app cannot update itself. The app also now tells the command line it starts its real version instead of a fixed 0.1.0. The registry is asked for one more package, `@namzu/sdk`, on the same schedule as before. No setting moved.
- 6fc408c: Text in Namzu Desktop now follows one type scale. Replies, your messages and the message box are a little larger (15 px instead of 14 px). A reply's headings are calmer: the title is 20 px, the next heading 17 px and the rest read at the size of the text with a heavier weight, and bold in a reply is no heavier than those headings. A reply's table is 14 px with its numbers aligned in columns. The sidebar's rows, the result line, the row under the message box, buttons, menus and popups are 13 px, and small labels such as times, counts and badges are 12 px (nothing is drawn at 9.5, 10, 11 or 12.5 px any more). Times, durations, the added and removed counts, percentages and the cost beside the context percentage keep their width as they change. Nothing you could do is gone and no setting changed; fonts, colours and the terminal's font size are the same.

## 0.5.0

### Minor Changes

- 1c2f8fc: The conversation screen's message box is quieter. The box now holds only your text, the "+" for attachments and the send button (Stop and the queue button appear there while a reply runs), with rounder 16 px corners. The settings of the conversation moved to one small row under the box: the project and where it runs (home screen only), the permission mode ("Ask first" and the others, same menu), the model (it stays there, greyed out, while an approval waits) and the context percentage. The context percentage used to sit in the top bar; it now sits at the right end of that row, with the same popup and the same numbers. A narrow window drops the percentage first, then shortens the model's name, then wraps the row to two lines; the permission mode is never cut. An approval is now one card directly above the box instead of a box inside a box, with the preview of the change running edge to edge. On the home screen the project line fades out on your first message and the permission mode slides into place. Nothing you could do is gone: every control is still there, with the same words, menus and keys, and every one is drawn at rest, so the keyboard and touch reach it without hovering.
- 1c2f8fc: The window looks flatter. The list of conversations and the conversation are two plain regions with one thin line between them: the sidebar no longer has rounded corners or a set-in look, and nothing in the frame casts a shadow. The strip of icons on the left now appears only while the sidebar is closed. While the sidebar is open, Settings (and the update button, when there is an update to install) sit in a row at the bottom of the sidebar, with the same names, tooltips and shortcut as before; the Settings and Plugins pages also keep a Home button there. Opening or closing the sidebar moves the conversation by the width that changes and no more, and the sidebar's header now ends on the same line as the top bar. Nothing you could do before is gone: each button is where it always was while the sidebar is closed, and in the sidebar's foot while it is open. Home from a conversation is the sidebar's New conversation row.
- 1c2f8fc: The conversation screen is quieter after a turn. The result line under a finished reply is now one line of text with no box: it takes a soft fill only when you point at it or tab to it, and its "..." menu shows on hover, on focus or when open (always on a touch screen). A failing check keeps its red dot and red words. The line over the work now says what was done ("Read 2 files, created a file, and 2 more · 36s") instead of "Worked for 36s, 7 steps", and has no rule under it until opened. Your own message has slightly tighter corners and can be a little wider, and inline code no longer has an outline. Nothing you could do is gone: the line still opens the changes, and Undo, Open file and Copy summary are still in the "...".

### Patch Changes

- 5c5a3d8: In a second Desktop window, right-clicking a conversation that window had not opened showed no "Mark as unread", and Fork and Copy gave the wrong answer, because the menu looked at a thread that window never loaded. Main now keeps whether a conversation has a reply on its entry in the list, read from the saved log so it survives a restart, and every window follows it. A conversation with a reply offers Mark as unread in any window; Fork, New side chat, Copy as Markdown and Copy last reply say "Open the conversation first." until that window holds the conversation. A conversation with no reply is still not offered Mark as unread. The host's conversation list gains an optional `replied` field.

## 0.4.0

### Minor Changes

- 3a5f681: An approval is now one card instead of three boxes. The question is one sentence with the file or command as a chip and the size of the change at the right ("Edit `src/auth/session.ts`?", "+1 −1"). What the request itself says about the consequence comes first, with a warning mark: that Namzu asks about it every time, that the path is outside the project folder, a delete, a replaced file, elevated rights, a command that looks like it deletes. Nothing the model wrote about its own action is shown. The change or command is four rows with a link that says how much more there is ("Show all 24 lines") and opens it in place.

  **Accept is no longer held until a long command or diff has been scrolled to its end**; it works at once. The 400 ms guard after a card appears, Reject-first keys on risky commands and deletes, and the withheld "allow for this conversation" are unchanged. Enter still accepts and Esc still rejects; the keys now read on the buttons' tooltips instead of in a line of text. "Wrap lines", "Copy" and "Tell Namzu what to do instead" moved to a "..." menu on the box. "Allow for this conversation" is an outline button.

  While a decision waits, the composer is a 40 px bar saying so, with an outlined Stop that turns red on hover; the model word, context ring and microphone come back once you answer. The turn in flight is one line (a mark, the step it is on, the time, a chevron) with its actions behind the chevron; a failed or refused action keeps the work open.

  Long changed lines wrap on the card, so the end of a line is never hidden. A path that starts in the project folder and climbs out of it (`/project/../x`) is flagged as outside it, and every command in a request is checked for the elevated-rights and delete flags.

- 9c415f2: A finished turn now ends in one row that says how it went: "Done in 3s", how many files changed and by how much ("4 files +35 −3"), and what the turn's record says about checking, such as "Checked: pnpm test passed". A check that failed shows in red and cannot be missed, stays on the row when the reply is partly undone (with "Partly undone, 1 file kept" beside it), and the row then reads "Finished in 3s" rather than "Done in 3s"; a turn that was not checked shows only the counts. When a command ran that may have changed other files, the row still shows only the counts of the edits made with the edit tools, and the row's tooltip, its accessible name and Copy summary say so. Click the row to open the changes. It replaces the "Changed 4 files" card and the sentence under it: Undo, Open file and Copy summary are in the "..." at the end of the row, and "View changes" is the row itself. The menu lists the largest changes first, and after a full undo no longer offers the files that reply made. The fold above an answer now reads "Worked for 3s, 4 steps".

  The Changes pane opens wider (520 px, at most half of a small window) on the file that changed most, with a narrow list of files beside the diff instead of above it; a long file name is cut at its start so its end stays readable. Its header is one row: the title, a switch between This reply and All changes (All changes first), the counts, a View menu (split or unified, wrap lines, collapse folders, uncommitted changes, copy paths, expand) and close. The Activity tab is no longer drawn above Changes: open it from Conversation details, then Background work. The top bar's changes button shows the lines added and removed. In a window narrower than 1281 px the sidebar folds to its rail while the pane is open and comes back when you close it, unless you opened or closed it yourself in between.

## 0.3.0

### Minor Changes

- cea27c2: The home screen's composer is quieter, and the model popup opens on the models. The box's lower edge carries the attach "+", the permission word, the model word and Send; permission and model are plain muted text (the chevron shows on hover) and Send is the only filled control. The microphone button is hidden until voice input is set up: turn it on in Settings ▸ Speech ▸ Voice input (search "microphone"), and the button is back. The project and "This computer" are one line above the box with one menu. The three starters are small rows; clicking one fills the box and never sends it.

  The model popup opens on the model list, each row with its context window and price when the model's source published them (nothing is shown for a value that is not known). Under the list are the reasoning-effort slider and one "More" row; the engine, the Desktop or CLI switch and the provider filter (when you have two or more providers) moved behind it, so they are one click further than before and nothing is removed. There is no setting to restore the old arrangement.

  In the CLI, `namzu acp --desktop` model lists carry the window and the per-million-token rates a provider published (`contextWindow`, `inputPrice`, `outputPrice` on a row); a row without them is unchanged.

- 90fa5a3: The top of a conversation window is one 40 px bar instead of a 52 px strip of tabs. The bar shows the conversation's title and project, how full the conversation is as a pie with the share and cost ("14% · $0.06", no longer drawn beside the send button), and 28 px buttons for changes, terminal, project files, details and actions. The sidebar is now the one list of conversations: opening one from it replaces the conversation in front, and any other tabs you had open are closed the first time you do (a tab with an unsent draft stays out of sight). New conversation does the same, and Ctrl+Tab and Ctrl+1 to 9 step through the conversation in front, your open terminals and any blank conversation kept open for an unsent draft or attachment, which the bar lists under Unsent drafts. Conversations are never deleted by this. To get the strip back, choose View > Show conversation tabs, or Settings > Appearance > Show conversation tabs; the window is then as before. The conversation column is 720 px wide with 24 px gutters.

## 0.2.10

### Patch Changes

- 441fa55: Namzu Desktop no longer keeps asking a Pal's computer that is not set up: it reads it once, shows one setup card (what it is, Get Docker Desktop, about 1.2 GB of disk; a stopped Podman machine gets a card that says to start it instead) and asks again only when you come back to the window, start the computer or finish setup. The task list and pull request look try again when the window is focused. Failed reads of the undo status, your message settings and the model list now say what is wrong in plain words, are tried once more when Namzu reconnects, and no longer repeat on a timer. An undo status that cannot be read has no message on screen (it is only recorded in the log). Nothing to change on your side.
- c44e10c: Desktop no longer hides a turn's bad news inside the folded "Worked" block. The header now says "1 command failed" or "1 action was not allowed" with a status mark, a failed command shows its last output lines under its row, a refused action shows its one-line reason, and a finished turn that changed files ends with one muted line built from the kernel's turn outcome record (what changed, and whether a check passed, failed, was not run, or had its exit status hidden by a pipe), in the same words the terminal uses. Nothing is shown for a turn that changed nothing. The CLI's desktop host sends the record as a new `namzu/session/outcome` notification and keeps it in the history snapshot (`outcome` on each turn); the SDK's `failure` tool fact gains an optional `note` (the refusal's reason). Additive only: a host that ignores the notification or the field is unchanged. A refused action shows a plain fixed sentence (the rule's own wording is hover text), and the line under a turn disappears once that turn's changes are undone.
- b095262: Desktop now shows a system notification while no Namzu window is focused when a conversation needs your answer, a reply stops with an error, or a reply that took 30 seconds or more finishes, however it ended short of an error. It shows the project's name and a fixed sentence, never conversation text, and clicking it opens the conversation. Settings > General has a switch for each of the three and one for a sound, which is off. Nothing to do on upgrade; turn the switches off to keep only the icon count.
- d0aefd2: Namzu Desktop no longer shows things that lead nowhere. The rail drops the disabled Spaces, Scheduled and Plugins buttons until they exist (Plugins is still in the composer's + menu). A conversation that ended because Namzu was closed now offers "Ask Namzu to continue", which sends a new message (a turn cut off by closing cannot be resumed) and says what its actions finished. Settings, Tools lists the project's tool servers instead of "Not set": where each is defined and whether it is connected, waiting for your approval or failed, with a button that approves a waiting `.mcp.json` the way `namzu mcp approve` does. The search box also finds text inside replies and tool output and shows an excerpt of a reply (a match in tool output says only where it was found, never the text). The engine gains three host methods for this (`namzu/conversations/search`, `namzu/mcp/servers`, `namzu/mcp/approve`); nothing existing changes, and an older engine simply shows no list and no text search.
- 24c00f5: A file Namzu edited twice now shows the same line counts everywhere. The reply card used to compare the first edit's removed lines with the last edit's added lines, so two one-line edits read "+1 -1" where `git diff` says "+2 -2", and the Changes panel set a removed line from one edit beside an unrelated added line from another. Every count is now the sum of each edit's own numbers as the engine reports them, the card, the Changes panel, each edit row and the details popover read the same figure, and the panel shows one block per edit. When a large diff is cut to its first 400 lines the total stays the true one and the card says "First 400 lines shown" beside it. Nothing to change on your side. A change made by a batch edit or an insert, which has no diff to draw, now counts too and the Changes panel says there is no diff to show for it. Edits that undo each other show no number, like `git diff`.

## 0.2.9

### Patch Changes

- 5add6b3: Namzu Desktop now tells you from outside the window when a conversation is waiting for an approval or an answer: while no Namzu window is focused it shows a count on the app icon and flashes the taskbar or dock once, and clears both when you come back. There is no pop-up and no sound. To turn it off, use Settings > General > Show when a conversation needs you. Nothing to change on your side.
- 00bc048: The Windows installer ships a smaller engine: only the packages the bundled CLI can load, and only the native binaries for Windows x64, so the install is much smaller and has far fewer files. Nothing to change on your side; the engine starts and answers exactly as before.
- 00bc048: The Windows installer is built with the Windows bindings for image shrinking and code analysis, and the build now fails when they are missing, or when the packed engine does not start, answer or load them on the Windows build machine, instead of shipping a broken installer. Nothing to change on your side.
- f06792b: Namzu Desktop shows how full a conversation is with a small ring beside the send controls (hover it for the size, the window and, when known, the cost so far), and says "Compacting the conversation…" while older messages are being summarised. The ring is hidden when the engine does not report usage or a window. Needs a Namzu engine that sends the new usage notice; with an older one nothing is drawn. Nothing to change on your side.
- 525e50a: New setting `permissions.outsideRoot: ask | refuse` for the file tools (`read`, `write`, `edit`, `glob`, `grep`, `ls`, and any tool that declares a path argument, such as `view_image`, `lsp`, `code_analysis` and `browser`). The default, `ask`, is unchanged: a path outside the working directory and the added directories is put to you. With `refuse` it is refused without asking, in every mode including bypass and auto, and the message names the setting and `--add-dir`. Any config file may set it, and a `refuse` in one file is not undone by another, so a project file can only make it stricter. It is also a choice in Desktop Settings, which asks only when you choose `ask`. Sub-agents get the same refusal and the same sentence. Shell command operands and redirections are still asked about; that is a later change. SDK: `QueryParams.outsideRootRefusal` lets a host choose the sentence the model reads when `outsideRootAccess` is `'refuse'`; without it nothing changes.

## 0.2.8

### Patch Changes

- f143276: Desktop now asks, with a card, when an application needs your keyboard and mouse for a moment (Allow this app or Not now; a yes covers that application for the rest of the conversation, and "Allow for this conversation" never answers it); before, that case waited for a still moment without asking. When the pinned cua-driver is not cached the helper is downloaded as before, now with a one-time notice, and older cua-driver version folders in the cache are removed afterwards.
- 23a4f5d: Settings now shows every Namzu config setting, in new Agent, Tools, Terminal and Telemetry sections and a "Namzu settings" group under General, Models, Projects and Updates. A change that widens what runs without asking asks first. Settings that hold commands or secrets, such as MCP servers, hooks and decision-model keys, show only whether they are set and stay in the config file. A conversation that is already open may keep the old value until it is started again.
- e6bc458: Namzu Desktop installs and opens faster and quits sooner, with no feature removed: the installer's bundled runtimes no longer carry source maps, type declarations, tests or READMEs (about 14,000 fewer files); the installer of an already installed update is removed from the updater cache; saved folders reconnect three at a time while the windows load; quitting stops its parts together; and a Pal computer that keeps failing is polled less and less often. Nothing to change on your side.
- 5548118: A normal start no longer logs a warning for being offline: the Zen model catalogue refresh reports an unreachable network at debug level, and skips the network when the saved copy is under six hours old, so Desktop's several engines do not each fetch it. A saved project folder that cannot be reopened at start is recorded as missing, unreadable or not a folder and the remaining projects still restore; reads for a project that is still connecting, missing or failed to open no longer fail.

## 0.2.7

### Patch Changes

- 1a260bd: Desktop conversations can now use this PC's computer (`computer_use`): the engine Desktop starts, `namzu acp --desktop`, offers the tool as the terminal already did. Every approval is unchanged, and `namzu acp` without `--desktop` and Pal conversations behave as before.
- ebaec69: Namzu Desktop now ships Electron 44.9.1, which drops the eMudhra intermediate certificates the Chromium root store no longer trusts (GHSA-jr5w-w6x2-84p9). Nothing to do on upgrade.

## 0.2.6

### Patch Changes

- b105dab: Namzu Desktop's corners, shadows and stacking now follow one scale, and the interface moves with a little more care.

  - Corners use five sizes, shadows four levels of elevation, and layers a named order, so a toast always shows above an open dialog and a tooltip above the dialog it explains.
  - A message you send settles in with a short spring; the replies keep their fade, and restored history and reopened tabs do not animate. The actions under a message appear after a short pause on hover and leave at once, and show immediately for the keyboard.
  - Panels such as the task list, job details and folder access open and close smoothly instead of jumping.
  - Loading placeholders appear only after half a second and then fade in, so a fast load no longer flashes a skeleton.
  - With reduced motion (the system setting) none of this moves: things appear at once.

- 909885d: Namzu Desktop catches up with everything merged since 0.2.5, and carries the current engine.

  - A window whose page crashes, hangs or fails to load recovers on its own: it reloads after 0.5, 2 and 10 seconds (at most three times a minute), then shows a card with Reload and Details. A damaged settings, layout or projects file no longer stops the app.
  - The message box: Up and Down walk the messages you sent in the conversation, Ctrl/Cmd+Enter holds a message for after the reply, Stop shows a Stopping state until the turn ends, a too-long paste says what was left out, and closing an unsent conversation that holds words asks before discarding it.
  - Each conversation shows one status mark, unread state is kept in one place, and Recents is grouped by day.
  - Approvals: "Allow for this conversation", Esc answers No, and a standing yes never answers the asks that always need a person.
  - One keyboard focus ring for every control, shown only when you move with the keyboard, and a dark-mode popover layer that sits between the page and raised surfaces instead of below them.
  - The bundled engine is the current `@namzu/cli`: memory that keeps only durable preferences and is chosen and curated by a small model, faster provider discovery on Windows, the "where files go" guidance with the always-ask rule for top-level home and root entries, and the decision-model connect flow.

## 0.2.5

### Patch Changes

- 0f514a7: A Pal now has one model. The model under the composer's + menu and the model in the Pal's settings always show the same one, a pick in either changes the Pal, and the next message runs on it. Before, a model picked in the composer was kept only for that conversation, so the two disagreed and a later change in the settings was ignored. A model pinned this way by an earlier version is dropped.

## 0.2.4

### Patch Changes

- 02fe2ce: A reply that stopped now shows its sentence directly under its work, with one time: when the work ended. Before, an empty hover-only time row sat between the work and the sentence, and the sentence's row showed the time of the person's message instead.
- 692466e: The message box in Namzu Desktop now shows, beside the mode, how many background shells are running ("2 shells", which opens the list) and the pull request of the conversation's branch ("PR #607", coloured by review state, which opens it in the browser). The pull request comes from the GitHub command line tool the terminal already uses; with `gh` missing, signed out, or no pull request, nothing is shown. The CLI host gains a read-only `namzu/project/pr` request for it.
- f1c4fcf: Namzu Desktop gains the engine for on-device voice commands: a Turkish speech-to-text model and a voice-activity detector that run in worker threads and download only when the person asks. Nothing in the interface uses it yet, so there is nothing to do on upgrade. The installer now carries the Windows x64 speech runtime (`sherpa-onnx-node`), unpacked from the app archive. The roughly 1 GB download survives a dropped connection or a busy host: it continues from the bytes it already has (an HTTP Range request) and gives up only after five attempts in a row receive nothing.
- 692466e: Messages typed while Namzu is replying now wait in a tray joined to the top of the message box, one row per message in the order they will be used, instead of a "queued" list above the box. A row sent into the running reply says "Sending to this reply" and leaves the tray the moment the model receives it; one held back says "After this reply". Each row has Send now (stops the reply and runs it at once), Edit and Remove. Edit opens the message in place and keeps its position: Enter saves, Shift+Enter adds a line, Esc cancels. Press the up arrow in an empty box to edit the newest waiting message, and Tab to hold what you typed for after the reply. The "Queue message" text button is now an icon.
- 692466e: A shell command now reads as one row with its output under it: the first three lines, then "+N lines" to open the rest, errors in the error colour, "Exit code N" said once instead of beside the command as well, and "(No output)" for a command that printed nothing. A command that was handed to a background job says "Running in the background" with a "See it" action, and the run's header counts it ("Ran 4 commands, 1 failed, 1 in the background").
- f1c4fcf: Namzu Desktop gains voice input in Turkish: a microphone button in the composer, an in-app agreement the first time you use it, and a Voice input card in Settings, Speech where the one-time download (about 1 GB) lives. What you say is turned into text on this computer and sent as a normal message; saying "dur" stops a running reply, a question waiting on screen is never answered by voice, and a reply you started by voice is read aloud when the Turkish voice is installed. Desktop now answers microphone permission requests itself: only its own windows, audio only, after you agree; every other permission is unchanged. A spoken message keeps a conversation on Auto, as a typed one does. Nothing to do on upgrade: voice input stays off until you download it.

## 0.2.3

### Patch Changes

- 1c48447: The composer's model picker can offer **Auto**, which picks a model for each task. It appears only when your Namzu config has a `routing` block and a `decision` model, and Desktop remembers the choice per conversation. Choosing a model by hand turns Auto off for that conversation. Pals and external engines never offer it. Without a `routing` block nothing changes.

## 0.2.2

### Patch Changes

- a79a18c: The free Zen models load again. Zen moved its catalogue endpoints to per-wire paths, so every launch's refresh failed and the model list stayed on the copy saved before the move, missing the models Zen offers now. The CLI bundled with the app reads the new paths (`@namzu/zen` 5.0.0), and the list refreshes on launch. A conversation set to a model Zen retired, such as `cat-jam-free`, needs a current one picked from the model list.

## 0.2.1

### Patch Changes

- f1ca711: Mark the unfinished rail destinations as in progress and make the menu bar read like an app, not a browser.

  Spaces, Scheduled and Plugins in the left icon rail are now shown in progress: each is disabled, carries an "— in progress" tooltip, and no longer opens, because that work has not started yet. They return when it lands. The rail's "More" (⋯) overflow menu is removed — both of its actions already exist elsewhere: **Add new project** is in the sidebar and the title bar, and the sidebar toggles from the title bar's panel control or Ctrl/Cmd+B.

  The native **View** menu no longer offers Reload, Force Reload or Toggle Developer Tools; it keeps zoom and full screen. The developer tools remain in a development build only.

- f86a456: A Pal's conversation now uses the Pal's current model. Before, the model the Pal had when its conversation opened was kept for good, so changing the Pal's model afterwards (or setting it after the page filled in a default) never reached the conversation. Nothing to change on your side; a model picked by hand in the Pal's composer is still kept for that conversation.

## 0.2.0

### Minor Changes

- 1fa60b9: You can now connect a provider from inside the app. When nothing can answer yet, the composer says "Add an API key or sign in to start" with one button that opens Settings ▸ Models, instead of letting your first message fail. Models lists each provider and how it is connected (a key in your environment, a key you saved, an existing Claude or ChatGPT sign-in, a local server, the free tier), lets you paste a key, check it and remove it. The key is saved by the Namzu command line in its own private file and is never kept in the window.

  Failures now read in plain words with a next step: a rejected key opens Settings, a provider outage says your message is saved, a rate limit shows "Waiting for Anthropic to accept more requests… retrying in 6s" instead of a silent Working, a stopped reply that cannot be repeated offers a new conversation, and the provider's own message sits behind Details. A folder deleted while open says it can't be found and offers Locate folder or Remove project; a crashed connection keeps your conversation on screen, reconnects once by itself and clears its own error; an engine that cannot start is named and its button no longer shows an empty bar. Approval cards say what they would replace.

- 9ae74be: Namzu Desktop is now an installed Windows app that keeps itself up to date. Download the installer once, run it (no administrator prompt; Windows may show an "unknown publisher" warning because the installer is not signed yet, so choose More info, then Run anyway), and your conversations, drafts and settings carry over from the development app. From then on Namzu checks for a new version in the background, downloads it, and only restarts when you choose Restart, never while a reply, a permission request or a terminal is in use. Settings ▸ Updates shows "Up to date" or "Update available" and lets you turn automatic downloads off.

  Since 0.1.0 you also get: real terminal tabs for the Namzu CLI, Codex and Claude Code beside your conversations (open from the composer or the + menu, with the composer's text sent as the first message); updates for Codex, Claude Code and the Namzu command line from Settings ▸ Updates, run in a visible terminal tab and only when you click; a compact sidebar with one surface per row and a tab-strip menu for new conversations, terminals and windows; faster engine start-up (Codex starts once instead of per chat); local Turkish speech bundled with its own Python; and many smaller fixes to terminals, focus and settings wording.

  If you installed Namzu Desktop before this version, that copy cannot update itself: install this version once by hand and later versions arrive on their own.

- 5071556: The Windows installer can carry the light Pal computer image. `scripts/stage-installer.mjs` takes `--pal-computer-image <archive>` (and `--pal-computer-manifest <file>`, which defaults to `manifest.json` beside the archive), checks the manifest against the archive (name, size, SHA-256) and stages both under `extra/pal-computer`, which `electron-builder.yml` installs as `resources/pal-computer`. The archive is already compressed and is stored as built. The manifest's `imageRef` must be `namzu-local-computer:<revision>` (a test tag is refused). The release workflow does not pass the flag yet, so installers built by CI carry only the `README.txt` until the pipeline supplies the image. Nothing loads the image at run time yet; a build staged without the flag installs a `README.txt` there instead.
- cea5487: On Windows, Pal computers now run on Windows' own Linux container support and Namzu Desktop sets the PC up from the Pal computer row. Nothing changes for you if you already set `NAMZU_PAL_COMPUTER_ENGINE`; off Windows nothing changes at all. The row shows "Needs setup", then one sentence about what Windows will add and ask, then one progress label at a time; a restart is offered as "Restart now" and setup continues by itself after you sign in again. The Linux machine stops after 10 idle minutes.
- 78b24dc: The sidebar, tab strip, terminals and command palette are easier to read and drive. There is one **Add new project** button, on the Projects heading; a project row no longer has a one-click ×, and its **…** menu holds Open folder, Archived conversations and Remove project…; each conversation is listed once (Recents shows only what a project's list is not showing, with the project's name); an **Archived conversations** entry in the sidebar lists every project; Archive has no ellipsis and its Undo stays 20 seconds. Two terminals of one project are named `sh · app` and `sh 2 · app`, and a terminal's dot says what it means on hover. The front tab always scrolls into view and a **Show all tabs** menu lists the rest; a caret beside **+** and the terminal tab menu open the split entries, which close the docked sidebar to make room instead of scrolling the page sideways. New keys: Ctrl+W (⌘+W) closes a tab, Ctrl+Tab, Ctrl+Shift+Tab and Ctrl+1 to 9 switch, Ctrl+Shift+PageUp and PageDown reorder, Ctrl+Shift+backslash opens a terminal to the right, and Ctrl+, works from a terminal (inside a terminal Ctrl+W still belongs to the shell; Ctrl+F4 closes the tab). Terminal find and the multi-line paste confirmation are announced in the pane. Search ignores Turkish I, ı, İ and i differences and no longer breaks under a Turkish system language. The palette says "conversations", lists recent ones, Archived, tab and split actions, and shows a chord as one keycap. A conversation reopens at the scroll position you left it, and a finished Codex, Claude Code or Namzu update closes its own terminal tab.
- b6ea5ca: Models work on first open with nothing to set up. With nothing saved, Namzu Desktop and the terminal app now start on what they find, in this order: a sign-in Namzu already reuses (Claude Code, Codex), an API key in the environment, a local server (Ollama on port 11434, LM Studio on port 1234; each probe waits at most 300 ms and they run together), then the keyless Zen free models. They say what they picked in plain words ("Using your Claude sign-in, found on this computer.") and save nothing, so a key or sign-in added later wins on the next open. `/model` and the model picker change it.

  What changes for you: in the terminal app a first run with an API key or a local server in the environment no longer stops at the provider picker; it starts on that provider. The picker still opens when nothing is available. In Desktop the keyless Zen free models now count as usable, as they already did in the terminal app, so a new person's message box is ready and Send works at once; the "Add an API key or sign in to start" card now appears only when nothing at all is available. To keep the old terminal behaviour of choosing yourself, save a choice once with `/model`.

  When Zen declines a free request that carried no key, both apps now say "Zen didn’t accept the free model right now. Try again in a while, or choose another provider. A Zen API key also works." and keep the technical detail under Details (Desktop) or `--debug` (terminal). The generic `provider.permission` explanation in `@namzu/sdk` no longer says the key authenticated: a 403 only says the request was refused.

- 6943add: The Desktop can now start a Pal for a message waiting in its inbox, on the person's click. After an approved `send_pal_message` to a Pal that is not running, the sender's transcript asks "Start _name_ now?" and the Pal's own page offers the same (or **Resume** for a paused Pal). **Start** runs the same finite dispatch as `namzu pal dispatch` in the Pal's own host, in the background: the sender's turn is never held, the Pal reads the message in its own conversation under its own permission rules, and its approvals stay in its own tab. A Pal that is already running is only reported, repeated clicks start once, and a missing Pal computer is explained in plain words with **Retry** instead of starting.

  The CLI's desktop host gains two methods, `namzu/pals/inbox/status` and `namzu/pals/inbox/start`; an older runtime simply shows no question. Nothing about sending changes: a message still only reaches the inbox, and `send_pal_message` still never starts a Pal itself. If you embed the CLI's authorization, an owner-conversation wake now also accepts a click-evidence object (`operatorWake: { evidence }`) besides `true`; with neither, a wake is still refused.

### Patch Changes

- 11441f9: The Details of a reply that failed with a 500, 502 or 503 before any answer arrived no longer end with "No usage was reported for the failed attempts."; there was nothing to report. They read as labelled lines only (the provider, what failed, a request ID when the vendor sent one). The usage line stays for a reply that did arrive without a usage count.
- b7cd54f: The notice after archiving no longer counts conversations you have restored since: its count follows, it goes away when nothing is left to undo, and Undo restores only what is still archived. A refused first read of the saved message choices while the app is still starting no longer flashes an error banner. The "Nothing is archived." and similar notes line up with the row titles, and the project menu's "Archived conversations" moves focus to the list.
- 0888f71: The model popup keeps one width across its steps and engines, and the engine chip names its engine. An approval card sits above the composer with "Waiting for your decision" directly above it, a declined note appears as your own message, and Stop looks the same while a decision is awaited. After a reload, a message with an attached file shows the file as a chip, not the text sent to the model. A write that would change nothing says "No change to <file>."
- a353864: A folder whose `namzu.config.json` was saved with a leading byte-order mark (Windows editors add one) is checked for commands that run on their own like any other, instead of being reported as unreadable.
- 86616b4: A reply that stops on a provider error such as a 502 is no longer a dead end. Without a token limit (the Desktop default) Try again sends it as a new request in the same conversation. If the conversation cannot repeat it, Continue without this reply closes the stopped reply and puts your message and its files back in the message box, not sent; if even that fails, Copy to a new conversation carries them to a new one. Details names the provider's answer once ("502 Bad Gateway") and says how many requests have unknown usage, with no receipt wording.

  Also: Send is visibly disabled with "Connect a provider to send" when nothing is connected, and Send or Enter lead to the Connect a provider card; the Zen row says "Free models. Needs a free Zen key." with Add key and Get a free key (Namzu counts a provider only once a key is saved); the engine error notice sits below the tab strip instead of over it.

- 45a0531: Setting up Codex or Claude Code from the model popup no longer ends in a dead end. An engine that is not installed shows **How to install** with the exact command for your system, a Copy button and **Check again** (also in Settings ▸ Updates); an engine that is installed but signed out says to sign in first, shows the command to run, and has an **Open terminal** button; the model button says "Not available" instead of staying a grey bar. The popup keeps one width across its steps, the effort slider shows its level names, one line explains Desktop | CLI, and the "Choose a model" heading is no longer covered by the engine mark.
- dc5a13a: Desktop leftovers from the wording and error pass. Opening a Pal's newest conversation no longer closes an older tab of that Pal that holds an unsent message or attachments; the tab stays. A newer toast no longer closes an error toast before it has been shown for its full time: the newer one waits, errors first, and the same words never show twice. The model button's "Not available" now says why in its tooltip and accessible name. Details for a provider failure no longer carry the runtime's sentence about rejected credentials, label a vendor project ("OpenAI project: proj\_…"), and word unknown usage for a failed request plainly. Apostrophes in the app's own wording are typographic. A project whose folder is gone restores its unnamed conversations as one tab instead of a row of identical ones; the conversations and their drafts stay. Settings > Speech no longer repeats the page subtitle. If you wrote your own checks against the old "The provider did not report how much this reply used." Details line or the straight-apostrophe wording, update them.
- 1fa683f: Installed builds now check for updates: before this, an installer built from this repo shipped without an update feed and never checked.
- 0873aec: Details on a failed reply start closed for each new failure instead of staying open from the last one. A conversation's notice (for example "That folder no longer exists. Choose another folder.") takes its own row and no longer covers the first row of the transcript. Side-by-side panes that no longer fit the window are stacked instead of pushing the page sideways, and "New terminal to the right" in a narrow window opens the terminal below; a split that does not fit says the window is too small instead of "This workspace changed". A project that cannot be found is named in quotes: "“New project” can’t be found".
- 8fdac46: A project whose folder is gone now appears in the composer's project chooser marked "Folder not found" and cannot be chosen. A message you send to a Pal also shows in that Pal's own conversation, quoted, with where it stands ("Waiting for the Pal to read it"), and the Pal's row in the sidebar shows a dot until you open it; nothing here starts the Pal. Delete Pal has an Open folder button that shows the Pal's folder. The Stop button's tooltip says why Queue is off. The File menu has Close tab, Next tab and Previous tab, and Ctrl+W now closes a terminal tab as well (Ctrl+C, Ctrl+D and the other keys stay the program's). Message times read "Sent at ..." for your messages and "Received at ..." for replies everywhere.
- 42ef5e4: A Pal computer on Windows that has no Linux container support now says "Linux container support is not installed on this PC." (it no longer names the tool), and Namzu's failure classification still recognises it. No flag, setting or stored data changes.
- a58aec0: The model popup header no longer draws the engine chip over the title. When the back link, title, engine chip, Desktop | CLI switch and search button do not fit one line, the chip, switch and search button move to a line under the title, and a title that is still too long ends in an ellipsis.
- d521813: Add an end-to-end check that a Namzu terminal tab keeps its message box, corners
  and model name intact as the window narrows and the tab is split. No change for
  people using the app.
- 95ffb39: A reply that failed and cannot be repeated is one message with one next step ("OpenAI had a problem on its side. Namzu can’t repeat this reply, so continue without it to put your message back in the message box."), in the same row as any failed reply, instead of a failure stacked on a refusal; Details keep their labelled fields. In a pane at its minimum height the empty conversation's large heading is dropped instead of being drawn over the tab strip, and the message box scrolls inside the pane.
- ea8e989: Notices show one at a time: archiving several conversations in a row becomes "3 conversations archived" with one Undo that restores all of them, and Undo after an archive now works at once (it used to fail until the archived list had been opened). The notice after Start from scratch is one short line with `~` and a tooltip. The folder trust dialog shortens the folder and lists Details as labelled fields, picking a folder that is already a project opens it instead of asking again, "Folder not found" rows line up with the others, ages read "just now", "5 min ago", "Yesterday", and the tab strip says how many tabs are hidden. Opening a Pal no longer leaves a second tab for it, and creating a Pal quickly after adding a project no longer drops you on the project's home instead of the Pal. Pal screens: Details of a message approval are labelled fields, the computer setup help drops the "image" wording and offers Get Docker Desktop, a taken name shows only the refusal with Save off, and a received message is readable. No flag, setting or stored data changes.
- efc1d08: On Windows, pressing Start on a Pal's computer when its Linux image was already on the PC (after a reinstall, for example) now starts the computer instead of quietly going back to "Offline". A start that does not work out now says so under the row ("Kiro's computer could not start. Try again.") with a Details fold, a quiet "Try again" and one notice. Quitting no longer waits more than 5 seconds for the idle Linux machine to stop. Nothing to change on your side.
- 6f10dc3: The Pal's computer row is quiet again. Its status ("Offline", "Starting…", "Connected") is the control: point at it or tab to it and the same words become "Start Kiro" or "Stop computer", in the same place and without the row moving. The visible "Start Kiro" button under the row is gone, and "This computer" sits directly under the Pal's computer again, with the notes after both rows. When a message already offers Start, or Docker Desktop or Podman is missing, the status stays plain text and the page says why.
- d08e7b7: Creating a Pal no longer makes two when you press Save twice, and the app no longer looks frozen while the new Pal starts. Save lets go as soon as the Pal is created; "Opening name…" (with Cancel, and Retry if the start fails) shows on the Pals page while it starts, and Customize, New Pal and Pause stay usable. A name that matches an existing Pal (any case, the Turkish dotted and dotless i included) is refused with a suggestion such as "pamir 2".
- 2d2a6c3: Pals read more plainly and no longer offer what cannot work. The approval card for a message to a Pal says "You can start the Pal after sending, and it will read the message on its own computer" and keeps the terminal command under Details. There is one Start, named for the Pal ("Start Işık"), and it starts the computer when that is needed. When no Docker or Podman is ready, Start is switched off in the offer under the sent message and on the Pal's page, with the missing piece in one sentence and a "How to set up" disclosure. A failed start is hidden once you dismiss it or the Pal's computer changes, the sidebar dot says whether your message is waiting, being read or not delivered, and an offline computer says that chatting works without it. Deleting a Pal names its folder ("Işık's files stay in its folder"), with the path only as a tooltip and behind Copy path. A duplicate name shows only the refusal. A new Pal starts from a model a connected provider actually lists, preferring the composer's current choice. The sidebar's "Opening…" goes as soon as the Pal is on screen.
- 1cd8fb6: The icon rail drops the profile avatar: Settings is now its last item, with the update icon directly above it only while an update is waiting. Check for updates is in Settings, under Updates. Opening or closing a project in a long sidebar no longer narrows and shifts every row or flickers the scrollbar.
- 0edcf84: The Windows installer built by the release workflow now carries the light Pal computer image, so a Pal's computer needs no download. The workflow checks the image's identity before it ships and fails if the image is missing from the installer; a `dry_run` dispatch builds without publishing.
- eb73a8e: Large runtime messages such as images no longer slow the window, because a message is joined once when its line ends instead of searched on every chunk.
- eea6a1a: Settings sections share one header, so the search box no longer jumps between pages. Updates stops claiming a "Last checked" time on a copy that cannot update itself, has one "Check for updates" button, shows an engine that reported it has no signed-in account as "Signed out - sign in to it in a terminal" (with Open terminal) instead of suggesting you are offline, and says whether the update server or the program itself did not answer. About lists the command line bundled with the app and one installed separately, and says which data folders are safe to delete. A narrow window's Changes panel has a "Back to conversation" button, and the first screen shows quiet placeholders instead of "Loading..." beside an empty-list hint.
- 76a16e9: Settings, the terminal and the app's wording read as a person would write them. A project whose folder is gone shows "Folder not found" with Locate folder; folder paths use ~ with the full path on hover and a Copy path action; the voice download shows its progress in MB; an ended terminal says "This terminal has ended." or "The terminal was stopped."; and "turn", "session", "runtime" and "SDK" no longer appear in the interface. Nothing to do on upgrade.
- e613d10: Settings and a few screens read more plainly. Updates found together share one notice instead of stacking; Update from Settings keeps you in Settings with progress on the row and a link to the terminal output; the Updates page no longer offers an automatic-download switch where the app cannot update itself; a separately installed Namzu command line is labelled as such. The "waiting to restart" dialog says what it waits for. Speech before the download is one Download voice button, and About shows versions and your system in plain words with a Copy details button; raw folder paths appear only under Data folders. Settings search finds Turkish capitals (İ, ı), each page has one heading, and the terminal shell row appears only where there is a choice. On a narrow window the Changes panel takes the whole pane instead of squeezing the chat, the project chips sit flat on the composer's edges, and times follow your system's clock style everywhere.
- d87593e: Archived conversations now live in the sidebar's Recents section instead of a row at the bottom and a dialog. A quiet archive button at the right of the Recents heading switches the list, in place, to the archived conversations of every project and back; each archived row has a Restore icon. The command palette's "Archived conversations" and the conversation details menu switch the same view, and the toast after archiving says where to find the conversation.
- f5be70b: The sidebar no longer shifts after it first appears. Projects stay in their saved order while they connect, the Pals, projects, open project's conversations, Recents and folded sections are on the first frame as you left them (also after a reload and when you come back from Settings), conversations that load later never push rows you can already see, and nothing slides because data arrived.
- b98713e: The sidebar no longer puts a "Pals" heading above one to three Pals: the Pal rows and "Create your first Pal" sit directly under New conversation again, and only a fourth Pal makes a foldable "Pals" group (its folded state is remembered and only applies while the group exists). Recents is a plain heading again and no longer folds; a "recents" value saved by an earlier build is ignored. Projects still folds.
- bf993cf: On a Recents row the Pin and Archive buttons no longer sit on top of the project name: on hover the name steps aside, the row's text fades out before the first button whatever the row's width, and each button's tooltip opens beside the row instead of over the rows above and below it. Rows with no hover buttons look as before.
- 6329ab6: On a sidebar row, the close, pin and archive glyph shown on hover now sits exactly where the status dot it replaces sits, and the title's letters are centred with them. Before, the glyph was 6px nearer the middle of the row than the dot, and on Windows the title's letters sat almost 2px below the row's middle, so the glyph looked high next to them.
- dc4ae4d: The Pals, Projects and Recents headings in the sidebar now fold and unfold at any count, not only when there are more than three Pals. Folding hides the list without closing tabs or changing the open conversation, a small dot on a folded heading says when a Pal has a new message or a conversation is waiting, and the choice is remembered after a restart.
- 5a7ee46: Sidebar, tabs, projects and the folder-trust dialog read more plainly. A project's menu has "Rename project…", which changes the name Namzu shows and never the folder; a project whose folder is empty offers starters that fit it; a conversation without a project shows an "Add new project" row; a notice on a page with no composer no longer covers that page's button; a tab whose folder is missing keeps its conversation title and Pals offers Retry when its list cannot be read. Tabs keep whole words and hide a tab the strip would cut, an ended terminal is dimmed and closes on Enter or restarts on R, the hover card says where the conversation runs and never covers "Archived conversations", and the trust dialog says in words when a folder's settings turn off the sandbox.
- 6f93df9: Staging an installer without a cached Python archive no longer fails at its last step. Before this fix it downloaded Python, copied it, deleted the download, and then failed trying to measure the deleted file. The release workflow stages that way.
- 0b247f4: After a reply stops on a provider failure (a rate limit, a 5xx, a rejected key), changing the model and sending a message now works. Before, the Send button stayed disabled with no word why, and Try again repeated the reply on the model that had just failed. Sending a new message closes the stopped reply (the same durable close as Continue without this reply) and runs on the model you chose; Try again runs on the chosen model and reads "Try again with _model_" when it differs; the transcript keeps "You continued without this reply." under the stopped reply. A reply waiting for your approval is still not closed by sending.

  On a slow machine the first message of a conversation could also leave a raw "SupersededConversationSettingsError" banner and a model button that read "Not available"; the list is now read again once the model change is done.

  The browser's own harmless "ResizeObserver loop" note is no longer recorded as a renderer failure in the desktop log.

- 1f6472b: Trusting a folder no longer sometimes leaves the window on "Make this your workspace" with the folder already trusted, and other open windows now see the folder as trusted too. The archive button next to Recents is found again on the next start after archiving in a folder you had just trusted.

  A folder that is listed but not trusted no longer keeps the remembered archive count from updating.

- d79245a: Failed replies no longer show a provider's raw JSON in Details: an Anthropic, OpenAI or Google error body is read into "Status · Provider said · Type" (with the request ID on its own line), and an unknown body becomes a short plain excerpt. The window's error alert (for example "too small to split") is now a row above the panes instead of floating over the tab strip, can always be dismissed, and offers "Try again" only when trying again can help. On the computer page the error banner takes its own row instead of covering the page. If you wrote your own checks against the old "(403 {…})" Details line or the absolutely positioned alert, update them.
- fa33e33: The Details of a failed reply read as the same labelled fields for every provider ("Status: 403 · Provider said: “…”"), including OpenAI and Google, which used to show a bracketed form. An older host's "This connection cannot close paused turns." is shown as one plain sentence.
- a4e8201: Errors in Namzu Desktop read as one plain sentence with a next step, and the original text sits behind Details. A model or engine list that a change of model overtook is read again instead of showing "The conversation settings changed while loading" and leaving the model button on "Not available". Choosing a folder that no longer exists says "That folder no longer exists. Choose another folder." and opens no blank tab. A restored tab of a project whose folder is gone shows that project's own page (its name, Locate folder, Remove project) and no banner. Attachment errors name the file and the limit ("“big.txt” is 6 MB. Choose a file under 3 MB.") and every size is written as "12 KB" or "1.2 MB", never KiB or MiB. A Pal that was created but could not open says so with Retry and Details, and no longer shows the welcome that asks for a name.
- 023224a: A failed OpenAI or Google request now reaches the host with the provider's own type, code, parameter and request ID, as an Anthropic failure already did, so Details read "Status: 403 · Provider said: “…” · Type: invalid*request_error · Code: model_not_found" with "Request ID: …" on its own line. The error's `detail` for a vendor SDK error whose message is only a sentence is now a JSON body of those fields (`{"error":{"message","type","code","param"},"request_id"}`) instead of the bare sentence; read `providerCode` or the `Details` of a host rather than matching the sentence text. The Google driver now reads its refusal body and request-ID header. The vendor project line in Details reads "Project: proj*…".
- c3ed2b8: The status under a Pal's name in the right panel ("Ready to chat", "Paused") is the Pause action again: hover it, or reach it with the keyboard, and the same spot reads "Pause Kiro" (or "Resume Kiro" when paused). The visible outlined Pause button is gone, and the text does not move or change size between the two.
- 4367498: Setting up a Pal computer on Windows now names the step Windows is actually working on. While Windows asks for permission and turns Windows features on, the row reads "Turning on Windows features…" instead of "Installing Linux support…"; the next step is shown only once the elevated script reaches it. `runWslcSetup` announces just the first elevated step before the elevated call and reports every elevated step, in order, when the call ends, so a progress listener sees each step start and finish once.

  A setup step that Windows could not finish now has a Details line that says which step stopped and with which exit code ("Turning on Windows features stopped with exit code 1."), or that it did not finish when Windows gave no code, instead of repeating the main sentence. The `detail` text of a `failed` result from an elevated step changes accordingly; match on `code`, `step` and `exitCode` rather than on the text.

  Namzu Desktop no longer says the same thing twice. A failed setup, a setup that needs an administrator and a setup waiting for a restart are toasted only when the Pal computer row is not on screen saying it already.

- f74677f: Provider failures and key checks in the desktop app read in plain words. A model the account cannot use no longer blames the key, and an account out of credit, a timeout, a missing model and an oversized message each say what happened. The CLI host's `namzu/providers/test` can now answer an unchecked key with a `cause` (`quota`, `busy`, `down`, `no-answer`); callers that ignore it behave as before. The model list's failure sentences name the provider, and the signed-out Codex message now reads "Codex needs you to sign in with its own account."
- f55f385: The conversation tab strip no longer shows an empty band before the first tab when it overflows. Tabs now share the width down to 136 px, then whole tabs move to "Show all tabs"; the tab in front always stays visible and spare width sits after the last tab.
- bebe135: A tool result can now say what the call did as typed fields, so a host builds what a person sees from fields and not from the model's text. Nothing you already send or receive changes shape, the text the model reads is unchanged, and no code needs to change to upgrade.

  New and optional: `ToolResult.facts`, a closed union (`ToolFacts`) of a command's exit code and its stdout and stderr as head-and-tail windows (`ToolTextWindow`) or a note that the output was binary, a read's path and size, a search's and a listing's counts, whether a write created, updated or left a file, and the kind of a failure (`ToolFailureReason`). The built-in `bash`, `read`, `grep`, `glob`, `edit` and `write` tools set it, `tool_completed` and the ACP `tool_call` update carry it, a generic `ToolCallView` may carry `facts` for what the call is about, and `admitToolFacts` reads a saved one back. A call refused without running, an unknown tool and a thrown filesystem error also carry a `failure` fact. `execHostShell` additionally returns `stdoutBytes` and `stderrBytes`. A post-tool hook that replaces the output also drops `facts`, so a redaction is never undone.

  If you build a view of tool output yourself, read these fields instead of the `STDOUT:` and `STDERR:` labels, the "Found 2 match(es)" and "1 replacement(s)" sentences and the notes about withheld credentials or shortened output, which are the model's interface and are not stable text to parse.

  The Desktop app now words every tool row from those fields (Read a.ts, Searched for export, Ran npm test · failed (exit 3), Couldn't read missing.txt: file not found), draws a command's colours, folds long output to its first and last lines with Show more, says "Binary output, 3 KB" instead of printing the bytes, counts a finished edit in the reply's changes card, shows paths in approvals relative to the project, and leaves "0s" off work that took under a second. The CLI host restores a saved conversation's `facts` (without a command's output) so a reopened row reads the same.
