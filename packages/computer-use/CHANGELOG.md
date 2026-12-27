# @namzu/computer-use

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
