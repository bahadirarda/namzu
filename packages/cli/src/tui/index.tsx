/**
 * TUI entry. `launchTui()` renders the React tree and resolves when the
 * user exits. Called by `cli.ts`'s default action (no subcommand).
 */

import { resolve } from 'node:path'
import { onceSized, setOtherWork } from './kept-session.js'
import { resendPictures, setPictureOutput } from './pictures/store.js'
import { picturesSupported } from './pictures/support.js'

import { render } from 'ink'
import React from 'react'

import { canResolveTrustedProject } from '../config/trusted-project-context.js'
import { EXIT_OK, EXIT_USAGE } from '../exit-codes.js'
import { firstFrameDrawn } from '../first-frame.js'
import { primaryProvider, readPreferences } from '../integrations/providers/preferences.js'
import { preloadDriver } from '../integrations/providers/register.js'
import {
	promptHistoryEnabled,
	promptHistorySkipped,
} from '../integrations/sessions/prompt-history.js'
import { holdSessionCheckout } from '../integrations/worktrees/managed.js'
import { takeKeptProgram } from '../keep/program.js'
import { startupMark } from '../startup-record.js'
import { type TerminationSignal, handleTerminationSignals } from '../termination.js'
import { MOUSE_OFF, mouseOn, resolveMouseMode, writeLaunchMouseReset } from '../workspaces/mouse.js'
import {
	type AgentsFocus,
	hostedByHost,
	workspacesFolderSignal,
	workspacesSignal,
} from '../workspaces/signal.js'
import { App, type AppProps } from './App.js'
import { fileCommandUsage } from './command-usage.js'
import { openConsoleInput } from './console-input.js'
import { installEnterSplit, installReplayGuard } from './early-input.js'
import {
	type TuiExitSummary,
	type TuiResumeInvocation,
	formatTuiExitSummary,
} from './exit-summary.js'
import { installFocusReporting } from './focus-reporting.js'
import { type FolderSwitch, folderContext } from './folder-switch.js'
import { armBootCanary, settleEarlierStarts } from './fullscreen/boot-canary.js'
import { fullscreenFromEnv, resolveFullscreen, setScreenModeNow } from './fullscreen/mode.js'
import {
	FULLSCREEN_PANIC_RESET,
	type PointerReport,
	type WheelAt,
	type WheelDirection,
	installMouseWheel,
} from './fullscreen/mouse-wheel.js'
import { fileQueuedHintCount } from './hint-counts.js'
import { installKeypadKeys } from './keypad-keys.js'
import { installTuiLogSink } from './log-pane.js'
import { watchOutputSize } from './output-size-watch.js'
import { askCursorRow } from './paint/cursor-report.js'
import {
	type LivePaint,
	createLivePaint,
	startOnCleanScreen,
	startOnFreshLine,
} from './paint/live-paint.js'
import { installPasteMarkerGuard } from './paste-marker-guard.js'
import { createPointerRegions } from './pointer/regions.js'
import { liveRenderOption } from './render-mode.js'
// GNU screen draws 256 colours: set before the first frame.
import './screen-colors.js'
import { createPersonShell, removePersonShellSnapshot } from './shell-snapshot.js'
import { createSuspend, installSuspendKey } from './suspend.js'
import { terminalFocus } from './terminal-focus.js'
import { installTerminalReplyFilter } from './terminal-reply-filter.js'
import { applyLaunchTheme } from './theme-launch.js'
import { fileTipHistory } from './tip-history.js'
import type { TuiContext } from './types.js'
import { leaveWorkspacesBounded } from './zoom/leave.js'
import { type TerminalProxy, createTerminalProxy } from './zoom/proxy.js'

/** Best effort: whatever is wrong with the file or the package is reported by the session build. */
async function preloadSavedDriver(): Promise<void> {
	try {
		const read = readPreferences()
		if (read.status === 'ok') await preloadDriver(primaryProvider(read.prefs).id)
	} catch {}
}

/** How long leaving may wait for the workspaces screen to hand the terminal back. */
const LEAVE_WORKSPACES_MS = 2000

export async function launchTui(
	ctx: TuiContext,
	options: { readonly resumeCommand?: readonly [string, ...string[]] } = {},
): Promise<typeof EXIT_OK | typeof EXIT_USAGE> {
	let invocation: TuiResumeInvocation = {
		cwd: resolve(ctx.cwd),
		// Where the shell is, whatever folder the session moves to later.
		shellCwd: process.cwd(),
		command: options.resumeCommand,
		...(ctx.palId ? { palId: ctx.palId } : {}),
	}
	/** The one private terminal message a hosted session sends the host that owns it. */
	const tellHost = (signal: string) => process.stdout.write(signal)
	// Ink owns the terminal for the life of this function: it repaints the
	// screen from its own virtual buffer, and any other write to
	// stdout/stderr while it holds the terminal corrupts the frame
	// mid-repaint. The previous fix for that forced the SDK logger's level
	// to `silent` via `configureLogger`, which threw every diagnostic away
	// rather than choosing where it belonged (LOG-05). `installTuiLogSink`
	// buffers instead of writing. A crash flushes that bounded buffer; a clean
	// exit discards it and prints only the concise conversation handoff below.
	// A held session's line to its holder, taken before anything can be started that would inherit it.
	const kept = takeKeptProgram(process.env)
	const logs = installTuiLogSink(ctx.logging)
	// One start of the interactive terminal; the tips' cooldowns count these.
	const tipHistory = fileTipHistory()
	tipHistory.recordLaunch()
	const exit: { summary: TuiExitSummary | null } = { summary: null }
	// The default screen opens clean: the rows on screen move up into the scrollback and the banner
	// starts on the top row, so an earlier run or the shell's output is not stacked under it. The
	// scrollback is kept (never erased); a session run by the workspaces host starts where the host
	// left the cursor, since the host owns that screen. After this nothing clears either
	// (`paint/live-paint.ts` paints only what changed from then on).
	// A killed earlier run may have left the pointer captured; clear that before the first frame.
	writeLaunchMouseReset(process.stdout, hostedByHost(process.env, process.ppid))
	// Fullscreen draws on the alternate screen, so the terminal's own screen and
	// scrollback are left exactly as they were and come back when the app ends.
	const atTerminal = process.stdout.isTTY === true && process.stdin.isTTY === true
	const hostedLaunch = hostedByHost(process.env, process.ppid)
	const envChoice = fullscreenFromEnv(process.env)
	// A fullscreen start that never finished is remembered: the next launch on this machine
	// uses the normal screen (and says so), and two in a row turn fullscreen off here until the
	// next version or `/tui fullscreen`. `NAMZU_FULLSCREEN` is the person's word and skips this.
	let autoOff = false
	if (atTerminal && !hostedLaunch && envChoice === undefined) {
		const earlier = settleEarlierStarts()
		// An explicit `tui.fullscreen: true` in the config is the person's word too.
		autoOff = earlier.autoOff && ctx.tui?.fullscreen !== true
		if (earlier.line !== undefined && autoOff && ctx.tui?.fullscreen !== false)
			process.stderr.write(`${earlier.line}\n`)
	}
	const fullscreen = resolveFullscreen({
		env: process.env,
		...(ctx.tui?.fullscreen !== undefined ? { setting: ctx.tui.fullscreen } : {}),
		interactive: atTerminal,
		hosted: hostedLaunch,
		autoOff,
	})
	setScreenModeNow({
		fullscreen,
		autoOff: autoOff && !fullscreen,
		fromEnv: envChoice !== undefined,
	})
	const bootCanary = fullscreen && envChoice === undefined ? armBootCanary() : undefined
	if (process.stdout.isTTY && !fullscreen) {
		process.stdout.write(
			hostedByHost(process.env, process.ppid)
				? startOnFreshLine(process.stdout.columns ?? 80)
				: startOnCleanScreen(process.stdout.rows ?? 24),
		)
	}
	// The first bytes are on the terminal (the start-up record's `first_byte`).
	startupMark('first_byte')
	// SIGTERM, SIGHUP and SIGINT give the conversation back and leave cleanly
	// (`termination.ts`): the turn's lease is released first, so the next
	// process can /resume or /abandon at once, then the App leaves as `/exit`
	// does, which is what hands the terminal back.
	const termination = handleTerminationSignals(ctx.updates ? { updates: ctx.updates } : {})
	// Under Electron-as-Node on a Windows pseudo-console `process.stdin` is not the console;
	// the console's own input device is (see `console-input.ts`). Elsewhere this is undefined.
	const consoleInput = openConsoleInput()
	// Ink redraws only on the stream's `resize`; on a Windows pseudo-console that event can fail
	// to come, so the size is asked for on a timer there (see `output-size-watch.ts`).
	const stopSizeWatch = watchOutputSize(process.stdout)
	// The colours and motion the config asks for. `auto` asks the terminal for its background first,
	// which needs the real stdin; a Windows console input device is not asked.
	const themeReady = applyLaunchTheme(
		ctx.tui,
		consoleInput === undefined ? { input: process.stdin, output: process.stdout } : undefined,
	)
	if (themeReady) await themeReady
	// Focus reports (`ESC [ I` / `ESC [ O`) are taken off the stream before Ink reads it, and
	// switched on only while raw mode is held (see `focus-reporting.ts`).
	const inputStream = consoleInput?.stream ?? process.stdin
	// A paste marker split across two reads is held until it is whole, innermost so every
	// later filter and Ink see it as the terminal sent it (see `paste-marker-guard.ts`).
	// Innermost, so it sees the bytes the stream itself returns: Ink puts the keys of its first 200 ms
	// back after its keyboard check, and they must not reach the composer twice (see `early-input.ts`).
	const stopReplayGuard = installReplayGuard(inputStream)
	const stopPasteMarkerGuard = installPasteMarkerGuard(inputStream)
	// The terminal's answers to the questions Namzu and Ink ask it (the keyboard check, the background
	// colour) are dropped however late they come, so they are never typed into the message box
	// (see `terminal-reply-filter.ts`).
	const stopTerminalReplyFilter = installTerminalReplyFilter(inputStream)
	// Keypad keys (a code of their own under the kitty protocol) are read as the keys they stand for.
	const stopKeypadKeys = installKeypadKeys(inputStream)
	const stopFocusReporting = installFocusReporting(inputStream, process.stdout, (focused) =>
		terminalFocus.set(focused),
	)
	// Outermost: typed text and the Enter after it that were read together (a busy program reads what
	// queued up in one piece) are handed over as separate keys, so the Enter sends the message and is not
	// typed into it. A bracketed paste stays whole.
	const stopEnterSplit = installEnterSplit(inputStream)
	// A session the workspaces host started has no workspaces screen of its own: its `←` asks the host
	// to leave it (see `workspaces/signal.ts`). Any other session at a terminal on a POSIX system has
	// Ink mounted on a pair of pass-through streams, so the workspaces screen can be put up on demand
	// (see `zoom/`); until then they are the real terminal. The code behind it loads on the first `←`.
	const hosted = hostedByHost(process.env, process.ppid)
	const proxy: TerminalProxy | null =
		!hosted &&
		consoleInput === undefined &&
		process.platform !== 'win32' &&
		process.stdout.isTTY === true &&
		inputStream.isTTY === true
			? createTerminalProxy(process.stdout, inputStream as NodeJS.ReadStream)
			: null
	// With pass-through streams between, pictures still go to the terminal itself.
	if (proxy) setPictureOutput((sequence) => void process.stdout.write(sequence))
	const terminationExit: { current: (() => Promise<void> | void) | null } = { current: null }
	const repaint: { current: (() => void) | null } = { current: null }
	const workspaces: {
		current: Promise<import('./zoom/entry.js').WorkspacesEntry> | null
	} = {
		current: null,
	}
	/** The loaded workspaces screen, for Ctrl+Z, which cannot wait for a promise. */
	let loadedWorkspaces: import('./zoom/entry.js').WorkspacesEntry | undefined
	const workspacesEntry = (): Promise<import('./zoom/entry.js').WorkspacesEntry> => {
		workspaces.current ??= import('./zoom/entry.js').then((m) =>
			m.createWorkspacesEntry({
				proxy: proxy as TerminalProxy,
				realOut: process.stdout,
				env: process.env,
				cwd: process.cwd(),
				entry: process.argv[1] as string,
				prefixSetting: ctx.tui?.workspacesPrefix ?? ctx.tui?.spacesPrefix,
				...(ctx.tui?.mouse !== undefined ? { mouseSetting: ctx.tui.mouse } : {}),
				...(ctx.tui?.copyOnSelect !== undefined ? { copyOnSelect: ctx.tui.copyOnSelect } : {}),
				...(ctx.tui?.workspacesScreen !== undefined
					? { workspacesScreen: ctx.tui.workspacesScreen }
					: {}),
				...(ctx.tui?.backgroundSessions !== undefined
					? { background: ctx.tui.backgroundSessions }
					: {}),
				requestExit: () =>
					terminationExit.current ? terminationExit.current() : instance.unmount(),
				repaint: () => repaint.current?.(),
				// The host's own screen change switched the fullscreen view's screen and pointer off.
				...(fullscreen
					? {
							restoreScreen: `\u001b[?1049h${
								mouseMode === 'off' ? '' : mouseOn(selectable ? 'full' : 'scroll', selectable)
							}`,
						}
					: {}),
			}),
		)
		void workspaces.current.then((entry) => {
			loadedWorkspaces = entry
		})
		return workspaces.current
	}
	const onOpenWorkspaces: ((focus?: AgentsFocus) => Promise<boolean>) | undefined = hosted
		? (focus) => {
				tellHost(workspacesSignal(focus ? `agents-${focus}` : 'zoom-out'))
				return Promise.resolve(true)
			}
		: proxy !== null
			? async (focus) => {
					try {
						return await (await workspacesEntry()).open(focus)
					} catch {
						return false
					}
				}
			: undefined
	// `/new` and `/resume` asked for while a reply runs: another session, this one carrying on.
	// A `/resume` with words waits for the reply: they could name the conversation being answered.
	const onOpenSession: AppProps['onOpenSession'] = hosted
		? (_cwd, picker) => {
				if (picker?.query) return Promise.resolve(false)
				tellHost(workspacesSignal(picker ? 'session-resume' : 'session-new'))
				return Promise.resolve(true)
			}
		: proxy !== null
			? async (cwd, picker) => {
					if (picker?.query) return false
					try {
						return await (await workspacesEntry()).openSession(cwd, picker)
					} catch {
						return false
					}
				}
			: undefined
	const onConfirmExit: (() => Promise<boolean>) | undefined =
		!hosted && proxy !== null
			? async () => {
					try {
						return workspaces.current === null
							? true
							: await (await workspaces.current).confirmExit()
					} catch {
						return true
					}
				}
			: undefined
	// Leaving while the workspaces screen is up: the main screen comes back and the conversation
	// prints its whole history there before Ink unmounts, so the last frame follows it exactly as
	// it does in a plain session. Bounded: a stuck step never holds the exit.
	const beforeExit: (() => Promise<void>) | undefined =
		!hosted && proxy !== null
			? async () => {
					if (workspaces.current === null) return
					await leaveWorkspacesBounded({
						release: (stillWanted) =>
							(workspaces.current as NonNullable<typeof workspaces.current>).then((entry) =>
								entry.release(stillWanted),
							),
						flush: () => instance.waitUntilRenderFlush(),
						limitMs: LEAVE_WORKSPACES_MS,
					})
				}
			: undefined
	let terminatedBy: TerminationSignal | null = null
	const wheelListeners = new Set<(direction: WheelDirection, at?: WheelAt) => void>()
	// Selecting text needs drags reported, which turns the terminal's own selection off:
	// `tui.mouse` and the NAMZU_DISABLE_MOUSE variables keep it for whoever wants it.
	const pointerListeners = new Set<(report: PointerReport) => void>()
	const secondaryListeners = new Set<() => void>()
	const mouseMode = resolveMouseMode(process.env, ctx.tui?.mouse)
	const selectable = fullscreen && mouseMode === 'full'
	// What answers a click or a hover (permission answers, footer items): asked before the
	// transcript window, which gets only the reports no region took.
	const regions = createPointerRegions()
	const fullscreenHost = fullscreen
		? {
				...(selectable
					? {
							subscribeSecondary: (listener: () => void) => {
								secondaryListeners.add(listener)
								return () => {
									secondaryListeners.delete(listener)
								}
							},
						}
					: {}),
				...(selectable
					? {
							regions,
							subscribePointer: (listener: (report: PointerReport) => void) => {
								pointerListeners.add(listener)
								return () => {
									pointerListeners.delete(listener)
								}
							},
						}
					: {}),
				...(ctx.tui?.copyOnSelect !== undefined ? { copyOnSelect: ctx.tui.copyOnSelect } : {}),
				...(ctx.tui?.wheelRows !== undefined ? { wheelRows: ctx.tui.wheelRows } : {}),
				...(ctx.tui?.wheelAccel !== undefined ? { wheelAccel: ctx.tui.wheelAccel } : {}),
				subscribeWheel: (listener: (direction: WheelDirection, at?: WheelAt) => void) => {
					wheelListeners.add(listener)
					return () => {
						wheelListeners.delete(listener)
					}
				},
			}
		: undefined
	// The default screen's writer: paints only what changed, at most twelve times a second, and
	// handles a resize without clearing the scrollback. `NAMZU_LEGACY_PAINT=1` hands the writing
	// back to Ink, whole region every frame, as before.
	const inkOut = proxy?.stdout ?? process.stdout
	const paint: LivePaint | null =
		!fullscreen &&
		process.stdout.isTTY === true &&
		process.env.NAMZU_LEGACY_PAINT !== '1' &&
		liveRenderOption(process.stdout, inputStream, consoleInput !== undefined).interactive === true
			? createLivePaint(inkOut, {
					// The screen was cleared for the first frame, so the cursor starts on its first row.
					...(!hostedByHost(process.env, process.ppid) ? { startRow: 0 } : {}),
					bypass: () => proxy?.mode === 'zoomed',
					// After a resize the terminal is asked which row its cursor is on, so rows it pushed into
					// scrollback while it reflowed the region are not written again.
					locateCursor: (done) => askCursorRow((text) => inkOut.write(text), done),
				})
			: null
	// Ink asks the terminal whether it speaks the kitty keyboard protocol the moment it starts,
	// before any screen has asked for raw input. A terminal that answers at once would have its
	// answer echoed onto the first screen as text ("^[[?0u") by the line discipline, so the input
	// is made raw first. Ink takes over the same mode when the first screen mounts and gives it
	// back when it unmounts; the release after the run below covers a run that never mounted it.
	const rawInput = inputStream as NodeJS.ReadStream
	let heldRaw = false
	// The App fills this with Ink's own redraw of its last frame, for coming back from Ctrl+Z.
	const redraw: { current: (() => void) | null } = { current: null }
	const personShell = createPersonShell()
	if (rawInput.isTTY === true && typeof rawInput.setRawMode === 'function') {
		try {
			rawInput.setRawMode(true)
			heldRaw = true
		} catch {
			// The terminal refuses raw mode; Ink would have been refused the same.
		}
	}
	/** The checkout hold of the folder the session is in; replaced on a move. */
	let heldCheckout: Promise<(() => Promise<void>) | undefined> = Promise.resolve(undefined)
	let holdCheckout: (cwd: string) => void = () => {}
	// Moving to another folder (`/cd`) replaces the App and keeps the terminal, its filters and
	// the workspaces screen: the new one is a launch in that folder.
	let shown = ctx
	let moves = 0
	const app = (): React.ReactElement =>
		React.createElement(App, {
			key: moves,
			ctx: shown,
			...(folders ? { folders } : {}),
			onExitSummary: (summary: TuiExitSummary) => {
				exit.summary = summary
			},
			terminationExit,
			repaint,
			redraw,
			personShell,
			...(fullscreenHost ? { fullscreen: fullscreenHost } : {}),
			...(paint ? { paintsLiveRegion: true } : {}),
			ownsTerminal: true,
			...(proxy ? { writeTitle: (title: string) => proxy.setTitle(title) } : {}),
			...(onOpenWorkspaces ? { onOpenWorkspaces } : {}),
			...(onOpenSession ? { onOpenSession } : {}),
			...(onConfirmExit ? { onConfirmExit } : {}),
			...(beforeExit ? { beforeExit } : {}),
			examplePrompts: true,
			...(picturesSupported({
				env: process.env,
				isTTY: process.stdout.isTTY === true,
				hosted,
			})
				? { pictures: true }
				: {}),
			decisionSetup: {},
			queuedHintCount: fileQueuedHintCount(),
			tipHistory,
			commandUsage: fileCommandUsage({
				persist: () => !promptHistorySkipped() && promptHistoryEnabled(),
			}),
		})
	const folders: FolderSwitch | undefined =
		canResolveTrustedProject(ctx) && !ctx.palId
			? {
					contextFor: (cwd, carry) => folderContext(ctx, cwd, carry),
					enter: (next) => {
						moves += 1
						shown = next
						// The host starts what comes after this session (a new one, a fork) in this folder.
						if (hosted) tellHost(workspacesFolderSignal(next.cwd))
						// A home named by a relative path stays the folder it names now.
						if (process.env.NAMZU_HOME) process.env.NAMZU_HOME = resolve(process.env.NAMZU_HOME)
						process.chdir(next.cwd)
						invocation = { ...invocation, cwd: resolve(next.cwd) }
						holdCheckout(next.cwd)
						instance.rerender(app())
					},
				}
			: undefined
	const instance = render(app(), {
		stdout: paint?.stream ?? inkOut,
		stderr: process.stderr,
		stdin: proxy?.stdin ?? inputStream,
		exitOnCtrlC: false,
		// A CI marker in the environment must not blank a real terminal (see render-mode.ts).
		...liveRenderOption(process.stdout, process.stdin, consoleInput !== undefined),
		// Ink enters the alternate screen here and leaves it on every way out
		// (unmount, a signal, a crash). It repaints only the lines that changed.
		...(fullscreen ? { alternateScreen: true, incrementalRendering: true } : {}),
		kittyKeyboard: {
			mode: 'auto',
			flags: ['disambiguateEscapeCodes'],
		},
	})
	// A terminal that attaches late has none of what was printed: the whole conversation is printed
	// again, or the agents screen is drawn again when it is the one up.
	// What a session opened beside this one does counts as this process's work.
	if (kept || ctx.handOff) setOtherWork(() => loadedWorkspaces?.working() ?? false)
	const stopKeptRedraw = kept?.onViewers((viewers) => {
		if (viewers.count === 0) loadedWorkspaces?.closeViewers()
		const { attached } = viewers
		// Another terminal may be looking now, and is asked whether it reads a status.
		if (attached === undefined) return viewers.joined ? status?.ask() : undefined
		const redrawAll = async () => {
			await instance.waitUntilRenderFlush()
			kept.printing(attached)
			if (proxy?.mode === 'zoomed' && loadedWorkspaces) loadedWorkspaces.suspendScreen()?.()
			else {
				// The terminal that looks now is blank and has none of this: nothing is erased.
				paint?.newScreen()
				repaint.current?.()
			}
			// One pass commits the reprint, the next one what it moved.
			await instance.waitUntilRenderFlush()
			await instance.waitUntilRenderFlush()
			// Before the mark: a frame that waits its turn would come after it.
			paint?.drawn()
			kept.drawn(attached)
			status?.ask()
		}
		// The holder has already resized the terminal; printing waits until this process knows.
		if (process.stdout.columns === viewers.cols && process.stdout.rows === viewers.rows)
			void redrawAll()
		else onceSized(process.stdout, () => void redrawAll())
	})
	// The saved provider's code is loaded while the session is being built, so the first message
	// does not wait for it.
	void firstFrameDrawn().then(preloadSavedDriver)
	// Where the person has not chosen, the computer's own "reduce motion" and a running screen
	// reader are asked about, once the screen is up: nothing waits for the answer.
	if (atTerminal)
		void firstFrameDrawn()
			.then(() => import('./system-motion.js'))
			.then((system) => system.followSystemMotion(ctx.tui?.reducedMotion))
			.catch(() => {})
	// The terminal is told whether Namzu works, waits or is done (see `program-status.ts`).
	let status: import('./program-status.js').ProgramStatus | undefined
	if (atTerminal)
		void firstFrameDrawn()
			.then(() => import('./program-status.js'))
			.then(({ programStatus }) => {
				if (terminalGivenBack) return
				status = programStatus
				status.start({ stdin: inputStream, write: toTerminal, env: process.env, isTTY: true })
			})
			.catch(() => {})
	// The wheel is asked of the terminal once Ink holds the alternate screen. If
	// the process dies without the normal teardown, the exit hook still hands the
	// pointer and the cursor back; Ink's own exit hook returns the main screen.
	// `off` asks the terminal for no pointer reporting at all, so it keeps its own selection and
	// scrolling; the wheel is then not read here either.
	const stopWheel =
		fullscreen && mouseMode !== 'off'
			? installMouseWheel(
					inputStream,
					process.stdout,
					(direction, at) => {
						for (const listener of wheelListeners) listener(direction, at)
					},
					selectable
						? (report) => {
								if (regions.handle(report)) return
								for (const listener of pointerListeners) listener(report)
							}
						: undefined,
					// Hover asks the terminal for motion with no button down.
					{
						hover: true,
						bypass: () => proxy?.mode === 'zoomed',
						onSecondary: () => {
							for (const listener of secondaryListeners) listener()
						},
					},
				)
			: undefined
	// Ctrl+Z (see `suspend.ts`). Where there is a proxy there is a shell's terminal to hand back: not
	// on Windows, and not in a session the workspaces host runs, which has no shell to return to.
	let rawBeforeSuspend = false
	// What takes the workspaces screen back, while Ctrl+Z was pressed with it up.
	let takeScreenBack: (() => void) | null = null
	// The one writer of the hand-over to the shell and back: the control sequences and the line
	// said in between.
	const toTerminal = (text: string): void => {
		process.stdout.write(text)
	}
	const setRaw = (mode: boolean): void => {
		try {
			rawInput.setRawMode(mode)
		} catch {
			// The terminal is gone.
		}
	}
	const stopSuspendKey =
		proxy === null
			? undefined
			: installSuspendKey(
					inputStream,
					createSuspend({
						leave: () => {
							status?.suspended(true)
							rawBeforeSuspend = rawInput.isRaw
							// The keyboard flags belong to the screen Ink pushed them on: the alternate one
							// in fullscreen, the main one otherwise.
							const popKeys = proxy.keyboardFlags === null ? '' : '\u001b[<u'
							if (proxy.mode === 'zoomed' && loadedWorkspaces) {
								if (fullscreen) toTerminal(popKeys)
								takeScreenBack = loadedWorkspaces.suspendScreen()
								if (!fullscreen) toTerminal(popKeys)
								if (rawBeforeSuspend) setRaw(false)
								return
							}
							paint?.suspend()
							toTerminal(
								`${fullscreen && mouseMode !== 'off' ? MOUSE_OFF : ''}${
									proxy.bracketedPaste ? '\u001b[?2004l' : ''
								}${popKeys}${fullscreen ? '\u001b[?1049l' : ''}\u001b[?25h`,
							)
							if (rawBeforeSuspend) setRaw(false)
						},
						say: (line) => toTerminal(`${line}\n`),
						enter: () => {
							// Continued in the background, this stops the process again until `fg`.
							if (rawBeforeSuspend) setRaw(true)
							status?.suspended(false)
							if (takeScreenBack) {
								toTerminal(
									`${fullscreen ? '\u001b[?1049h' : ''}${
										proxy.keyboardFlags === null ? '' : `\u001b[>${proxy.keyboardFlags}u`
									}`,
								)
								// The window may have been resized while away.
								process.kill(process.pid, 'SIGWINCH')
								takeScreenBack()
								takeScreenBack = null
								// The screen was left and entered again: the terminal dropped its pictures.
								resendPictures()
								return
							}
							toTerminal(
								`${fullscreen ? '\u001b[?1049h\u001b[2J\u001b[H' : ''}${
									proxy.keyboardFlags === null ? '' : `\u001b[>${proxy.keyboardFlags}u`
								}${proxy.bracketedPaste ? '\u001b[?2004h' : ''}${
									fullscreen && mouseMode !== 'off'
										? mouseOn(selectable ? 'full' : 'scroll', selectable)
										: ''
								}${proxy.cursorHidden ? '\u001b[?25l' : ''}`,
							)
							// The window may have been resized while away.
							process.kill(process.pid, 'SIGWINCH')
							if (paint) return paint.resume()
							// Ink erases its last frame before drawing it again: give it blank rows to erase.
							if (!fullscreen) toTerminal('\n'.repeat(process.stdout.rows ?? 24))
							redraw.current?.()
						},
					}),
				)
	const panicReset = fullscreen ? () => process.stdout.write(FULLSCREEN_PANIC_RESET) : undefined
	if (panicReset) process.on('exit', panicReset)
	// Everything that was switched on for this screen is switched off, once, whichever way out ran
	// first: the normal end below, or a signal whose cleanup is the last thing before the process dies.
	let terminalGivenBack = false
	const giveTerminalBack = (): void => {
		if (terminalGivenBack) return
		terminalGivenBack = true
		// The last frame is painted and the cursor shown before anything else is written.
		// The input box and the footer are taken off the screen (the transcript stays), so the next
		// command or session does not stack under a box that no longer works. A hangup has no screen.
		paint?.dispose({ eraseBox: terminatedBy !== 'SIGHUP' && !hosted })
		if (heldRaw) {
			try {
				rawInput.setRawMode(false)
			} catch {
				// The terminal is gone.
			}
		}
		stopSizeWatch?.()
		status?.stop()
		stopSuspendKey?.()
		removePersonShellSnapshot()
		stopEnterSplit()
		stopFocusReporting()
		stopWheel?.()
		stopKeypadKeys()
		stopPasteMarkerGuard()
		stopTerminalReplyFilter()
		stopReplayGuard()
		if (panicReset) process.off('exit', panicReset)
		consoleInput?.release()
	}
	termination.onTerminate(async (signal) => {
		terminatedBy = signal
		// A signal is a deliberate leave, not a screen that failed to start.
		bootCanary?.retire()
		if (signal === 'SIGHUP') {
			// The terminal is gone, so Ink's last frame and the terminal reset fail
			// to write. That must not end the process ahead of the cleanup.
			process.stdout.on('error', () => undefined)
			process.stderr.on('error', () => undefined)
		}
		const closed = terminationExit.current?.()
		if (closed === undefined) instance.unmount()
		await instance.waitUntilExit()
		// The process ends when this step does, so hanging up the other sessions and handing the
		// terminal back from the workspaces screen has to finish inside it.
		if (workspaces.current !== null) await (await workspaces.current).shutdown()
		// The signal ends the process by re-raising itself the moment this step is done, which runs no
		// `exit` hook, and the `finally` below may still be waiting on the checkout hold: the terminal
		// is handed back here, not only there.
		giveTerminalBack()
		// Ink's unmount does not wait for the session to close, and a signal ends the process as soon
		// as this step is done: what the close writes (how each background job ended) would be lost.
		await closed
	})
	// The first frame is drawn by now; the start counts as healthy 10 seconds later.
	bootCanary?.firstFrame()
	// A session started in a managed checkout says so, so another process's
	// removal of that checkout is refused instead of taking this session's files
	// with it. Asked after the first frame: it must not slow the screen's start.
	// Test-only hold point: NAMZU_TEST_HOLD_CHECKOUT=1 leaves the hold unanswered for good, so a test
	// can send a signal at the one moment the screen's modes are on and the start-up wait is not over,
	// every time. Never set outside the real-terminal test; inert when unset.
	const hold = (cwd: string): Promise<(() => Promise<void>) | undefined> =>
		process.env.NAMZU_TEST_HOLD_CHECKOUT === '1'
			? new Promise(() => undefined)
			: holdSessionCheckout(cwd, `session:${process.pid}`).catch(() => undefined)
	// A move lets go of the folder left before it holds the one entered.
	holdCheckout = (cwd) => {
		heldCheckout = heldCheckout.then(async (release) => {
			if (release) await release().catch(() => undefined)
			return hold(cwd)
		})
	}
	heldCheckout = hold(ctx.cwd)
	try {
		await instance.waitUntilExit()
	} catch (error) {
		bootCanary?.failed()
		throw error
	} finally {
		bootCanary?.retire()
		// Leaving with the workspaces screen up hangs up the other sessions and hands the terminal back first.
		if (workspaces.current !== null) await (await workspaces.current).shutdown()
		// Before the wait on the checkout hold: a signal during that wait ends the process through its own
		// cleanup, which has the terminal handed back already.
		giveTerminalBack()
		const releaseCheckout = await heldCheckout
		if (releaseCheckout) await releaseCheckout().catch(() => undefined)
		termination.dispose()
		logs.close()
		// A hangup means the terminal is gone: nobody is there to read the
		// handoff, and writing to it fails.
		// Not said when the conversation goes on: the command line says where it went.
		const summary =
			terminatedBy === 'SIGHUP' || ctx.handOff?.next
				? ''
				: formatTuiExitSummary(exit.summary, invocation)
		stopKeptRedraw?.()
		if (summary.length > 0) process.stdout.write(summary)
	}
	return exit.summary?.startupFailed ? EXIT_USAGE : EXIT_OK
}
