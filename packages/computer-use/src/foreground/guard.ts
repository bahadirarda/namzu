import type {
	ComputerUseAction,
	ComputerUseResult,
	FocusWindowResult,
	WindowInfo,
} from '@namzu/sdk'
import type { Adapter } from '../adapters/types.js'
import { currentCallSignal } from '../util/call-scope.js'
import type { ForegroundLadder } from './ladder.js'
import { STOPPED_TEXT, blockDetailWithRefAdvice } from './ladder.js'
import type { ForegroundOutcome, ForegroundSubject } from './types.js'

/** Display actions that put input on the user's screen. */
const SCREEN_ACTIONS = new Set<ComputerUseAction['type']>([
	'mouse_move',
	'mouse_click',
	'mouse_drag',
	'scroll',
	'type_text',
	'key',
])

const heldText = (ms: number): string => `${(Math.max(ms, 100) / 1000).toFixed(1)} s`

/**
 * What an interrupted or stopped burst tells the model. Neither is proof that
 * the input arrived or did not, so both leave the action unconfirmed.
 */
export function interferenceNote(outcome: {
	readonly interfered: boolean
	readonly stopped: boolean
	readonly escapeUnavailable?: boolean
}): string | undefined {
	if (outcome.stopped) return STOPPED_TEXT
	const note = outcome.interfered
		? 'The user used the keyboard or mouse while the screen was in use, so the input may have landed somewhere else or only in part. Look at the window before repeating it.'
		: undefined
	if (!outcome.escapeUnavailable) return note
	return [note, ESCAPE_UNAVAILABLE_TEXT].filter(Boolean).join(' ')
}

/** Said when the helper could not register Escape, so the user's Escape did not stop this burst. */
export const ESCAPE_UNAVAILABLE_TEXT =
	'Escape could not be registered as a stop on this machine (another program holds it), so pressing Escape did not stop this; the user can still stop it by using the keyboard or mouse.'

/**
 * Set when a burst that sent input was not registered by the system at all:
 * Windows dropped it, so it reached no window and sending it again is safe
 * once the cause (an administrator window in front) is gone.
 */
export function droppedInputNote(
	outcome: Extract<ForegroundOutcome<unknown>, { kind: 'ran' }>,
): string | undefined {
	if (outcome.inputLanded !== false) return undefined
	return `${outcome.inputDroppedWhy ?? 'Windows dropped the input before it reached any window.'} Nothing was sent to the window; try again once that window is closed or the user has acted in it.`
}

/**
 * What the model is told of a background action that ran in the foreground.
 * Nothing when the window and pointer that were there before were put back.
 */
export function foregroundNote(
	outcome: Extract<ForegroundOutcome<unknown>, { kind: 'ran' }>,
): string | undefined {
	const used = `Background input was not possible here, so this used the screen for ${heldText(outcome.heldMs)}.`
	// Already in front where it was: there was nothing to put back.
	if (outcome.restoreNote?.startsWith('the window that was in front is in front')) return undefined
	if (
		!outcome.restoredForeground &&
		outcome.restoreNote &&
		outcome.restoreNote !== 'the burst had no window to put back'
	)
		return `${used} The window that was in front was not put back: ${outcome.restoreNote}.`
	return outcome.restoredForeground || outcome.restoredCursor ? undefined : used
}

/**
 * Display input and `focusWindow` through the foreground ladder, for an
 * adapter that has no ladder of its own (the PowerShell path) and for the
 * display-scope calls of one that has. Window-scoped input is the wrapped
 * adapter's business: it decides when background is impossible.
 */
export function guardForeground(adapter: Adapter, ladder: ForegroundLadder): Adapter {
	const apps = new Map<string, WindowInfo>()
	const guarded: Adapter = {
		get capabilities() {
			return adapter.capabilities
		},
		get backend() {
			return adapter.backend
		},
		get fallbackReason() {
			return adapter.fallbackReason
		},
		getDisplayGeometry: () => adapter.getDisplayGeometry(),
		async execute(action) {
			if (!SCREEN_ACTIONS.has(action.type)) return adapter.execute(action)
			const outcome = await ladder.run(
				{
					subject: { app: 'the desktop' },
					keepCursor: action.type === 'mouse_move',
					sendsInput: action.type !== 'mouse_move',
					...(currentCallSignal() ? { signal: currentCallSignal() as AbortSignal } : {}),
				},
				async () => adapter.execute(action),
			)
			if (outcome.kind === 'blocked')
				return {
					type: 'ok',
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: blockDetailWithRefAdvice(outcome.block),
				}
			const dropped = droppedInputNote(outcome)
			if (dropped)
				return {
					type: 'ok',
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: dropped,
				}
			const note = interferenceNote(outcome)
			if (!note || outcome.value.type !== 'ok') return outcome.value
			const merged = mergeNote(outcome.value, note)
			// Input the person reached into ends what was planned on it.
			return (outcome.interfered || outcome.stopped) && merged.type === 'ok'
				? { ...merged, interrupted: true }
				: merged
		},
		async dispose() {
			await ladder.dispose()
			await adapter.dispose?.()
		},
	}
	if (adapter.release) guarded.release = adapter.release.bind(adapter)
	if (adapter.listWindows) {
		const list = adapter.listWindows.bind(adapter)
		guarded.listWindows = async () => {
			const windows = await list()
			apps.clear()
			for (const window of windows) apps.set(window.id, window)
			return windows
		}
	}
	if (adapter.focusWindow) {
		const focus = adapter.focusWindow.bind(adapter)
		guarded.focusWindow = async (id): Promise<FocusWindowResult> => {
			let window = apps.get(id)
			if (!window && guarded.listWindows) {
				await guarded.listWindows().catch(() => undefined)
				window = apps.get(id)
			}
			const subject: ForegroundSubject = window
				? { app: window.app, pid: window.pid, hwnd: window.id }
				: { app: 'the window you named', hwnd: id }
			const outcome = await ladder.run(
				{
					subject,
					...(currentCallSignal() ? { signal: currentCallSignal() as AbortSignal } : {}),
				},
				() => focus(id),
			)
			if (outcome.kind === 'blocked')
				return {
					ok: false,
					focusedId: null,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: blockDetailWithRefAdvice(outcome.block),
				}
			const note = interferenceNote(outcome)
			return note ? { ...outcome.value, detail: note } : outcome.value
		}
	}
	for (const name of [
		'captureWindow',
		'executeWindow',
		'captureRegion',
		'listDisplays',
		'listScreenAreas',
		'uiSnapshot',
		'uiAct',
		'settleAfterInput',
	] as const) {
		const method = adapter[name]
		if (method) (guarded as unknown as Record<string, unknown>)[name] = method.bind(adapter)
	}
	return guarded
}

function mergeNote(
	result: Extract<ComputerUseResult, { type: 'ok' }>,
	note: string,
): ComputerUseResult {
	return {
		type: 'ok',
		delivery: result.delivery === 'not_delivered' ? 'not_delivered' : 'delivered_unverified',
		retrySafety: result.delivery === 'not_delivered' ? (result.retrySafety ?? 'safe') : 'unsafe',
		detail: [result.detail, note].filter(Boolean).join(' '),
	}
}
