import type {
	FocusWindowResult,
	UiActResult,
	UiElement,
	UiElementAction,
	UiSnapshot,
	UiSnapshotOptions,
	WindowInfo,
} from '@namzu/sdk'
import type { ForegroundLadder } from '../../foreground/ladder.js'
import { holdForPerson } from '../../foreground/quiet.js'
import type { SecureCheck } from '../../secure-fields.js'
import { type SpawnResult, hasExecutable, runCommand } from '../../util/spawn.js'
import { ATSPI_SCRIPT } from './helper-script.js'
import {
	type AtspiNodeRecord,
	type AtspiRefEntry,
	type AtspiWindowRecord,
	buildTree,
	helperFailure,
	windowInfo,
} from './parse.js'
import { atspiSecureCheck } from './secure.js'

/** One request to the Python helper and its parsed JSON answer. */
export type AtspiRunner = (request: Record<string, unknown>) => Promise<Record<string, unknown>>

const REQUEST_MS = 10_000

/** Runs the helper once through `python3 -I -c`. A failure to start is an answer, not a throw. */
export const runAtspiHelper: AtspiRunner = async (request) => {
	const failed = (error: unknown) => ({
		ok: false,
		error: 'failed',
		detail: error instanceof Error ? error.message : String(error),
	})
	let result: SpawnResult
	try {
		result = await runCommand('python3', ['-I', '-c', ATSPI_SCRIPT], {
			stdin: JSON.stringify(request),
			timeoutMs: REQUEST_MS,
		})
	} catch (error) {
		// The helper never ran, so it sent nothing.
		return { ...failed(error), sent: false }
	}
	if (result.timedOut)
		return { ok: false, error: 'failed', detail: 'the helper did not answer in time' }
	try {
		return JSON.parse(result.stdout.toString('utf8').trim() || '{}') as Record<string, unknown>
	} catch (error) {
		return failed(error)
	}
}

/** Whether python3 can bind AT-SPI and the accessibility bus answers. */
export async function atspiAvailable(run: AtspiRunner = runAtspiHelper): Promise<boolean> {
	if (run === runAtspiHelper && !(await hasExecutable('python3'))) return false
	const reply = await run({ op: 'probe' })
	return reply.ok === true
}

/** An action the helper was asked for and could not say the end of: it may have been taken. */
function notKnown(why: string): UiActResult {
	return {
		ok: false,
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		detail: `${why}. Whether the control took the action is not known. Look at the window before repeating it.`,
	}
}

function failure(detail: string, code?: 'STALE_REF' | 'AMBIGUOUS_TARGET'): UiActResult {
	return {
		ok: false,
		delivery: 'not_delivered',
		retrySafety: 'safe',
		...(code ? { code } : {}),
		detail,
	}
}

export interface AtspiSurfaceOptions {
	readonly run?: AtspiRunner
	/** The ladder whose monitor watches the person; a background action waits while they work in the same application. */
	readonly ladder?: ForegroundLadder
	/** Raises a window by its application and title (X11 only); absent where no display server allows it. */
	readonly raise?: (window: WindowInfo) => Promise<boolean>
}

/**
 * Windows and controls on Linux, answered by the AT-SPI service. Acting on a
 * control is a message to the application over the session bus: it takes
 * neither the pointer nor the keyboard, on X11 and on Wayland alike.
 */
export class AtspiSurface {
	private readonly run: AtspiRunner
	private readonly refs = new Map<string, AtspiRefEntry>()
	private windows = new Map<string, WindowInfo>()

	constructor(private readonly options: AtspiSurfaceOptions = {}) {
		this.run = options.run ?? runAtspiHelper
	}

	/** What a press or a key must be held from. `screenWidth` where the display server says it. */
	secureCheck(screenWidth?: () => Promise<number | undefined>): SecureCheck {
		return atspiSecureCheck(this.run, screenWidth)
	}

	/** The application in front, by process id; 0 or undefined when no window reports it. */
	async activePid(): Promise<number | undefined> {
		const reply = await this.run({ op: 'active' })
		return reply.ok === true && typeof reply.pid === 'number' && reply.pid > 0
			? reply.pid
			: undefined
	}

	async listWindows(): Promise<readonly WindowInfo[]> {
		const reply = await this.run({ op: 'windows' })
		if (reply.ok !== true)
			throw new Error(helperFailure(reply as { error?: string; detail?: string }))
		const records = (Array.isArray(reply.windows) ? reply.windows : []) as AtspiWindowRecord[]
		const list = records.map(windowInfo)
		this.windows = new Map(list.map((w) => [w.id, w]))
		return list
	}

	async focusWindow(id: string): Promise<FocusWindowResult> {
		const known =
			this.windows.get(id) ?? (await this.listWindows().then(() => this.windows.get(id)))
		if (!known)
			return {
				ok: false,
				focusedId: null,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: `${id} is not a window of this desktop; list the windows again.`,
			}
		if (!this.options.raise)
			return {
				ok: false,
				focusedId: null,
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail:
					'This desktop (Wayland) does not let a program bring a window to the front. Nothing moved. Work in the window through its controls (ui_snapshot, ui_act): they do not need it in front.',
			}
		const raised = await this.options.raise(known)
		const active = (await this.listWindows()).find((w) => w.focused)
		return {
			ok: raised && active?.id === id,
			focusedId: active?.id ?? null,
		}
	}

	async uiSnapshot(windowId?: string, options: UiSnapshotOptions = {}): Promise<UiSnapshot> {
		const list = await this.listWindows()
		const target = windowId
			? list.find((w) => w.id === windowId)
			: (list.find((w) => w.focused) ?? list.find((w) => !w.minimized))
		if (!target)
			throw new Error(
				windowId
					? `${windowId} is not a window of this desktop; list the windows again.`
					: 'no window to read',
			)
		let root: readonly number[] | undefined
		let rootTitle: string | undefined
		if (options.root !== undefined) {
			const entry = this.refs.get(options.root)
			if (!entry || entry.windowId !== target.id)
				throw new Error(
					`${options.root} is not a control of this window; take a ui_snapshot of it first.`,
				)
			root = entry.path
			rootTitle = entry.windowTitle
		}
		const reply = await this.run({
			op: 'tree',
			window: target.id,
			...(root && rootTitle !== undefined ? { title: rootTitle } : {}),
			maxNodes: 800,
			maxDepth: 16,
			...(root ? { root } : {}),
		})
		if (reply.ok !== true)
			throw new Error(helperFailure(reply as { error?: string; detail?: string }))
		const built = buildTree(reply.root as AtspiNodeRecord, {
			windowId: target.id,
			app: target.app,
			pid: target.pid,
			...(options.query ? { query: options.query } : {}),
			...(options.role ? { role: options.role } : {}),
			...(options.offStates ? { offStates: true } : {}),
		})
		// Refs of this window are replaced by the ones this reading names; the other windows keep theirs.
		if (root === undefined && !options.query && !options.role)
			for (const [ref, entry] of this.refs) if (entry.windowId === target.id) this.refs.delete(ref)
		for (const [ref, entry] of built.refs)
			this.refs.set(ref, { ...entry, windowTitle: target.title })
		return {
			windowId: target.id,
			title: target.title,
			app: target.app,
			root: built.element as UiElement,
			...(reply.truncated === true ? { truncated: true } : {}),
			...(root ? { region: true } : {}),
			...(typeof reply.nodes === 'number' ? { total: reply.nodes } : {}),
		}
	}

	async uiAct(ref: string, action: UiElementAction, value?: string): Promise<UiActResult> {
		const entry = this.refs.get(ref)
		if (!entry)
			return failure(
				`${ref} is not a control this session was shown, so nothing was sent. Take a ui_snapshot and use a ref from it.`,
				'STALE_REF',
			)
		if (entry.region)
			return failure(
				`${ref} is a region of the window, not a control, so nothing was sent. Read it with ui_snapshot {root: ${ref}} and act on a control inside it.`,
			)
		// A press or a value never lands in the application the person is working in.
		const held = await holdForPerson(this.options.ladder, {
			hwnd: `pid:${entry.pid}`,
			app: entry.app,
		})
		if (held) return failure(held)
		const reply = await this.run({
			op: 'act',
			window: entry.windowId,
			...(entry.windowTitle !== undefined ? { title: entry.windowTitle } : {}),
			path: entry.path,
			role: entry.role,
			name: entry.name,
			action,
			...(value !== undefined ? { value } : {}),
		})
		if (reply.ok !== true) {
			const text = helperFailure(reply as { error?: string; detail?: string })
			if (reply.error === 'gone')
				return failure(
					`${text}. Nothing was sent. Take a ui_snapshot and choose from what it shows.`,
					'STALE_REF',
				)
			// Only a refusal known to come before the action says nothing was sent: a helper that was
			// stopped or failed otherwise may have acted first.
			return reply.error === 'no_atspi' || reply.error === 'bad_request' || reply.sent === false
				? failure(`${text}. Nothing was sent.`)
				: notKnown(text)
		}
		if (reply.unknown === true) return notKnown('the application did not answer')
		if (reply.done !== true) {
			const code =
				reply.code === 'STALE_REF' || reply.code === 'AMBIGUOUS_TARGET' ? reply.code : undefined
			const detail = typeof reply.detail === 'string' ? reply.detail : 'the control did not take it'
			return failure(
				`${detail}. Nothing was sent. Take a ui_snapshot and choose from what it shows.`,
				code,
			)
		}
		return this.confirm(action, value, reply)
	}

	/** What is known after the control took the action: a value read back, a state that flipped, or nothing to check. */
	private confirm(
		action: UiElementAction,
		value: string | undefined,
		reply: Record<string, unknown>,
	): UiActResult {
		const after = typeof reply.after === 'string' ? reply.after : undefined
		const before = typeof reply.before === 'string' ? reply.before : undefined
		if (action === 'set_value' && value !== undefined && after !== undefined) {
			const same = after === value
			return {
				ok: same,
				delivery: same ? 'delivered_verified' : 'delivered_unverified',
				retrySafety: same ? 'safe' : 'unsafe',
				readBack: { expected: value, observed: after },
				...(same ? {} : { detail: 'The control accepted the text but reads differently now.' }),
			}
		}
		const was = Array.isArray(reply.statesBefore) ? (reply.statesBefore as string[]) : []
		const now = Array.isArray(reply.statesAfter) ? (reply.statesAfter as string[]) : []
		if (action === 'toggle') {
			// A state that could not be read, before the press or after it, is no proof of a change.
			const flipped =
				Array.isArray(reply.statesBefore) &&
				Array.isArray(reply.statesAfter) &&
				(was.includes('checked') !== now.includes('checked') ||
					was.includes('indeterminate') !== now.includes('indeterminate') ||
					was.includes('pressed') !== now.includes('pressed'))
			// How it stands now, so that a result says where a change ended.
			const readBack = Array.isArray(reply.statesAfter)
				? {
						readBack: {
							observed: now.includes('indeterminate')
								? 'mixed'
								: now.includes('checked') || now.includes('pressed')
									? 'on'
									: 'off',
						},
					}
				: {}
			return flipped
				? { ok: true, delivery: 'delivered_verified', retrySafety: 'unsafe', ...readBack }
				: {
						ok: true,
						...readBack,
						delivery: 'delivered_unverified',
						retrySafety: 'unsafe',
						detail: 'The control took the action; its state did not read as changed.',
					}
		}
		void before
		return { ok: true, delivery: 'delivered_unverified', retrySafety: 'unsafe' }
	}
}
