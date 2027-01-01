# @namzu/computer-use

## 5.5.0

### Minor Changes

- 07d3314: On macOS, a program that carries the screen control helper already built can name it in `NAMZU_MAC_HELPER` (exported as `MAC_HELPER_APP_ENV`). It is then used as it is: nothing is compiled or signed on the person's Mac, so no Command Line Tools are needed. Without the variable the helper is built from source as before.
- 07d3314: On macOS, `readMacHelperPermissions` says `olderHelper: true` when a permission is missing and a screen control helper compiled on this Mac is there beside the one named in `NAMZU_MAC_HELPER`: its row in System Settings can be on and does not count for the carried one, so it has to be removed first. A carried helper that is still running from another copy of the app is no longer taken for this one, which ended in "the running macOS helper is not the prepared app".

## 5.4.1

### Patch Changes

- bc2ef21: On Windows, input that may have arrived only in part or elsewhere is now reported as interrupted: the person used the mouse or keyboard while it was sent, the driver ended with an error it does not classify, or it says it sent only part. The action fails with the same words and nothing planned after it is sent, so a following Enter no longer submits it. A box or a list filled by keyboard that the person reached into fails too, also where the driver does not say which control has the focus, and another route is offered only where the list is known not to have changed. Text an edit control is read to hold stays reported, and does not let the batch go on after the person's input. A scroll sent in parts stops at the first part that does not go out or goes out in part, and no longer answers that nothing was sent when an earlier part was.
- bc2ef21: An input that went out and could not be read back no longer carries advice to look again or to send it again: the window-did-not-change judgement, the driver's recommended next send, and the "look at the window" endings are gone, and nothing is said of the screen having been used when the window and pointer were put back. Read-back facts, the note that a person used the mouse or keyboard, a window that was not put back, and the answers for input that was refused or lost are unchanged.

## 5.4.0

### Minor Changes

- 8183a44: On Windows, Computer Use now knows a password field by the system's own mark instead of by words in its name, and neither types nor presses into one. A press on it, or a key that would write into it, is answered "not delivered"; a text with a Tab or a new line in it is checked again before each part. Tab, Shift+Tab, Escape and the keys that move about still pass. Where the window that would take the keys cannot be read, or a running host does not list the windows, nothing is sent. A window with more controls than one read lists is still answered for. A field that takes writing and does not say whether it takes a password is treated as one.

  Package users: `A11yNode` has a new `secure` field, and the native helper's snapshot nodes carry it. A Windows read that is cut short by `maxNodes` or `maxDepth` now also lists, past the limit, a control that has the keyboard or is a password field.

### Patch Changes

- 8183a44: On Linux with the accessibility service, Computer Use no longer types or presses into a password field on a screen picture either: before a key or a press, the focused control and the control under the pointer are read, and a password field is answered "not delivered". Where the service does not answer, nothing is sent. A program that does not speak to the service is not protected: where no window reports being in front, input is sent as before. In a window too large to read to its end, the window is asked what is at the point, and where it cannot say, or does not say where it is, nothing is pressed; text is typed there only when the control with the keyboard was read. Under Wayland, where a window does not say where it is, a press is also held back while the window in front shows a password field; its other controls can still be used by ref. Without the accessibility service nothing changes.

## 5.3.0

### Minor Changes

- f0c3d3b: Choosing a file in an Open or Save window on a Mac is now kept as a step, "chose a file", with neither its path nor the window's words. It was missing from the step trail and from "What I did", and in the computer bar a task that had done only that could be taken for one that had done nothing yet, and be run again.

  `TrailRecorder` has a new method, `filePick`, which the host calls for this.

- f0c3d3b: `createMacScreenAreaReader` takes `builtOnly: true`: it then returns a reader only where the Mac helper is already built, and never starts a build.
- f0c3d3b: On a Mac you can also hold a key to speak into any application. Choose it under Settings, Voice, "Hold to dictate" (off until you choose): Right Command, Right Option, Right Control, Right Shift or Fn. Hold it, talk and let go. Tap it twice to keep talking, then press it once to end. Another key pressed while you hold it cancels, so shortcuts that use that key keep working. The keyboard is watched only while a key is chosen, with the Accessibility permission of Namzu Computer Use; no Input Monitoring is asked for, and of other keys it is read only that one went down, never which. While a password field holds the keyboard, macOS hides keys and nothing starts.

  `@namzu/computer-use` adds `watchMacHoldKey`, `MAC_HOLD_KEYS` and the type `MacHoldKey`. The Mac helper is rebuilt on its next use.

- f0c3d3b: The computer is muted while you speak into the app you are in, and its sound comes back when you stop, cancel or quit, also where the app or its helper is killed. Sound you change meanwhile stays as you set it, and an output that offers no control is left alone. "Mute other sound while dictating", on by default and shown once a key for speaking into other apps is chosen, turns it off. With "Voice sounds" on, such a take now also starts and ends with a short sound.

  `DictationHelper` of `@namzu/computer-use` has two new optional calls, `quietSound` and `restoreSound`. The Mac helper is rebuilt for them on its next start, and the native Windows helper reports `sound` among its capabilities.

- f0c3d3b: On a Mac you can now speak into any application. Set a key under Settings, Voice, "Dictate anywhere" (none is set), press it, talk, and press it again: what you said is typed at the caret of the app you are in, and into Namzu's own fields. A small pill at the bottom of the screen shows that it listens; it never takes the keyboard. Escape cancels. Return and Tab are never pressed and nothing is sent. Nothing is listened for in a password field. In a terminal, a remote desktop or an app that computer use may not work in, where you moved elsewhere meanwhile, or without Accessibility for Namzu Computer Use, the words go to the clipboard instead and the pill says so. Speech is recognised on the computer with the local voice model; a take ends by itself after two minutes.

  `@namzu/computer-use` adds `createMacDictationHelper` with the types `MacDictationHelper`, `MacDictationTarget` and `MacDictationPlace`, and the Mac helper's `liveText` accepts a `dictation` token that types only into the field it names. The Mac helper is rebuilt on its next use.

- f0c3d3b: Speaking into any application now works on Windows too. Under Settings, Voice, set a key for "Dictate anywhere" (press it, talk, press it again), or choose a key for "Hold to dictate": Right Ctrl or Right Shift (both off until you choose). Hold it, talk and let go; tap it twice to keep talking, then press it once to end. Another key pressed while you hold it cancels; a mouse click does not. The words are typed at the caret of the app you are in, never with Return or Tab, and nothing is sent. Nothing is listened for in a password field, in a field Windows will not describe, or in one that takes writing and does not say whether it is a password field. In a terminal or console window, in a code editor where Windows does not name the control that has the keyboard, in a remote desktop or in an app that computer use may not work in, where you moved elsewhere meanwhile, or in a program that runs as administrator, the words go to the clipboard instead and the pill says so. Windows may ask about Filter Keys when Right Shift is held for eight seconds.

  What is watched, and when: while a held key is chosen, the native helper reads the state of that one key many times a second, with no keyboard hook. Only while that key is down it also reads whether another key is down, so that a shortcut such as Right Ctrl+C is left alone; which key it was is neither kept nor sent. Before typing it asks whether any key or mouse button is still down (yes or no, nothing more). While your words are being typed it counts your keyboard events (never which keys) and looks at the mouse buttons and modifier keys, and stops as soon as you use them. Before you speak and while it types, it asks Windows which window and control have the keyboard, whether it is a password field, and reads at most the two characters before the caret. Asking a browser or an Electron app this turns on its accessibility support.

  `@namzu/computer-use` adds `createWindowsDictationHelper`, `watchWindowsHoldKey`, `WINDOWS_HOLD_KEYS` with the type `WindowsHoldKey`, and the types `DictationHelper`, `DictationTarget`, `DictationPlace` and `DictationTypeRequest`, which the Mac helper satisfies as well. The native Windows helper gains the `dictation.*` and `hold.*` operations and the `dictation` and `hold` capabilities; an older helper does not offer them.

## 5.2.0

### Minor Changes

- 673c8c5: On macOS 27 and later, the permission that was called "Accessibility" is named "Device Control and
  Data Access" everywhere Namzu names it: the Mac permissions card, the Computer Use bar, voice and
  draft refusals, and the terminal. Older systems read as before. `@namzu/computer-use` exports
  `macAccessibilityName()` for the name this Mac uses.
- 673c8c5: `SubprocessComputerUseHost.liveInput` takes a new input kind, `describe`, with
  an optional point. Nothing is sent: the outcome's new `about` field names the
  app, window, control and, where there is a dialog, its sentence and default
  button. The type is exported as `LiveTargetAbout`. macOS only; elsewhere the
  request is refused as unavailable. The Mac helper is rebuilt on first use.

### Patch Changes

- 673c8c5: A picture that computer use takes only to check the screen before or after an action is no longer listed as a look of its own in the record of what was done.
- 673c8c5: On a Mac without the helper app, typed text now pauses a tenth of a second after its first and its last line break before it looks for a password field, so that a form which moves to one on Return has time to do so. Nothing more of the text is typed there. A long run of text with many tabs or line breaks, such as a table, is also given more time, so that it is not cut off partway.
- 673c8c5: On macOS, a mouse button the helper is holding is now lifted even if the helper crashes or is
  force-quit: a small second process of the helper waits for it to end and releases the button where
  it went down, so nothing is dropped. Locking the screen or putting the Mac to sleep also ends a drag
  that is under way, with nothing dropped.
- 673c8c5: On macOS, text typed with no window named now stops when another app takes the keyboard between two characters, and a space is not sent once the keyboard has moved onto a button. A drag in a window does not let go on a password field that came under it on the way: its button comes up where it started, and a drag that did not go out whole is reported as not sent or as partway. Without the helper, text cut short at a password field now ends the batch. When the helper does not answer after a click, a drag, a key or typed text was asked for, the result now says the input may have been sent, instead of failing as if nothing had happened.

  After a press on a control by ref, `computer_use` waits for and returns the window that control is in, also when another window was read in between. After `ui_do`, a later step that names a control looks in the window the press went to.

- 673c8c5: On macOS, text a computer-use task types now goes out one key per character, with the key code and
  modifiers the selected keyboard layout has for it, so apps that wait for real key presses receive
  it. A tab is a press of Tab. A line break typed into a window is Shift+Return, so a chat box takes
  a new line and does not send. A character the layout has no key for is sent as text, as before.
- 673c8c5: Picking a file in a Mac open or save panel no longer takes a field or an entry for the one it wants because of text that merely stands beside it: only the name the application itself gives counts.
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
- 673c8c5: A password field is no longer pressed. On a Mac, a press by reference, a click or a drag that lands on one is not sent, and the model is told that it is a password field and that the person does this step. Where the Mac accessibility helper is not available, no key or text is sent while a password field has the keyboard, and a click on one is looked for first, which adds a short moment to each click there. A press on a control the application marks as a password field is refused on every system. Focusing such a field still works, so that the person can type into it.
- 673c8c5: On a Mac, the screen helper now looks for a password field again at the moment it types, presses a key or sets a value, not only when the step was planned. A field that got the keyboard in between takes nothing: the answer says nothing was typed, or that only part of the text went out. Tab, Escape and the arrow, home, end and page keys still go.

  A press of a control in a window behind that the app does not answer in time is now reported as possibly done, not as done.

- 673c8c5: A switch or check box is no longer pressed back by mistake. A step that toggles one can say how it should stand (`value` "on" or "off"): it is read right before the press, and nothing is sent when it already stands that way. A switch that changes slowly is now read for about a second after the press, without pressing again, so the result says how it ended up. `UiSnapshotOptions` gains `offStates`, which asks a host to mark a switch that is off as `unchecked`.
- 673c8c5: The record of what was done on the computer now names a password field only as "a secret field" when the system marks it as one, whatever the field is called. Until now that depended on its role or name containing an English word.
- 673c8c5: Live screen voice on a Mac presses nothing into a password field. A click, a double click, a held button, a drag and a press by name are refused where a password field is at the point, also where the control found there only stands inside one. A drag does not let go on a password field: its button comes up where it went down. Where macOS does not answer the question about the point, the press goes out as before.

## 5.1.0

### Minor Changes

- c917475: On macOS, `computer_use` now lists windows that are minimized or on another desktop, marked as such, and they can be named: `focus_window` takes a minimized window out of the Dock or goes to its desktop when the model asks for that window. Nothing else brings them forward. A window on another desktop cannot be reached while its application also has a window on this one; `focus_window` then says it did not come forward and moves nothing. New host method `listAwayWindows`, capability `awayWindows`, `WindowInfo.otherDesktop` and `A11yWindow.otherDesktop`. A window without a title is listed only when it is minimized, and seeing window titles needs Screen Recording.
- c917475: On a Mac, a text field an app leaves unnamed is now named in UI snapshots by the text the app says titles it, or else by a short text standing right before it or right above it. Where the place leaves any doubt it stays unnamed. A name taken from the text beside a field is marked `nameInferred` and nothing is allowed, asked or refused on its words.
- c917475: The model can choose a file in an Open or Save window by its path, in one step: `computer_use` offers `pick_file {path, window_id}` where the host can (`uiPickFile`, capability `filePanel`; macOS today). It works in a batch, waiting briefly for the window a step before it opens. Through `uiPickFile` the macOS picker takes only a panel it knows by its identifiers, keeps to it, opens a folder's own contents and never a same-named file beside the folder, and presses nothing when a field does not read back the path or the window cannot be read. The result (`UiPickFileResult`) says when there was no panel (`noPanel`), and is otherwise reported as sent, not verified.
- c917475: On a Mac, a control that is scrolled out of sight can now be brought into view: UI snapshots offer `scroll_into_view` on it. The app's own scroll action is used where it has one, else the scroll bars around the control are set. The person's pointer does not move.
- c917475: After an action, computer use now waits for a slow screen instead of looking half a second in. A window that changed and went quiet, or did not change, is answered as fast as before. One that is still changing when the half second ends gets up to two seconds in all, on macOS and Windows; on a Mac so does one whose app stopped answering or whose web page started loading. When the window had still not come to rest, the result says so rather than that the screen did not change. A host's `settle` receives the ceiling as `maxMs` and may answer with `unfinished`; a host that ignores both behaves as before. Linux keeps the fixed wait.
- c917475: On a Mac, after `type_text` the text field that has the keyboard is read back and the result says whether the typed words stand in it, that it does not show them, or that this cannot be known (a password field is never read). Nothing is typed again by itself.

### Patch Changes

- c917475: On a Mac, text with a space in it is no longer typed while a button, checkbox or menu holds the keyboard, where the space would press it: nothing is typed and the result says to click in the field first. Keys and text are also no longer sent while a permission or password question of macOS has the keyboard; only the person can answer it.
- c917475: On a Mac, a press that an app answers late (for example because it opened a dialog) is now reported as possibly done, not as "nothing was sent, safe to try again". Nothing else is pressed after it in the same call, and the rest of a batch does not run; that now holds for a click of unsure delivery too. The same holds for toggles, steppers and set values, and when the screen helper does not answer in time after an action was asked of it. What is looked at afterwards is the window that was worked in, not the whole display.
- c917475: `computer_use` can act on a control it has not read yet. A new action, `ui_named {role, name, action, value, commits}`, names a control by its role and whole name; it is looked up on the screen when the step runs, with a short wait for it to appear, so one batch can open a menu, choose, fill in a dialog and press. Two controls that fit, or none, stop the batch and say so. A step the model marks as sending, deleting or paying is not run on a control it has not been shown, and a press that answers a dialog holding only words and buttons is not run before the model has been shown what the dialog says; after such a named press, ENTER is held back the same way.

  `set_value` on a drop-down list now chooses the entry with that name in one step: it opens the list, presses the entry and reads the choice back. On macOS, sheets and dialog windows carry the `modal` state.

## 5.0.0

### Major Changes

- ca41a3d: **What breaks, on macOS:** `type_text` and `key` for the screen now go through the Namzu helper app instead of AppleScript. The helper needs its own Accessibility permission, and it has a new name and bundle id, so macOS has not given it that permission yet. Until it has, typing and keys do not work; macOS may ask for Screen Recording again too.

  **What to do:** allow "Namzu Computer Use" in System Settings, Privacy & Security, Accessibility. To type through AppleScript as before, create the host with `a11y: false` or set `NAMZU_COMPUTER_USE_A11Y=off`; that also turns off the helper's window list, window capture, control tree and scrolling. Where the helper cannot be built, AppleScript is used as before.

  Stopping now also reaches input that is already going out. A stopped reply stops the text, key, scroll, click or drag the helper is sending, and the result says how many characters went out instead of letting the rest arrive. Text and keys sent by the helper are reported as delivered but not confirmed. Where there is no helper, the AppleScript or `cliclick` program is ended when the call is stopped. `SpawnOptions` takes an optional `signal`.

- ca41a3d: **What breaks:** computer use now refuses input it allowed before.

  - It clicks but does not type in VS Code Insiders and OSS, Kiro, Trae, Antigravity, RustRover, MacVim, Neovide, Zed Preview, Script Editor, Automator, Shortcuts, regedit and AutoHotkey, and it never types into cmux or Rio. Dia, Comet, ChatGPT Atlas, Orion, SigmaOS and Zen are treated as browsers, so they follow the Browser windows setting. Use the file and shell tools for what was typed there before.
  - On Windows without the computer driver, the window in front is now read before typing: nothing is typed into a terminal or an editor there, and typing is refused when that window, or the program it belongs to, cannot be read (keys that only move a page still go to a browser that may only be looked at). With the PowerShell backend each click or keystroke takes about a second longer. A `ComputerUseHost` of your own that sets the new `capabilities.frontWindow` gets the same refusals, so its `listWindows` has to name the application in front.
  - A control named by reference is checked even when its window was never listed, and is not acted on when its application cannot be told. On a host that lists no windows, its `ui_snapshot` has to name the application.

  A drag is now checked at both of its ends. With a Denied apps list, a click or drag that follows another step in the same batch is judged again by the window then under it. On a Mac set to another language, an app whose name the system translates is also judged by its file name (with a newly built Mac helper).

  Live voice with Full access has its own, wider rule: it types in Script Editor, Automator and Shortcuts, and in the editor part of VS Code Insiders, Code OSS, Kiro, Trae and Antigravity as it does in VS Code, never in their terminal.

  New in `@namzu/sdk`: `WindowInfo.bundleName` and `ComputerUseCapabilities.frontWindow`.

### Minor Changes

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

- ca41a3d: New, for macOS: live input, the input of a voice session that works the screen outside a model turn. All of it is new; code that does not use it keeps working.

  - `SubprocessComputerUseHost.liveInput(input, signal, cancel?)` sends one key, hotkey, text, click, scroll, move, hold, release or drag (`LiveInput`, `LiveInputOutcome`). A click, drag or held button in an ordinary window of an app behind first brings that app and window to the front, as your own click would, except with command held and for a right or control click. `refuseApp` decides which apps take it. A `refused` outcome sent nothing, though the app may already have come to the front; `uncertain` may have. A refusal can name its `check`, and text that stopped partway says how many characters went out (`typed`) and which check stopped it (`cause`).
  - A text's time limit only says by when typing has to start; a request that is typing has 12 seconds to finish. It goes on when the focused field changes within the same window, and stops for a password field, another window or the person's own input.
  - With the host's `allowed()` reader answering false, `liveInput` and `pressLiveSurface` send nothing and answer `refused` with cause `unavailable`, and `pressApplicationIcon` presses nothing. What is already held is still let go.
  - Also on the host: `liveEscapes` (Escape presses and, by count only, the person's own input), `forgetLiveTargets()`, `pressLiveSurface` (menu bar, Dock, menus, system panels), `pressApplicationIcon`, `bindWindow` and `noteAnswer()` (call it when a person answers your own approval prompt during `duringInterventionPrompt`).
  - Host options: `onIntervention`, `verifyForegroundPointer` (with it, a `scroll` for no window answers `not_delivered`), `continuousWindowCapture`, `reserveWindowCapture`, `liveVisualTarget`, `liveDraftTarget`, `previewWindowTarget` and `previewApplicationIcon`. `QuietTarget` has an optional `requested` field.
  - Exports: `LiveButton`, `LiveModifier`, `LiveHotkey`, `LIVE_HOTKEYS`, `LiveHeld`, `LiveSurfacePress`, `LiveTextWindow`, `liveTextWindowShape`, `LivePersonActivity`, `LivePersonCount`, `LivePersonKeys`, `LiveKeySent`, `liveDragShape`, `LIVE_DRAG_MAX_POINTS`, `LIVE_DRAG_MAX_LEG_MS`, `LIVE_DRAG_MAX_TOTAL_MS`, `LIVE_DRAG_STOPS`, `holdMacDock`.
  - Drafts in a text field: `focusMacDraftAtPoint`, `readMacDraftBoundary`, `prepareMacTerminalDraft`, `prepareMacClearDraft`, `DRAFT_CHECKS`. After `draft_press_unconfirmed` the press may have happened, so send nothing more; `draft_owner_mismatch` means another app is at the point and nothing was pressed. `A11yError` has an optional `check`.

  Also on macOS, for the computer tool: the `key` action takes `f13` to `f20` and `help`; a drag ends where it started if you press a key, a mouse button or the wheel, or press Escape; and a click or drag that could not go out whole fails (`input_not_sent`, `input_partial`) instead of reporting success. Live input needs the Mac helper of this release: rebuild one you sign yourself.

- ca41a3d: On macOS, with the Namzu helper present, typing now stops when its target changes instead of going on into whatever took the keyboard. This holds for every `type_text` the helper sends, also outside live voice: it notes the window and focused field at the start, and stops before the next characters if either changes, if you press Escape, or if you click or scroll in that app. Typing into a named window also stops if you type in that app, and your work in other apps does not stop it. Text for no named window also stops when another app comes to the front. A tab or a return in the text may move the focus, so the target is read again after one. The result says why typing stopped and how many characters went out.
- ca41a3d: The Denied apps list is kept in more places. A screen recording (Windows) keeps no picture while a listed app is on the recorded display, and nothing done in that app. While the list cannot be read it keeps no picture and nothing you say, point at or type. It goes on by itself once the list can be read, and the review says why it paused. The list counts for the project the recording was started from and the project of the conversation in front. Without a trusted project, a recording keeps nothing when your own or the computer's settings name a Denied apps list.

  `@namzu/cli` answers `namzu/computer/denied-apps` with the list alone, and `@namzu/computer-use` exports `createNativeScreenAreaReader`, which reads where the windows are through the Windows helper.

- ca41a3d: **What breaks:** with a non-empty Denied apps list, a picture of the whole display is now refused, with the reason, when the computer cannot say where its windows are. A `ComputerUseHost` of your own has to implement `listScreenAreas` or `listWindows` to keep taking such pictures.

  Applications on your Denied apps list are now kept out of pictures and shared screens, not only out of clicks and typing. Their windows are black in pictures of the display, no picture is taken of their windows, and the activity record keeps no screenshot while the list is not empty. In Desktop a shared screen is sent as black while one of them shows on it, and the Computer Use bar says why. Changes to the list apply without a restart. With an empty list nothing changes.

  On Linux under Wayland the whole picture is black while a listed application has a window that is not minimised. A newly built Mac helper also covers menus, floating panels and tooltips.

  New: `WindowCaptureOptions.record`, a fourth argument of `ComputerUseHost.freshWindowFrame`, the optional `ComputerUseHost.listScreenAreas`, `ScreenArea` (with `bundleName`), `UiSnapshot.bundleName`, `deniedScreenAreas`, `record: false` on the `screenshot` action, and `createMacScreenAreaReader` in `@namzu/computer-use`.

- ca41a3d: Screen control can use a second display on macOS and Windows. A screenshot names the display it shows and lists the others; asking for one by name shows it, and clicks, drags, scrolling and zoom then land on that display until another one is named. With one display nothing changes. Linux screenshots already showed every monitor.

  For host authors (`@namzu/sdk`, all additive): `ComputerUseCapabilities.displays`, `ComputerUseHost.listDisplays()`, `DisplayInfo.name`, an optional `display` on screenshot and pointer actions, and a third `display` argument on `captureRegion`.

  On Windows the default driver shows the primary display only, so the others are shown and clicked by the native helper, or by PowerShell without one. The x64 Desktop installer carries the helper. The npm packages do not, so there it is PowerShell unless you point Namzu at a helper yourself; the list of displays is read once, behind the start of screen control. A helper is downloaded only where a release pins one. With the pinned driver the list is refreshed in the background, so a display plugged in during a session may be named one screenshot later. On macOS, making another display the primary one during a session no longer leaves clicks on the old display's scale. The Mac helper now tells its connections about every change of the displays; it has to be rebuilt to give displays their own names and to announce changes; an older one lists them as "Display 1", "Display 2" and keeps the list it first gave until a picture no longer fits it.

- ca41a3d: On macOS, Computer use can now show which permissions Namzu Computer Use still needs. Open the relevant System Settings pane and drag the helper there, or show it in Finder. You choose whether to grant each permission.

  The new `readMacHelperPermissions()` function prepares the local helper and returns its application path and the current Accessibility and Screen Recording permissions. Checking does not request access or capture the screen.

- ca41a3d: On macOS, text and keys for a window are no longer sent while the app's keyboard is in another of its windows; they are reported as not sent. Text with a tab or return stops if the app or window changes after it.
- ca41a3d: `readMacSystemShortcuts` says, for each shortcut you name, whether the person's macOS settings already use those keys, so that an app can leave them alone instead of registering over them. It reads through the Mac helper, builds nothing and asks for no access, and answers `undefined` when the helper is not built yet. It cannot tell which keys another app holds.
- ca41a3d: Typing that stops partway now ends the `computer_use` batch, so a following Return or click does not run in whatever has the keyboard by then. Hosts can say so with the new optional `interrupted` flag on `WindowInputResult` and on an `ok` `ComputerUseResult`. A host can also implement the new optional `ComputerUseHost.readForCheck`: the tool wraps the reads it makes only for its own checks in it, so they do not count as a look at the screen. On macOS, a key planned before the person clicked or typed elsewhere is no longer sent just because such a check ran in between.
- ca41a3d: Hosts can opt into `requireFocusedWindow` to check a target window before each input step, including inside a batch. Hosts that omit the option keep their existing delivery behavior.

  Set `TurnConfig.computerCommandPrefix` (new; a fresh `@cu-` prefix with 8 to 32 hex digits for each turn) on a turn that should act once: when only `computer_use` is offered, the step ends as soon as one complete command has arrived, without waiting for the rest of the model's reply. The call is validated and reviewed as usual, and token counts not yet reported are estimated.

  On hosts with window controls and window capture, `requireFocusedWindow` also offers `focus_window_by_title`. Pass the app name and document title to focus a uniquely matching window. Ambiguous and minimized targets are refused. With post-action screenshots enabled, use the returned window image for the next step.

  On macOS, the native computer host can report delivered pointer actions in desktop points through `onPointer`. The callback follows the screen signal setting and carries no typed text or image data.

  The macOS helper skips reactivating a window when Accessibility confirms the exact window already has focus. Foreground keyboard input stops if a previously focused window lost focus or the helper reports a different target.

### Patch Changes

- ca41a3d: On macOS, typing or a key that has to bring its window to the front (`delivery_mode: "foreground"`) now waits until you have been still for a moment, whatever app you are in, not only while you are away from the target. When it is out, the app you were in comes back to the front, unless you have chosen another app or used the computer in the meantime. `focus_window` still leaves the window in front, and "Use my keyboard and mouse: Never" still refuses it.
- ca41a3d: On macOS, the computer tool reaches message boxes nested more deeply and captures a window at its own display scale. Protected fields no longer expose their values or accept direct writes. With `requireFocusedWindow`, a batch stops after `type_text` or `set_value` when a click, invoke or Return follows: check the draft first and send it in a separate call.
- ca41a3d: Text no longer goes into a password field by the ways the host types for the caller. On Windows, choosing in a
  list by keyboard stops when a password field or another text box holds the focus, and filling a text box stops
  when the box is gone and something else holds it. A classic password box takes no text by window message. A
  large window's outline lists the control in focus wherever it is, so the caller can judge it. On macOS, typed
  text stops at a tab or a return that moves the keyboard into a password field.

## 4.14.0

### Minor Changes

- a7a37dc: On Linux with an X11 display, computer use no longer needs the `maim` program to take screenshots. The driver now reads the screen over the X protocol itself (honouring `DISPLAY` and `XAUTHORITY`) and uses `maim` only when you ask for it. `xdotool` is still needed for mouse and keyboard input.

## 4.13.2

### Patch Changes

- dad08bf: Describes Namzu as an agent engine. Package descriptions, keywords and READMEs now use the same wording, and the terminal app and the SDK tell the model it is an agent engine instead of an AI kernel. Nothing to change in your code.
- f3325f4: Shorter README; documentation moved out of the repository. Links that pointed at documentation pages now point at the repository README. No code or API changes.
- f3325f4: The Windows helper download address and the folder-trust help link point at github.com/bahadirarda/namzu, and the Desktop updater accepts an environment GitHub feed only for `bahadirarda/namzu`. Nothing is downloaded or changed for existing installs.
