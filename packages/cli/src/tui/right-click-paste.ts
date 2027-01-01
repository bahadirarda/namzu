/**
 * Right click pastes into the message box (`tui.rightClickPaste`).
 *
 * With the pointer reported to the app, the terminal no longer pastes on a right click itself, so
 * the app does it where that was the habit. Where the click would reach nothing it can use (no
 * full-screen view, no pointer reports, another machine's clipboard) or the terminal pastes anyway
 * (VS Code), it stays out.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { type CommandRunner, runCommand } from '../integrations/clipboard/image.js'
import { type ClipboardText, readClipboardContent } from '../integrations/clipboard/text-read.js'
import { isWslEnv, readTextOrUndefined } from '../integrations/clipboard/wsl.js'
import { type TerminalFocusStore, terminalFocus } from './terminal-focus.js'

export type RightClickPasteSetting = 'auto' | 'on' | 'off'

type Env = Readonly<Record<string, string | undefined>>

/** Which Windows program holds the window a WSL shell runs in; `unknown` when it cannot be told. */
export type WindowsHost = 'vscode' | 'other' | 'unknown'

/** What about this terminal decides whether a right click can paste. */
export interface PasteTerminal {
	readonly platform: NodeJS.Platform
	readonly env: Env
	readonly wsl: boolean
	/** The full-screen view is up. */
	readonly fullscreen: boolean
	/** Pointer reports reach the app (`tui.mouse` is not `off`). */
	readonly reports: boolean
	/** Asked on WSL only, where the environment does not say. */
	readonly windowsHost?: WindowsHost
}

export interface RightClickPasteState {
	readonly on: boolean
	/** Why it cannot paste here, whatever the setting asks for. */
	readonly unavailable?: string
}

const unavailable = (reason: string): RightClickPasteState => ({ on: false, unavailable: reason })

/** What the environment says about the Windows window around a WSL shell, without asking Windows. */
function hostFromEnv(env: Env): WindowsHost | undefined {
	const program = env.TERM_PROGRAM
	if (program && program.toLowerCase() !== 'tmux')
		return program.toLowerCase() === 'vscode' ? 'vscode' : 'other'
	return env.WT_SESSION ? 'other' : undefined
}

export function rightClickPasteState(
	setting: RightClickPasteSetting | undefined,
	terminal: PasteTerminal,
): RightClickPasteState {
	const wanted = setting ?? 'auto'
	if (wanted === 'off') return { on: false }
	const { platform, env } = terminal
	if (platform === 'android') return unavailable('Not available on this system.')
	if (!terminal.fullscreen)
		return unavailable('Outside the full-screen view your terminal does the pasting.')
	if (!terminal.reports)
		return unavailable('Mouse clicks are off (tui.mouse), so a right click is not read here.')
	if (env.SSH_TTY || env.SSH_CONNECTION)
		return unavailable('Over SSH the clipboard here is not yours; paste with your terminal.')
	const host = terminal.wsl ? (hostFromEnv(env) ?? terminal.windowsHost ?? 'unknown') : undefined
	if (env.TERM_PROGRAM?.toLowerCase() === 'vscode' || host === 'vscode')
		return unavailable('The VS Code terminal pastes on a right click itself.')
	if (wanted === 'on') return { on: true }
	if (host === 'unknown')
		return unavailable('The Windows terminal around this shell is unknown; choose On to paste.')
	return { on: platform === 'win32' || platform === 'linux' }
}

/** How long Windows is given to say which terminal it is. */
export const WINDOWS_HOST_TIMEOUT_MS = 1_000

/** Ask Windows for its `TERM_PROGRAM`: a WSL shell is not handed the Windows one. */
export async function queryWindowsHost(run: CommandRunner = runCommand): Promise<WindowsHost> {
	const result = await run('cmd.exe', ['/d', '/s', '/c', 'set TERM_PROGRAM'], {
		timeoutMs: WINDOWS_HOST_TIMEOUT_MS,
	}).catch(() => null)
	if (!result || result.spawnFailed || result.timedOut) return 'unknown'
	// `set` exits with 1 when no variable has the name.
	if (result.code === 1) return 'other'
	if (result.code !== 0) return 'unknown'
	return /^TERM_PROGRAM=vscode\s*$/im.test(result.stdout.toString('utf8')) ? 'vscode' : 'other'
}

/** The facts of this process's terminal; on WSL, Windows is asked once when nothing else says. */
export function usePasteTerminal(options: {
	readonly setting: RightClickPasteSetting | undefined
	readonly fullscreen: boolean
	readonly reports: boolean
	/** Overridable for tests. */
	readonly platform?: NodeJS.Platform
	readonly env?: Env
	readonly run?: CommandRunner
}): PasteTerminal {
	const platform = options.platform ?? process.platform
	const env = options.env ?? process.env
	const [wsl] = useState(() => isWslEnv({ platform, env, readText: readTextOrUndefined }))
	const [windowsHost, setWindowsHost] = useState<WindowsHost>()
	const ask =
		wsl && options.fullscreen && options.setting !== 'off' && hostFromEnv(env) === undefined
	const run = useRef(options.run)
	run.current = options.run
	useEffect(() => {
		if (!ask) return
		let left = false
		void queryWindowsHost(run.current).then((host) => {
			if (!left) setWindowsHost(host)
		})
		return () => {
			left = true
		}
	}, [ask])
	const { fullscreen, reports } = options
	// One object while nothing changes: the settings screen reads its files again when it does.
	return useMemo(
		() => ({
			platform,
			env,
			wsl,
			fullscreen,
			reports,
			...(windowsHost === undefined ? {} : { windowsHost }),
		}),
		[platform, env, wsl, fullscreen, reports, windowsHost],
	)
}

/**
 * A clipboard read that a right click started. One runs at a time, and anything else the person
 * does in the meantime drops it, so late text never lands in a message they went on with.
 */
export interface PendingPaste {
	start(read: () => Promise<ClipboardText>, apply: (text: string) => void, failed: () => void): void
	pending(): boolean
	cancel(): void
}

export function createPendingPaste(): PendingPaste {
	let generation = 0
	let reading = false
	return {
		start: (read, apply, failed) => {
			if (reading) return
			reading = true
			const mine = ++generation
			void read()
				.catch((): ClipboardText => ({ kind: 'failed' }))
				.then((result) => {
					if (mine !== generation) return
					reading = false
					if (result.kind === 'text') apply(result.text)
					else if (result.kind === 'failed') failed()
				})
		},
		pending: () => reading,
		cancel: () => {
			generation += 1
			reading = false
		},
	}
}

/**
 * The message box's side: while it can take one, `target` holds what a right click calls. The
 * terminal losing focus drops a read on its way, as does the box going away.
 */
export function useClipboardPaste(
	target: { current: (() => void) | null } | undefined,
	paste: PendingPaste,
	box: {
		readonly ready: () => boolean
		readonly apply: (text: string) => void
		readonly failed: () => void
	},
	options: {
		/** Overridable for tests. */
		readonly read?: () => Promise<ClipboardText>
		readonly focus?: TerminalFocusStore
	} = {},
): void {
	const latest = useRef(box)
	latest.current = box
	const read = useRef(options.read ?? readClipboardContent)
	read.current = options.read ?? readClipboardContent
	const focus = options.focus ?? terminalFocus
	useEffect(() => {
		if (!target) return
		target.current = () => {
			if (!latest.current.ready()) return
			paste.start(
				() => read.current(),
				(text) => {
					if (latest.current.ready()) latest.current.apply(text)
				},
				() => latest.current.failed(),
			)
		}
		const unsubscribe = focus.subscribe(() => {
			if (!focus.isFocused()) paste.cancel()
		})
		return () => {
			target.current = null
			unsubscribe()
			paste.cancel()
		}
	}, [target, paste, focus])
}

/** Right clicks of the full-screen view, given to the message box while it can take a paste. */
export function useRightClickPaste(options: {
	readonly subscribe: ((listener: () => void) => () => void) | undefined
	readonly on: boolean
	/** Text is selected in the view: the click is not a paste then. */
	readonly selected: () => boolean
	/** Set by the message box while it can take a paste. */
	readonly target: { readonly current: (() => void) | null }
	/** The click is a paste: whatever has the keyboard gives it to the message box. */
	readonly onPaste?: () => void
}): void {
	const latest = useRef(options)
	latest.current = options
	const clicked = useCallback(() => {
		const { on, selected, target, onPaste } = latest.current
		if (!on || selected() || !target.current) return
		onPaste?.()
		target.current()
	}, [])
	const { subscribe } = options
	useEffect(() => subscribe?.(clicked), [subscribe, clicked])
}
