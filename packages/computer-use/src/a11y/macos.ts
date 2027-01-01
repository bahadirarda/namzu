import { randomInt } from 'node:crypto'
import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { posix, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ScreenArea } from '@namzu/sdk'
import { keyEventOf } from '../adapters/darwin.js'
import { soundInTurn } from '../dictation.js'
import type {
	LiveButton,
	LiveHeld,
	LiveHotkey,
	LiveModifier,
	LivePersonActivity,
	LiveTargetAbout,
} from '../live-input.js'
import { currentCallSignal, markSent } from '../util/call-scope.js'
import { runCommand } from '../util/spawn.js'
import { WindowsA11yHost, displaysOf, toNode, windowsOf } from './a11y.js'
import type { A11yProcess, WindowsA11yOptions } from './a11y.js'
import {
	type A11yDisplay,
	A11yError,
	type A11yFingerprint,
	type A11yNode,
	type A11yRect,
	type A11ySnapshotRequest,
	type A11yWindow,
	screenAreasOf,
} from './interface.js'
import {
	type EnsureMacHelperOptions,
	MAC_HELPER_BUNDLE_ID,
	type MacHelperPaths,
	builtMacHelper,
	connectMacHelper,
	ensureMacHelper,
	olderMacHelper,
	socketProcess,
} from './macos-helper.js'
import { macAccessibilityName } from './macos-permission-name.js'
import { a11yDisabledByEnv } from './windows.js'

/**
 * How long a live drag may take to answer: up to a second of checks before its button goes down, its legs
 * (the helper keeps them to 10 seconds in all), a margin for the checks before each step and the helper's
 * short watch after the release. The helper's own limit for the command is the same, so its answer,
 * whatever it is, comes before this one gives up.
 */
const LIVE_DRAG_REQUEST_MS = 16_000
/** The version of a live key, text or system shortcut: it goes to the process and window it names, or
 * nowhere. An older helper, which cannot hold it to that, refuses it before anything goes out. */
const LIVE_KEYBOARD_VERSION = 3
/** How often a live input that waits for the person's own input asks whether it is over. */
const PERSON_POLL_MS = 40
/** How long a stop for a running drag may take to reach the helper. Nothing waits on its answer. */
const LIVE_DRAG_STOP_MS = 2_000
/** The helper's commands that act on the Mac or another app, beside the live inputs that name their own stop. */
const ACTING_COMMANDS: ReadonlySet<string> = new Set([
	'act',
	'invoke_visible',
	'press_at_point',
	'press_visual_point',
	'press_point',
	'press_app_icon',
	'focus',
	'scroll',
	'click',
	'click_foreground_window',
	'type',
	'key',
])

interface ApplicationIcon {
	readonly x: number
	readonly y: number
	readonly revision: string
}

interface TerminalDraftRequest {
	readonly x: number
	readonly y: number
	readonly text: string
	readonly stamp?: string
	/** Another app whose focused drawn editor was already checked. Default: Terminal. */
	readonly app?: string
	/** Exact text may use a verified mid-line caret. Prose must still append. */
	readonly literal?: true
	/** Supplied only by the trusted live panel while window activation is authorized. */
	readonly focusIfNeeded?: () => boolean
}

interface DraftFocusRequest {
	readonly app: string
	readonly x: number
	readonly y: number
	readonly expiresAt: number
	readonly current: () => boolean
	readonly preview: (point: { x: number; y: number }) => Promise<boolean>
}

/**
 * A draft focus whose press may have reached the window, but whose focus could not be confirmed. Nothing
 * more is sent for it: never a second press at the same point, and never an answer that says nothing ran.
 */
export const DRAFT_PRESS_UNCONFIRMED = 'draft_press_unconfirmed'

/**
 * The window at a draft's point belongs to another app than the one named (check `owner_name`). Nothing
 * was pressed, and no other window may stand in for it.
 */
export const DRAFT_OWNER_MISMATCH = 'draft_owner_mismatch'

/**
 * The fixed words a draft refusal's `check` can carry (`A11yError.check`), saying which check refused.
 * Never text, a name or a value from a window. A word outside this list, from a newer helper, still
 * matches `^[a-z_]{1,32}$` and is kept as it is.
 */
export const DRAFT_CHECKS: readonly string[] = [
	// The window at the point and the system.
	'capture_denied',
	'accessibility',
	'input_held',
	'input_changed',
	'secure_input',
	'no_window',
	'own_window',
	'owner_name',
	'not_terminal',
	'terminal_app',
	'process',
	// The control at the point.
	'hit_failed',
	'hit_other_pid',
	'hit_other_window',
	'hit_not_field',
	'not_focused',
	'not_settable',
	'drawn_settable',
	'secure_field',
	'protected',
	'field_state',
	'modal',
	'dialog',
	'enclosure',
	'search_field',
	'chain',
	'field_bounds',
	// The text and the caret.
	'caret',
	'caret_moved',
	'selection',
	'visible_text',
	'value',
	'boundary_text',
	'prompt_row',
	'aim_row',
	'prompt_changed',
	// The grant and the press.
	'busy',
	'expired',
	'grant',
	'scale',
	'front_changed',
	'activation',
	'surface',
	'surface_changed',
	'press_changed',
	'event',
	'focus_timeout',
	'after_press',
]

/** Codes that say an answer was lost, came late or failed, not what the helper decided. */
export const LOST_ANSWERS: ReadonlySet<string> = new Set([
	'aborted',
	'timeout',
	'helper_exited',
	'closed',
	'op_timeout',
	'error',
])

/** The front, as a focus took it from another app: both process ids and the person's actions then. */
export interface MacFrontTaken {
	readonly from: number
	readonly to: number
	readonly actions: number
}

function frontTaken(took: unknown): { took?: MacFrontTaken } {
	if (typeof took !== 'object' || took === null) return {}
	const { from, to, actions } = took as Record<string, unknown>
	return typeof from === 'number' && typeof to === 'number' && typeof actions === 'number'
		? { took: { from, to, actions } }
		: {}
}

/** Typed text that did not all go out: why, and how many of its characters did. */
export interface MacTypingStop {
	readonly stopped: 'before' | 'partway'
	/** The person acted, another window or field took the keyboard, or the call was stopped. */
	readonly cause: 'person' | 'target' | 'stop'
	readonly typed?: number
	readonly total?: number
}

function typingStop({
	stopped,
	cause,
	typed,
	total,
}: Record<string, unknown>): MacTypingStop | undefined {
	if (stopped !== 'before' && stopped !== 'partway') return
	return {
		stopped,
		// A helper that names no cause stops only for the person.
		cause: cause === 'target' || cause === 'stop' ? cause : 'person',
		...(typeof typed === 'number' && typeof total === 'number' ? { typed, total } : {}),
	}
}

function draftPressUnconfirmed(error: unknown): boolean {
	return error instanceof A11yError && error.code === DRAFT_PRESS_UNCONFIRMED
}

function draftBoundaryReceipt({ stamp, atEnd, boundary }: Record<string, unknown>) {
	if (
		typeof stamp !== 'string' ||
		!/^[0-9a-f]{64}$/u.test(stamp) ||
		typeof atEnd !== 'boolean' ||
		(boundary !== 'word' &&
			boundary !== 'space' &&
			boundary !== 'punctuation' &&
			boundary !== 'other' &&
			boundary !== 'empty')
	)
		throw new A11yError('bad_reply', 'The helper could not verify the insertion point.')
	return { stamp, atEnd, boundary } as const
}

function validAppName(app: unknown): app is string {
	return (
		typeof app === 'string' &&
		app.trim() === app &&
		/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app)
	)
}

function validApplicationPath(path: string): boolean {
	return (
		typeof path === 'string' &&
		path.length <= 4096 &&
		posix.isAbsolute(path) &&
		posix.normalize(path) === path &&
		/\.app$/iu.test(path) &&
		!/\p{Cc}/u.test(path)
	)
}

function screenCoordinate(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 131072
}

function iconRevision(value: unknown): value is string {
	return typeof value === 'string' && value.length <= 512 && value.trim().length > 0
}

function helperToken(value: unknown): value is string {
	return typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value)
}

function validDraftText(text: string): boolean {
	return (
		typeof text === 'string' &&
		text.length > 0 &&
		text.length <= 240 &&
		text.trim().length > 0 &&
		!/[\p{C}\p{Default_Ignorable_Code_Point}]|[^\S ]/u.test(text) &&
		!/^[!/#@?$>`-]/u.test(text.trimStart())
	)
}

/** What the helper says about the two permissions it needs, and what the person must click. */
export interface MacPermissions {
	readonly accessibility: boolean
	readonly screenCapture: boolean
	/** The name the person looks for in System Settings. */
	readonly app: string
	readonly bundleId: string
	readonly path: string
	/** One plain sentence per switch that is still off. */
	readonly steps: readonly string[]
}

export interface MacNode extends A11yNode {
	/** Names the control well enough to find it again after the window changed. */
	readonly fingerprint: A11yFingerprint
	/** The text an app says titles an unnamed field. Not part of the fingerprint. */
	readonly label?: string
}

export interface MacTree {
	readonly windowId: string
	readonly revision: number
	readonly nodes: readonly MacNode[]
	readonly total: number
	readonly truncated: boolean
	readonly readMs: number
	readonly app: string
	/** The application's file name, where {@link app} is a translation of it. */
	readonly bundleName?: string
	readonly title: string
	readonly pid: number
	readonly selectedText?: string
}

export interface MacTreeRequest extends Omit<A11ySnapshotRequest, 'windowId'> {
	/** A window id as a number, or as a string in decimal or `0x` form. */
	readonly windowId: string | number
	/** Read only the subtree of this control. */
	readonly root?: A11yFingerprint
}

export type MacControlAction =
	| 'invoke'
	| 'show_menu'
	| 'raise'
	| 'increment'
	| 'decrement'
	| 'scroll_into_view'
	| 'focus'
	| 'set_value'
	| 'toggle'
	| 'select'
	| 'expand'
	| 'collapse'

export interface MacActResult {
	/** False when the control refused or the call could not be made. */
	readonly done: boolean
	/** With `done: false`: the app answered late or unclearly, so the action may have taken effect. */
	readonly unknown?: true
	readonly detail?: string
	readonly via?: string
	readonly before?: string
	readonly after?: string
	readonly expected?: string
	/** True when the state read back is the one asked for; absent when nothing was asked. */
	readonly verified?: boolean
	/** The live foreground control's center, in global macOS points at dispatch. */
	readonly controlPoint?: { readonly x: number; readonly y: number }
}

/** Whether typed words stand in the field they went to, as the helper read it afterwards. */
export type MacTypedState = 'there' | 'missing' | 'unknown'

/** What a live key or shortcut did beyond going out. */
export interface MacLiveKeyEffect {
	/** The system search, which has the keyboard now. */
	readonly search?: { readonly windowId: string; readonly pid: number }
	/** A display shows another desktop now. */
	readonly desktop?: true
}

/** A shortcut that opens the search or goes to another desktop is done only once it has: `done: false`
 * means it went out and nothing showed that it did. */
function liveKeyEffect(reply: Record<string, unknown>, what: string): MacLiveKeyEffect {
	const search = reply.search as Record<string, unknown> | undefined
	const id = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0
	if (reply.done !== true || (search !== undefined && !(id(search?.hwnd) && id(search?.pid))))
		throw new A11yError('bad_reply', `The helper could not confirm ${what}.`)
	return {
		...(search ? { search: { windowId: String(search.hwnd), pid: search.pid as number } } : {}),
		...(reply.desktop === true ? { desktop: true as const } : {}),
	}
}

/** What the helper reads of the person: see {@link MacA11yHost.presence}. */
/** Where a live press at a point would go. */
export interface MacLiveTarget {
	readonly windowId: string
	/** The process that owns the window, and the one that answers at the point when it is another. */
	readonly pids: readonly number[]
	readonly apps: readonly string[]
	/** A menu, the menu bar, the Dock, a panel or a notification, rather than an ordinary window. */
	readonly surface: boolean
}

/** An application as {@link MacPresence} names it. */
export interface MacPresenceApp {
	readonly pid: number
	readonly app: string
	/** Its file name, where {@link app} is a translation of it. */
	readonly bundle?: string
}

export interface MacPresence {
	readonly inputRevision?: number
	/** The same counter without plain pointer movement. */
	readonly actionRevision?: number
	readonly idleMs: number
	readonly escapes: number
	readonly front: (MacPresenceApp & { readonly windowId: number }) | null
	/** The app in front when it has no window, as on an empty desktop. `front` is then null. */
	readonly windowless?: MacPresenceApp
	/** The panel that has the keyboard while another app stays in front, such as Spotlight. Absent when
	 * the app in front has it, or a process that only runs a part of that app's window, as an open or save
	 * dialog. */
	readonly keyboard?: MacPresenceApp & { readonly windowId: number }
	readonly cursor?: { readonly x: number; readonly y: number }
}

function presenceApp(value: Record<string, unknown>): MacPresenceApp {
	return {
		pid: num(value.pid),
		app: str(value.app),
		...(typeof value.bundle === 'string' && value.bundle ? { bundle: value.bundle } : {}),
	}
}

/** What the helper says a lease holds, or nothing where it says something else. */
function liveHeld(value: unknown): LiveHeld | undefined {
	if (!value || typeof value !== 'object') return
	const { keys, button, lost } = value as Record<string, unknown>
	if (typeof keys !== 'number' || !Number.isSafeInteger(keys) || keys < 0) return
	if (typeof button !== 'boolean') return
	return { keys, button, ...(typeof lost === 'string' ? { lost } : {}) }
}

/** The helper's count of the person's input by kind, or nothing where any kind cannot be read. */
function personScopes(value: unknown): LivePersonActivity['scopes'] {
	if (!value || typeof value !== 'object') return
	const count = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	const one = (scope: unknown) => {
		if (!scope || typeof scope !== 'object') return
		const { count: seen, ageMs } = scope as Record<string, unknown>
		return count(seen) && count(ageMs) ? { count: seen, ageMs } : undefined
	}
	const { pointer, keyboard, all, wheel, press } = value as Record<string, unknown>
	const read = {
		pointer: one(pointer),
		keyboard: one(keyboard),
		all: one(all),
		wheel: one(wheel),
		press: one(press),
	}
	return read.pointer && read.keyboard && read.all
		? {
				pointer: read.pointer,
				keyboard: read.keyboard,
				all: read.all,
				...(read.wheel ? { wheel: read.wheel } : {}),
				...(read.press ? { press: read.press } : {}),
			}
		: undefined
}

/** What the helper saw the person's keys as, or nothing where it does not say all of it. */
function personKeys(value: unknown): LivePersonActivity['keys'] {
	if (!value || typeof value !== 'object') return
	const { listener, foreign, unmarked, unseen, sinceOwnMs } = value as Record<string, unknown>
	const count = (n: unknown): n is number =>
		typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
	if (listener !== 'tap' && listener !== 'monitor' && listener !== 'none') return
	if (!count(foreign) || !count(unmarked) || !count(unseen)) return
	return { listener, foreign, unmarked, unseen, ...(count(sinceOwnMs) ? { sinceOwnMs } : {}) }
}

const keyKinds = ['deletion', 'selection', 'movement', 'shortcut', 'other'] as const
/** The keys live input sent, as the helper tells of them. */
function keysSent(value: unknown): LivePersonActivity['sent'] {
	if (!Array.isArray(value)) return
	const sent = value.flatMap((one: unknown) => {
		const { kind } = (one ?? {}) as Record<string, unknown>
		const known = keyKinds.find((word) => word === kind)
		return known ? [{ kind: known }] : []
	})
	return sent.length ? sent : undefined
}

const captureModifiers = ['shift', 'command', 'option', 'control', 'fn'] as const
type CaptureModifier = (typeof captureModifiers)[number]

export interface MacCapture {
	readonly data: Buffer
	readonly width: number
	readonly height: number
	readonly via: string
	readonly capturedAtMs?: number
	readonly modifiers?: readonly CaptureModifier[]
	/** Present only on a live frame from a helper supporting a single native AX hit and press. */
	readonly pointPressRevision?: number
	readonly pointPressToken?: string
}

/** Keep helper observations tied to their image. Never infer a timestamp or
 * treat an unknown modifier list as evidence that all keys were released. */
function captureMetadata({
	capturedAtMs,
	modifiers,
	pointPress,
}: Record<string, unknown>): Pick<
	MacCapture,
	'capturedAtMs' | 'modifiers' | 'pointPressRevision' | 'pointPressToken'
> {
	// A malformed capability is not a legacy helper. Do not downgrade to a different input path.
	let pointPressRevision: number | undefined
	let pointPressToken: string | undefined
	if (pointPress !== undefined) {
		const meta = pointPress as Record<string, unknown> | null
		if (
			meta?.version !== 1 ||
			typeof meta.revision !== 'number' ||
			!Number.isSafeInteger(meta.revision) ||
			meta.revision < 0
		)
			throw new A11yError('bad_reply', 'Invalid point press capture metadata.')
		pointPressRevision = meta.revision
		if (meta.token !== undefined) {
			if (!helperToken(meta.token))
				throw new A11yError('bad_reply', 'Invalid point press capture metadata.')
			pointPressToken = meta.token
		}
	}
	return {
		...(pointPressToken !== undefined ? { pointPressToken } : {}),
		...(pointPressRevision !== undefined ? { pointPressRevision } : {}),
		...(typeof capturedAtMs === 'number' &&
		capturedAtMs >= 0 &&
		capturedAtMs <= Number.MAX_SAFE_INTEGER
			? { capturedAtMs }
			: {}),
		...(Array.isArray(modifiers) &&
		modifiers.length <= captureModifiers.length &&
		modifiers.every((value): value is CaptureModifier =>
			captureModifiers.some((key) => key === value),
		) &&
		new Set(modifiers).size === modifiers.length
			? { modifiers }
			: {}),
	}
}

export interface MacSelfCheck {
	readonly checks: readonly {
		readonly name: string
		readonly ok: boolean
		readonly detail: string
	}[]
	readonly pid: number
	readonly build: string
	readonly path: string
	readonly os: string
}

const num = (value: unknown, fallback = 0): number =>
	typeof value === 'number' && Number.isFinite(value) ? value : fallback
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A window id as the helper knows it (a CGWindowID); accepts a number, or a string in decimal or `0x` form. */
export function cgWindowId(windowId: string | number): number {
	if (typeof windowId === 'number') {
		if (!Number.isSafeInteger(windowId) || windowId <= 0)
			throw new A11yError('bad_window_id', 'not a window id this backend handed out')
		return windowId
	}
	if (typeof windowId !== 'string')
		throw new A11yError('bad_window_id', 'not a window id this backend handed out')
	const text = windowId.trim().toLowerCase()
	const value = /^0x[0-9a-f]+$/.test(text)
		? Number.parseInt(text.slice(2), 16)
		: /^\d+$/.test(text)
			? Number.parseInt(text, 10)
			: Number.NaN
	if (!Number.isSafeInteger(value) || value <= 0)
		throw new A11yError('bad_window_id', 'not a window id this backend handed out')
	return value
}

function fingerprintOf(value: unknown): A11yFingerprint {
	const f = (value ?? {}) as Record<string, unknown>
	return {
		runtimeId: str(f.runtimeId),
		automationId: str(f.automationId),
		role: str(f.role),
		nameHash: str(f.nameHash),
		parentPath: str(f.parentPath),
		ordinal: num(f.ordinal),
		processStart: num(f.processStart),
	}
}

export interface MacA11yOptions extends WindowsA11yOptions {
	/** Where window captures are written; the same directory the helper is told. */
	readonly captureDir?: string
}

/**
 * {@link WindowsA11yHost}'s client protocol spoken to the macOS helper, with
 * the questions only macOS has: the permissions, a tree whose controls carry
 * their fingerprint, acting on a control by AX action, window capture and
 * input posted to one process.
 */
export class MacA11yHost extends WindowsA11yHost {
	constructor(options: MacA11yOptions) {
		super({ ...options, id: options.id ?? 'macos-ax', greeting: false })
		this.captureDir = options.captureDir
	}

	private captureDir: string | undefined

	/** The displays of this connection. `announced`: the helper says when they change. */
	private shown:
		| { readonly displays: readonly A11yDisplay[]; readonly announced: boolean }
		| undefined

	protected override heard(message: Record<string, unknown>): void {
		if (Array.isArray(message.displays))
			this.shown = { displays: displaysOf(message.displays), announced: true }
	}

	/** A helper that announces no change is not asked again only for having been let go. */
	protected override disconnected(): void {
		if (this.shown?.announced) this.shown = undefined
	}

	/**
	 * The displays, without asking: the helper's greeting lists them and it announces every change.
	 * One too old for that is asked once, and again when a picture no longer fits its answer.
	 */
	override async listDisplays(signal?: AbortSignal): Promise<readonly A11yDisplay[]> {
		if (signal?.aborted) throw new A11yError('aborted', 'cancelled')
		if (!this.shown) await this.ready()
		if (this.shown) return this.shown.displays
		const displays = await super.listDisplays(signal)
		// The greeting may have come while this was asked, and it is the one that is kept current.
		this.shown ??= { displays, announced: false }
		return this.shown.displays
	}

	/** For a capture that does not fit what was kept: a helper that announces no change is asked again. */
	forgetDisplays(): void {
		if (this.shown && !this.shown.announced) this.shown = undefined
	}

	/** Where the helper writes window captures; created owner-only. */
	useCaptureDir(dir: string): void {
		mkdirSync(dir, { recursive: true, mode: 0o700 })
		this.captureDir = dir
	}

	async permissions(
		options: { readonly prompt?: boolean } = {},
		signal?: AbortSignal,
	): Promise<MacPermissions> {
		const reply = await this.request(
			'permissions',
			options.prompt ? { prompt: true } : {},
			options.prompt ? 20_000 : 5_000,
			signal,
		)
		return {
			accessibility: reply.accessibility === true,
			screenCapture: reply.screenCapture === true,
			app: str(reply.app) || 'Namzu Computer Use',
			bundleId: str(reply.bundleId),
			path: str(reply.path),
			steps: Array.isArray(reply.steps) ? reply.steps.filter((s) => typeof s === 'string') : [],
		}
	}

	async readTree(request: MacTreeRequest, signal?: AbortSignal): Promise<MacTree> {
		const timeoutMs = request.timeoutMs ?? 8_000
		const reply = await this.request(
			'snapshot',
			{
				hwnd: cgWindowId(request.windowId),
				timeoutMs,
				...(request.maxNodes !== undefined ? { maxNodes: request.maxNodes } : {}),
				...(request.maxDepth !== undefined ? { maxDepth: request.maxDepth } : {}),
				...(request.skeleton ? { skeleton: true } : {}),
				...(request.allowChromium ? { allowChromium: true } : {}),
				...(request.root ? { root: request.root } : {}),
			},
			timeoutMs,
			signal,
		)
		const raw = (Array.isArray(reply.nodes) ? reply.nodes : []) as Record<string, unknown>[]
		return {
			windowId: String(cgWindowId(request.windowId)),
			revision: num(reply.rev),
			nodes: raw.map((n) => ({
				...toNode(n),
				fingerprint: fingerprintOf(n.fp),
				...(typeof n.label === 'string' && n.label ? { label: n.label } : {}),
			})),
			total: num(reply.total),
			truncated: reply.truncated === true,
			readMs: num(reply.readMs),
			app: str(reply.app),
			...(typeof reply.bundle === 'string' && reply.bundle ? { bundleName: reply.bundle } : {}),
			title: str(reply.title),
			pid: num(reply.pid),
			...(typeof reply.selectedText === 'string' ? { selectedText: reply.selectedText } : {}),
		}
	}

	async act(
		request: {
			readonly windowId: string | number
			readonly fingerprint: A11yFingerprint
			readonly action: MacControlAction
			readonly value?: string
			readonly reportControlPoint?: boolean
			/** Requires the exact live AX hit. Older helpers must refuse this command. */
			readonly expectedPoint?: { readonly x: number; readonly y: number }
			/** With `expectedPoint`: moving the mouse does not put the press off. */
			readonly actionsOnly?: boolean
		},
		signal?: AbortSignal,
	): Promise<MacActResult> {
		const hwnd = cgWindowId(request.windowId)
		const reply = await this.request(
			request.expectedPoint ? 'invoke_visible' : 'act',
			{
				hwnd,
				fingerprint: request.fingerprint,
				action: request.action,
				...(request.expectedPoint ? { expectedPoint: request.expectedPoint } : {}),
				...(request.actionsOnly ? { actionsOnly: 1 } : {}),
				...(request.value !== undefined ? { value: request.value } : {}),
				...(request.reportControlPoint ? { reportControlPoint: true } : {}),
			},
			10_000,
			signal,
		)
		const point = reply.controlPoint as Record<string, unknown> | undefined
		const controlPoint =
			request.reportControlPoint &&
			reply.done === true &&
			(reply.verified === undefined || reply.verified === true) &&
			point?.hwnd === hwnd &&
			typeof point.x === 'number' &&
			Number.isFinite(point.x) &&
			typeof point.y === 'number' &&
			Number.isFinite(point.y)
				? { x: point.x, y: point.y }
				: undefined
		return {
			done: reply.done === true,
			// An older helper says it was not delivered and names the system's error for a late answer.
			...(reply.done !== true && (reply.delivery === 'unknown' || reply.axError === -25204)
				? { unknown: true as const }
				: {}),
			...(controlPoint ? { controlPoint } : {}),
			...(typeof reply.detail === 'string' ? { detail: reply.detail } : {}),
			...(typeof reply.via === 'string' ? { via: reply.via } : {}),
			...(typeof reply.before === 'string' ? { before: reply.before } : {}),
			...(typeof reply.after === 'string' ? { after: reply.after } : {}),
			...(typeof reply.expected === 'string' ? { expected: reply.expected } : {}),
			...(typeof reply.verified === 'boolean' ? { verified: reply.verified } : {}),
		}
	}

	/**
	 * Every area a window takes up now, menus and floating panels included: what has to be left out
	 * of a picture when its application is off limits. An installed helper older than this answers
	 * with the ordinary window list.
	 */
	async listScreenAreas(signal?: AbortSignal): Promise<readonly ScreenArea[]> {
		return screenAreasOf(await this.listWindows({ includeOwned: true, surfaces: true }, signal))
	}

	/**
	 * How long the person has been still, how many Escape presses there were
	 * since the helper started, the window in front and the pointer. Nothing
	 * here is sent to any window; it is read from the system's own counters.
	 */
	/**
	 * Escape presses on the keyboard itself since the first call; an Escape a program posts never counts.
	 * `onPerson` also gets what the person has pressed, typed and scrolled, when the helper says.
	 */
	async liveEscapes(
		signal?: AbortSignal,
		onPerson?: (activity: LivePersonActivity) => void,
		/** The lease of what is held, renewed by this read. */
		renew?: number,
		/** No screen is shared: the helper counts Escape and does not listen for the person's keys. */
		escapesOnly?: boolean,
	): Promise<number | undefined> {
		const reply = await this.request(
			'live_escapes',
			{ ...(renew === undefined ? {} : { renew }), ...(escapesOnly ? { escapesOnly } : {}) },
			1_000,
			signal,
		)
		const { escapes, actions, actionAgeMs, acting, held } = reply
		const count = (value: unknown): value is number =>
			typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
		if (count(actions) && count(actionAgeMs) && typeof acting === 'boolean') {
			const scopes = personScopes(reply.scopes)
			const kept = liveHeld(held)
			const keys = personKeys(reply.keys)
			const sent = keysSent(reply.sent)
			onPerson?.({
				actions,
				ageMs: actionAgeMs,
				acting,
				...(kept ? { held: kept } : {}),
				...(scopes ? { scopes } : {}),
				...(keys ? { keys } : {}),
				...(sent ? { sent } : {}),
			})
		}
		return count(escapes) ? escapes : undefined
	}

	/** For each shortcut, whether the person's settings give those keys to macOS itself. */
	async shortcutsTaken(
		shortcuts: readonly { code: number; character?: string; modifiers: readonly string[] }[],
	): Promise<boolean[]> {
		const { taken } = await this.request('shortcuts_taken', { shortcuts }, 3_000)
		if (
			!Array.isArray(taken) ||
			taken.length !== shortcuts.length ||
			!taken.every((value): value is boolean => typeof value === 'boolean')
		)
			throw new A11yError('bad_reply', 'The helper did not say which shortcuts macOS uses.')
		return taken
	}

	/** Whether the control at a point, in global points, takes a password. */
	async passwordAt(
		at: { readonly x: number; readonly y: number },
		signal?: AbortSignal,
	): Promise<boolean> {
		const { secret } = await this.request('password_at', { x: at.x, y: at.y }, 3_000, signal)
		return secret === true
	}

	/**
	 * What has the keyboard as a person begins to speak into another app. The helper keeps the place
	 * under `token`, for {@link dictationPlace} and for the text typed there.
	 */
	async dictationTarget(signal?: AbortSignal): Promise<MacDictationTarget> {
		// An app that is asked to name its controls for the first time takes a moment.
		const reply = await this.request('dictation_target', {}, 5_000, signal)
		const { token, accessibility, field, terminal, app, file, pid, hwnd } = reply
		if (typeof token !== 'number' || typeof accessibility !== 'boolean')
			throw new A11yError('bad_reply', 'The helper did not say what has the keyboard.')
		return {
			token,
			accessibility,
			field: dictationFieldOf(field),
			terminal: terminal === true,
			...(typeof app === 'string' && app ? { app } : {}),
			...(typeof file === 'string' && file ? { file } : {}),
			...(typeof pid === 'number' ? { pid } : {}),
			...(typeof hwnd === 'number' ? { windowId: String(hwnd) } : {}),
		}
	}

	/** Whether the place of a dictation still has the keyboard, and what stands before its caret. */
	async dictationPlace(token: number, signal?: AbortSignal): Promise<MacDictationPlace> {
		const reply = await this.request('dictation_place', { token }, 3_000, signal)
		const { accessibility, same, field, before, actionRevision } = reply
		if (typeof same !== 'boolean' || typeof actionRevision !== 'number')
			throw new A11yError('bad_reply', 'The helper did not say where the keyboard is.')
		return {
			accessibility: accessibility === true,
			same,
			field: dictationFieldOf(field),
			actionRevision,
			...(typeof before === 'string' ? { before } : {}),
		}
	}

	/** Mutes the computer's sound until {@link restoreSound}, at the latest until this connection ends. */
	async quietSound(signal?: AbortSignal): Promise<void> {
		await this.request('sound_quiet', {}, 3_000, signal)
	}

	async restoreSound(): Promise<void> {
		// A helper that is gone has put the sound back as it went.
		if (this.isReady) await this.request('sound_restore', {}, 3_000)
	}

	/** Whether the person presses, types or scrolls right now. */
	async personActing(signal?: AbortSignal): Promise<boolean> {
		const { acting } = await this.request('live_person', {}, 3_000, signal)
		return acting === true
	}

	/**
	 * One of Namzu's own cards is going up: the helper remembers what the person has done so far, and
	 * says their action revision. Undefined when the reply does not say both.
	 */
	async openCard(
		signal?: AbortSignal,
	): Promise<{ readonly token: number; readonly actionRevision: number } | undefined> {
		const { token, actionRevision } = await this.request(
			'answer_card',
			{ open: true },
			3_000,
			signal,
		)
		return typeof token === 'number' && typeof actionRevision === 'number'
			? { token, actionRevision }
			: undefined
	}

	/**
	 * A person answered the card {@link openCard} named: when all they did since is the one press of
	 * that answer, the helper leaves it out of their actions from now on.
	 */
	async answerCard(token: number, signal?: AbortSignal): Promise<void> {
		await this.request('answer_card', { token }, 3_000, signal)
	}

	async presence(signal?: AbortSignal): Promise<MacPresence> {
		const reply = await this.request('presence', {}, 3_000, signal)
		const front = reply.front as Record<string, unknown> | null | undefined
		const cursor = reply.cursor as Record<string, unknown> | null | undefined
		const keyboard = reply.keyboard as Record<string, unknown> | null | undefined
		const windowless = reply.windowless as Record<string, unknown> | null | undefined
		return {
			...(windowless && typeof windowless === 'object'
				? { windowless: presenceApp(windowless) }
				: {}),
			...(keyboard && typeof keyboard === 'object'
				? {
						keyboard: { windowId: num(keyboard.windowId), ...presenceApp(keyboard) },
					}
				: {}),
			idleMs: num(reply.idleMs, Number.MAX_SAFE_INTEGER),
			...(typeof reply.inputRevision === 'number' && Number.isSafeInteger(reply.inputRevision)
				? { inputRevision: reply.inputRevision }
				: {}),
			...(typeof reply.actionRevision === 'number' && Number.isSafeInteger(reply.actionRevision)
				? { actionRevision: reply.actionRevision }
				: {}),
			escapes: num(reply.escapes),
			front:
				front && typeof front === 'object' && num(front.windowId) > 0
					? { windowId: num(front.windowId), ...presenceApp(front) }
					: null,
			...(cursor && typeof cursor === 'object'
				? { cursor: { x: num(cursor.x), y: num(cursor.y) } }
				: {}),
		}
	}

	/**
	 * Waits until the person's own key, button or wheel input has been over for `quietMs`, so that a task
	 * it held up can look again. False when Escape was pressed, `signal` ended, `until` (epoch
	 * milliseconds) passed or the helper did not answer. Nothing is sent.
	 */
	async personDone(until: number, signal?: AbortSignal, quietMs = 0): Promise<boolean> {
		try {
			let quietSince: number | undefined
			for (;;) {
				if (Date.now() + PERSON_POLL_MS >= until) return false
				await sleep(PERSON_POLL_MS, undefined, { signal })
				const { acting, escaped } = await this.request('live_person', {}, 3_000, signal)
				if (typeof acting !== 'boolean' || escaped !== false) return false
				if (acting) quietSince = undefined
				else {
					quietSince ??= Date.now()
					if (Date.now() - quietSince >= quietMs) return Date.now() < until
				}
			}
		} catch {
			return false
		}
	}

	/**
	 * The windows that are not on screen: in the Dock, or on another desktop. A helper that does not
	 * list them answers with none.
	 */
	async listAwayWindows(signal?: AbortSignal): Promise<readonly A11yWindow[]> {
		const reply = await this.request('windows', { away: true }, 8_000, signal)
		return windowsOf(reply.away)
	}

	/**
	 * Bring a window forward, or only check the existing keyboard target. With `restore`, a window in
	 * the Dock is taken out and one on another desktop is gone to; without it neither happens.
	 */
	async focus(
		windowId: string | number,
		signal?: AbortSignal,
		verifyOnly = false,
		beforeSend?: () => boolean,
		restore = false,
	): Promise<{ ok: boolean; focusedId: string | null; took?: MacFrontTaken }> {
		const hwnd = cgWindowId(windowId)
		const reply = await this.request(
			'focus',
			{ hwnd, ...(verifyOnly ? { verifyOnly } : {}), ...(restore ? { restore } : {}) },
			8_000,
			signal,
			beforeSend,
		)
		return {
			// The socket's ok bit confirms the RPC completed, even if another window won focus.
			ok: reply.ok === true && reply.focusedId === hwnd,
			focusedId: typeof reply.focusedId === 'number' ? String(reply.focusedId) : null,
			...frontTaken(reply.took),
		}
	}

	/** Gives the front back after {@link focus} took it, unless the person has chosen an app since. */
	async restoreFront(taken: MacFrontTaken): Promise<void> {
		await this.request('restore_front', { ...taken }, 5_000)
	}

	/** Wheel scroll in lines, posted to the window's process; `at` is a global point in physical pixels. */
	async scroll(
		request: {
			readonly windowId?: string | number
			readonly direction: 'up' | 'down' | 'left' | 'right'
			readonly amount: number
			/** Global screen points (not pixels). */
			readonly at?: { readonly x: number; readonly y: number }
			/** The person's actions as of the look this was planned on; once they act, it does not go out. */
			readonly actionRevision?: number
		},
		signal?: AbortSignal,
	): Promise<'before' | undefined> {
		const reply = await this.request(
			'scroll',
			{
				...(request.windowId ? { hwnd: cgWindowId(request.windowId) } : {}),
				direction: request.direction,
				amount: request.amount,
				...(request.at ? { x: request.at.x, y: request.at.y } : {}),
				...(request.actionRevision !== undefined ? { actionRevision: request.actionRevision } : {}),
			},
			5_000,
			signal,
		)
		return reply.stopped === 'before' ? 'before' : undefined
	}

	/** Clicks, double-clicks or drags at global screen points, posted to the window's process. */
	async click(
		request: {
			readonly windowId?: string | number
			readonly x: number
			readonly y: number
			readonly button?: 'left' | 'right'
			readonly count?: number
			readonly verifyPointOwner?: boolean
			readonly to?: { readonly x: number; readonly y: number }
		},
		signal?: AbortSignal,
	): Promise<void> {
		await this.request(
			request.verifyPointOwner ? 'click_foreground_window' : 'click',
			{
				...(request.windowId ? { hwnd: cgWindowId(request.windowId) } : {}),
				x: request.x,
				y: request.y,
				...(request.button ? { button: request.button } : {}),
				...(request.count ? { count: request.count } : {}),
				...(request.to ? { to: request.to } : {}),
			},
			8_000,
			signal,
		)
	}

	/** A single AXPress at a verified live pixel. No synthetic mouse events or alternate actions. */
	async pressAtPoint(
		request: {
			readonly windowId: string
			readonly pid: number
			readonly app: string
			readonly title: string
			readonly bounds: A11yRect
			readonly scale: number
			readonly x: number
			readonly y: number
			readonly revision: number
			/** `revision` counts the person's keys, buttons and wheel only. */
			readonly actionsOnly?: 1
		},
		signal?: AbortSignal,
	): Promise<void> {
		const { windowId, ...target } = request
		const reply = await this.request(
			'press_at_point',
			{ hwnd: cgWindowId(windowId), version: 1, ...target },
			5_000,
			signal,
		)
		if (reply.done !== true || reply.hwnd !== cgWindowId(windowId))
			throw new A11yError('bad_reply', 'The helper could not confirm pointer delivery.')
	}

	/** Dispatch one verified virtual visual press. The reply is not proof of its effect. */
	async pressVisualPoint(
		request: {
			readonly windowId: string
			readonly pid: number
			readonly app: string
			readonly title: string
			readonly bounds: A11yRect
			readonly scale: number
			readonly x: number
			readonly y: number
			readonly revision: number
			/** `revision` counts the person's keys, buttons and wheel only. */
			readonly actionsOnly?: 1
			readonly token: string
			readonly label: string
			readonly expiresAt: number
		},
		signal?: AbortSignal,
	): Promise<'changed' | 'unchanged' | 'unknown'> {
		const { windowId, ...target } = request
		const reply = await this.request(
			'press_visual_point',
			{
				hwnd: cgWindowId(windowId),
				version: 1,
				...target,
			},
			5_000,
			signal,
		)
		if (
			reply.done !== true ||
			reply.hwnd !== cgWindowId(windowId) ||
			(reply.observation !== 'changed' &&
				reply.observation !== 'unchanged' &&
				reply.observation !== 'unknown')
		)
			throw new A11yError('bad_reply', 'The helper could not confirm pointer delivery.')
		return reply.observation
	}

	/** One click at a live point. Resolves once both mouse events were posted, whatever their effect. */
	async pressPoint(
		request: {
			readonly windowId: string
			readonly pid: number
			readonly app: string
			readonly bounds: A11yRect
			readonly scale: number
			readonly x: number
			readonly y: number
			readonly label: string
			readonly expiresAt: number
			readonly named?: true
		},
		signal?: AbortSignal,
	): Promise<void> {
		const { windowId, ...target } = request
		const hwnd = cgWindowId(windowId)
		const reply = await this.request('press_point', { hwnd, version: 1, ...target }, 5_000, signal)
		if (reply.done !== true || reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm pointer delivery.')
	}

	/**
	 * Every command that acts stops with its call, `signal` or else the call being served: the helper is told to
	 * post nothing more, and its own answer is awaited, which says how far the input got. The connection is
	 * shared, so only letting go of the answer would leave the helper typing or clicking on.
	 */
	protected override request(
		cmd: string,
		payload: Record<string, unknown>,
		limitMs: number,
		signal?: AbortSignal,
		beforeSend?: () => boolean,
	): Promise<Record<string, unknown>> {
		// One that names its own stop is already held to it.
		const stop =
			ACTING_COMMANDS.has(cmd) && typeof payload.token !== 'number' && payload.stop === undefined
				? (signal ?? currentCallSignal())
				: undefined
		if (!stop) return super.request(cmd, payload, limitMs, signal, beforeSend)
		return this.stoppableInput(
			cmd,
			payload,
			limitMs,
			undefined,
			() => {
				if (beforeSend && !beforeSend()) return false
				// Bringing a window forward delivers no input; taking one out of the Dock changes something.
				if (cmd !== 'focus' || payload.restore === true) markSent()
				return true
			},
			stop,
		)
	}

	/**
	 * A live input the helper can be told to stop. Once `stop` ends, the helper posts nothing more of it
	 * and lets go of what it holds: an input that had not gone out is refused (`visual_stopped`), and a text
	 * answers how far it got.
	 */
	private async stoppableInput(
		cmd: string,
		params: Record<string, unknown>,
		timeoutMs: number,
		signal: AbortSignal | undefined,
		beforeSend: (() => boolean) | undefined,
		stop: AbortSignal | undefined,
	) {
		if (!stop) return this.request(cmd, params, timeoutMs, signal, beforeSend)
		// Requests run side by side in the helper, so the stop can reach it before the input does.
		const token = randomInt(1, 2 ** 47)
		// A request whose `token` is its grant's names its stop beside it.
		const named = typeof params.token === 'string' ? { stop: token } : { token }
		let out = false
		const halt = () => {
			if (out)
				void this.request('live_drag_stop', { version: 1, token }, LIVE_DRAG_STOP_MS).catch(
					() => undefined,
				)
		}
		stop.addEventListener('abort', halt, { once: true })
		try {
			return await this.request(cmd, { ...params, ...named }, timeoutMs, signal, () => {
				out = !stop.aborted && (beforeSend?.() ?? true)
				return out
			})
		} finally {
			stop.removeEventListener('abort', halt)
		}
	}

	/**
	 * One key for the window that has the keyboard, which must still be `windowId` of `pid` right before it
	 * goes down, or nothing is sent. A key is a virtual key code, or one character that the helper finds on
	 * the keyboard layout selected when it presses, with the shift or option it needs there. A modifier's own
	 * code presses it on its own. A shortcut can also reach macOS or another app that has it, as from a
	 * keyboard. Without `windowId` the app is in front with no window, and only a shortcut goes out. The
	 * reply says when the key opened the system search or went to another desktop.
	 */
	async liveKey(
		request: {
			/** The lease of what is held for it. */
			readonly holding?: number
			readonly windowId?: string
			readonly pid: number
			readonly flags: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
			/** Give this window the keyboard first, as a person's click there would have. */
			readonly take?: boolean
			/** The app is an editor that can hold a terminal, which must not be what has the keyboard. */
			readonly editor?: boolean
			/** The person's actions as of when the window was chosen: once they act, nothing is done. */
			readonly actionRevision?: number
		} & ({ readonly code: number } | { readonly character: string }),
		signal?: AbortSignal,
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<MacLiveKeyEffect> {
		const { windowId, ...rest } = request
		const hwnd = windowId === undefined ? undefined : cgWindowId(windowId)
		const reply = await this.stoppableInput(
			'live_key',
			{ version: LIVE_KEYBOARD_VERSION, ...(hwnd === undefined ? {} : { hwnd }), ...rest },
			3_000,
			signal,
			beforeSend,
			stop,
		)
		if (reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm key delivery.')
		return liveKeyEffect(reply, 'key delivery')
	}

	/** One system shortcut by the key the person's settings give it, while `pid` and `windowId` still have the
	 * keyboard. A shortcut that is turned off is refused (`key_unavailable`). `spotlight` answers once the
	 * search has the keyboard, and presses nothing when it has it already. A desktop shortcut answers once
	 * another desktop shows. One that surely moved nothing, as past the last desktop, is
	 * `desktop_unchanged`; one that did not show what it did is `bad_reply`. */
	async liveHotkey(
		request: {
			readonly name: LiveHotkey
			readonly pid: number
			/** Absent when the app in front has no window. */
			readonly windowId?: string
			readonly expiresAt: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<MacLiveKeyEffect> {
		const { windowId, ...rest } = request
		const reply = await this.stoppableInput(
			'live_hotkey',
			{
				version: LIVE_KEYBOARD_VERSION,
				...(windowId === undefined ? {} : { hwnd: cgWindowId(windowId) }),
				...rest,
			},
			3_000,
			signal,
			beforeSend,
			stop,
		)
		if (reply.done === false && reply.unchanged === true)
			throw new A11yError('desktop_unchanged', 'No other desktop is there to go to.')
		return liveKeyEffect(reply, 'the system shortcut')
	}

	/**
	 * Text for the window that has the keyboard, which must still be `windowId` of `pid` right before each
	 * character. With `app`, that
	 * window must also belong to the app of that name, or nothing is typed (`visual_owner`). Returns the
	 * UTF-16 units that went out: fewer than the text means the helper stopped partway, and `stopped` is
	 * the fixed code word of the check that made it, when the helper names one. `beforeSend` is called
	 * right before the request is written; false keeps it from going out.
	 */
	async liveText(
		request: {
			readonly windowId: string
			readonly pid: number
			readonly text: string
			readonly expiresAt: number
			readonly exclude: readonly number[]
			readonly app?: string
			/** The rest of the text before this one: it goes on only in the control that one went to. */
			readonly continues?: boolean
			/** Give this window the keyboard first, as a person's click there would have. */
			readonly take?: boolean
			/** The app is an editor that can hold a terminal, which must not be what has the keyboard. */
			readonly editor?: boolean
			/** The person's actions as of when the window was chosen: once they act, nothing is done. */
			readonly actionRevision?: number
			/** The `token` of a dictation: the words start only in the control its speaker began in. */
			readonly dictation?: number
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<{ readonly typed: number; readonly stopped?: string }> {
		const { windowId, app, ...rest } = request
		const hwnd = cgWindowId(windowId)
		if (app !== undefined && !validAppName(app))
			throw new A11yError('bad_request', 'An app name must be a plain name.')
		const reply = await this.stoppableInput(
			'live_text',
			{ version: LIVE_KEYBOARD_VERSION, hwnd, ...rest, ...(app !== undefined ? { app } : {}) },
			// As long as the helper gives an input, so that it is the one to stop a text it cannot finish.
			12_000,
			signal,
			beforeSend,
			stop,
		)
		const typed = reply.typed
		if (
			reply.hwnd !== hwnd ||
			typeof typed !== 'number' ||
			!Number.isSafeInteger(typed) ||
			typed < 1 ||
			typed > request.text.length
		)
			throw new A11yError('bad_reply', 'The helper could not confirm text delivery.')
		const stopped = reply.stopped
		return typeof stopped === 'string' && /^[a-z_]{1,32}$/.test(stopped)
			? { typed, stopped }
			: { typed }
	}

	/** What a press at a point, or a key where the keyboard is, would reach: for a question to the
	 * person. Nothing is sent. A helper from before this refuses it. */
	async liveDescribe(
		request: {
			readonly x?: number
			readonly y?: number
			readonly scale?: number
			/** Without a point: the window a key would be sent to. */
			readonly pid?: number
			readonly window?: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
	): Promise<LiveTargetAbout> {
		const reply = await this.request('live_describe', { version: 1, ...request }, 2_000, signal)
		const said = (key: 'app' | 'window' | 'control' | 'dialog' | 'button') => {
			const value = reply[key]
			return typeof value === 'string' && value ? { [key]: value } : {}
		}
		return {
			...said('app'),
			...said('window'),
			...said('control'),
			...said('dialog'),
			...said('button'),
			...(typeof reply.hwnd === 'number' && Number.isSafeInteger(reply.hwnd) && reply.hwnd > 0
				? { hwnd: reply.hwnd }
				: {}),
		}
	}

	/**
	 * The window that a press at a point, in physical pixels of the window list, would go to, as macOS
	 * itself answers it: at any layer, so a menu bar item, the Dock, an open menu, a panel or a
	 * notification counts, and an overlay that lets the pointer through does not. `surface` is true for
	 * anything but an ordinary window. `apps` names every app the press would reach: the window's owner,
	 * the app that answers at the point (Control Center holds the menu bar items of every app) and the
	 * one a Dock icon opens. Undefined where nothing takes a press. Nothing is sent.
	 */
	async liveTarget(
		request: {
			readonly x: number
			readonly y: number
			readonly scale: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
	): Promise<MacLiveTarget | undefined> {
		const { x, y, scale, exclude } = request
		const reply = await this.request(
			'live_target',
			{ version: 1, x, y, scale, exclude },
			3_000,
			signal,
		)
		if (reply.window === null) return
		const window = reply.window as Record<string, unknown> | undefined
		const id = (value: unknown): value is number =>
			typeof value === 'number' && Number.isSafeInteger(value) && value > 0
		const apps = window?.apps
		if (
			!window ||
			typeof window !== 'object' ||
			!id(window.hwnd) ||
			!id(window.pid) ||
			(window.appPid !== undefined && !id(window.appPid)) ||
			typeof window.surface !== 'boolean' ||
			!Array.isArray(apps) ||
			!apps.length ||
			!apps.every((app): app is string => typeof app === 'string')
		)
			throw new A11yError('bad_reply', 'The helper could not name the window at the point.')
		return {
			windowId: String(window.hwnd),
			pids: [...new Set([window.pid, ...(window.appPid !== undefined ? [window.appPid] : [])])],
			apps,
			surface: window.surface,
		}
	}

	/**
	 * One click at a point, physical pixels of the window list, for the window seen there: the left
	 * button unless another is named, with the modifiers in `flags` held for it. With `owner`, that
	 * window's process, the helper looks again when the window moved before anything was posted. Resolves
	 * with the window it went to, and that window's process when the helper names it. `focused` is the
	 * window of that process which kept its focus when the helper brought it to the front.
	 */
	async liveClick(
		request: {
			/** The lease of what is held for it. */
			readonly holding?: number
			readonly windowId: string
			readonly x: number
			readonly y: number
			readonly scale: number
			readonly button?: LiveButton
			readonly flags?: readonly LiveModifier[]
			/** The visible name of the control, where one is known. In a dialog the control must fit it. */
			readonly label?: string
			/** The process of the window, for a click on an ordinary window that names no control. */
			readonly owner?: number
			readonly expiresAt: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<{ readonly hwnd: number; readonly pid?: number; readonly focused?: number }> {
		const { windowId, flags = [], ...rest } = request
		const hwnd = cgWindowId(windowId)
		const reply = await this.stoppableInput(
			'live_click',
			{ version: 1, hwnd, ...rest, flags },
			3_000,
			signal,
			beforeSend,
			stop,
		)
		if (reply.done !== true || reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm click delivery.')
		const { pid, focused } = reply
		if (!(typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff))
			return { hwnd }
		return typeof focused === 'number' && Number.isSafeInteger(focused) && focused > 0
			? { hwnd, pid, focused }
			: { hwnd, pid }
	}

	/**
	 * One drag for the window seen at the first point, physical pixels of the window list: the button goes
	 * down at the first point, moves through the others with the time each leg names (0 for the helper's
	 * own pace) and comes up at the last, with the modifiers in `flags` held throughout. Resolves once the
	 * button came up where the drag ends. A helper refusal before the button went down has a `visual_` code,
	 * or is `aborted`; `drag_input`, `drag_stopped`, `drag_cut` and `drag_system` say the drag stopped
	 * partway, its button already lifted. The helper stops a drag itself on Escape or the person's input.
	 * `signal` keeps a drag from being sent, and stops one that is out: the helper is told to lift the
	 * button where it is. Either way the helper's own answer is awaited, so that no other input goes out
	 * while it may still hold the button.
	 */
	async liveDrag(
		request: {
			readonly windowId: string
			readonly path: readonly { readonly x: number; readonly y: number }[]
			readonly durations: readonly number[]
			readonly scale: number
			readonly button?: LiveButton
			readonly flags?: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
	): Promise<void> {
		const { windowId, path, durations, flags = [], ...rest } = request
		const hwnd = cgWindowId(windowId)
		// Names this drag for its stop. Requests run side by side in the helper, so the stop can reach it
		// before the drag begins; the helper keeps the token for the drag to find.
		const token = randomInt(1, 2 ** 47)
		let out = false
		const stop = () => {
			if (out)
				void this.request('live_drag_stop', { version: 1, token }, LIVE_DRAG_STOP_MS).catch(
					() => undefined,
				)
		}
		signal?.addEventListener('abort', stop, { once: true })
		try {
			const reply = await this.request(
				'live_drag',
				{
					version: 1,
					hwnd,
					...rest,
					path: path.map(({ x, y }) => ({ x, y })),
					durations: [...durations],
					flags,
					token,
				},
				// The checks before the button goes down, the legs (10 seconds at most in all) and a margin.
				LIVE_DRAG_REQUEST_MS,
				undefined,
				() => {
					// Called right before the request is written: from here on, a stop has a drag to stop.
					out = !signal?.aborted && (beforeSend?.() ?? true)
					return out
				},
			)
			if (reply.done !== true || reply.hwnd !== hwnd)
				throw new A11yError('bad_reply', 'The helper could not confirm drag delivery.')
		} finally {
			signal?.removeEventListener('abort', stop)
		}
	}

	/** A wheel input in pixels at a point, physical pixels of the window list, for the window seen there. */
	async liveScroll(
		request: {
			/** The lease of what is held for it. */
			readonly holding?: number
			readonly windowId: string
			readonly x: number
			readonly y: number
			readonly scale: number
			readonly dy: number
			readonly dx: number
			readonly flags: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<void> {
		const { windowId, ...rest } = request
		const hwnd = cgWindowId(windowId)
		const reply = await this.stoppableInput(
			'live_scroll',
			{ version: 1, hwnd, ...rest },
			3_000,
			signal,
			beforeSend,
			stop,
		)
		if (reply.done !== true || reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm wheel delivery.')
	}

	/**
	 * Puts a key or a mouse button down under `lease` and leaves it down. A key names what has the keyboard
	 * as for `liveKey`; a button names a point and its window as for `liveClick`. The helper owns the hold
	 * and lets it go on its own when the lease is not renewed. The reply is awaited even if the input is
	 * stopped, as the hold may be down by then.
	 */
	async liveHold(
		request: {
			readonly lease: number
			readonly opens?: boolean
			readonly windowId?: string
			readonly flags: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
		} & (
			| {
					readonly pid: number
					readonly take?: boolean
					readonly editor?: boolean
					readonly actionRevision?: number
					readonly code?: number
					readonly character?: string
			  }
			| {
					readonly button: LiveButton
					readonly x: number
					readonly y: number
					readonly scale: number
			  }
		),
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<{ readonly hwnd?: number; readonly pid?: number }> {
		const { windowId, ...rest } = request
		const hwnd = windowId === undefined ? undefined : cgWindowId(windowId)
		const reply = await this.stoppableInput(
			'live_hold',
			{
				version: 'button' in request ? 1 : LIVE_KEYBOARD_VERSION,
				...(hwnd === undefined ? {} : { hwnd }),
				...rest,
			},
			3_000,
			undefined,
			beforeSend,
			stop,
		)
		if (reply.done !== true || reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm the hold.')
		const { pid } = reply
		return {
			...(hwnd === undefined ? {} : { hwnd }),
			...(typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 ? { pid } : {}),
		}
	}

	/**
	 * The session's pointer to a point of the window seen there. With `lease` the button held under it is
	 * dragged there, and `drag_input`, `drag_stopped`, `drag_cut` and `drag_system` say it stopped partway
	 * with its button lifted. Without one the window's app gets a pointer movement, for what it shows on
	 * hover. The person's pointer never moves.
	 */
	async liveMove(
		request: {
			readonly windowId: string
			readonly x: number
			readonly y: number
			readonly scale: number
			readonly ms?: number
			readonly lease?: number
			/** A hover's modifiers go out only while what this lease holds still stands. */
			readonly holding?: number
			readonly flags: readonly LiveModifier[]
			readonly expiresAt: number
			readonly exclude: readonly number[]
		},
		beforeSend?: () => boolean,
		stop?: AbortSignal,
	): Promise<void> {
		const { windowId, ...rest } = request
		const hwnd = cgWindowId(windowId)
		const reply = await this.stoppableInput(
			'live_move',
			{ version: 1, hwnd, ...rest },
			// A held button's leg can take as long as a whole drag.
			LIVE_DRAG_REQUEST_MS,
			undefined,
			beforeSend,
			stop,
		)
		if (reply.done !== true || reply.hwnd !== hwnd)
			throw new A11yError('bad_reply', 'The helper could not confirm the pointer move.')
	}

	/**
	 * Lets go of what `lease` holds on this connection, the button first. With `drop` a dragged button
	 * comes up where it is, otherwise where it went down. Resolves once nothing of the lease is down, with
	 * the reason where something was let go before or not as asked.
	 */
	async liveRelease(lease: number, drop = false): Promise<string | undefined> {
		const reply = await this.request(
			'live_release',
			{ version: 1, lease, ...(drop ? { drop } : {}) },
			3_000,
		)
		if (reply.done !== true)
			throw new A11yError('bad_reply', 'The helper could not confirm the release.')
		return typeof reply.lost === 'string' ? reply.lost : undefined
	}

	/** No live session is left, so the helper stops listening for the person's keys. A helper that is
	 * not up is not started for it. */
	async liveEnd(): Promise<void> {
		if (this.isReady) await this.request('live_end', {}, 3_000)
	}

	/** `actionsOnly`: moving the mouse before the press does not put it off. */
	async locateApplicationIcon(
		path: string,
		signal?: AbortSignal,
		actionsOnly?: boolean,
	): Promise<ApplicationIcon> {
		if (!validApplicationPath(path)) throw new A11yError('bad_request', 'Invalid application path.')
		const { x, y, revision } = await this.request(
			'locate_app_icon',
			{ path, ...(actionsOnly ? { actionsOnly: 1 } : {}) },
			5_000,
			signal,
		)
		if (!screenCoordinate(x) || !screenCoordinate(y) || !iconRevision(revision))
			throw new A11yError('bad_reply', 'The helper could not verify a visible application icon.')
		return { x, y, revision }
	}

	async pressApplicationIcon(
		path: string,
		{ x, y, revision }: ApplicationIcon,
		signal?: AbortSignal,
		beforeSend?: () => boolean,
	): Promise<boolean> {
		if (
			!validApplicationPath(path) ||
			!screenCoordinate(x) ||
			!screenCoordinate(y) ||
			!iconRevision(revision)
		)
			throw new A11yError('bad_request', 'Invalid application icon target.')
		const reply = await this.request(
			'press_app_icon',
			{ path, x, y, revision },
			5_000,
			signal,
			beforeSend,
		)
		return reply.done === true && reply.x === x && reply.y === y
	}

	/** No text leaves the helper. The stamp binds the observation to the same
	 * process, control, value and insertion point for the later action. */
	async draftBoundary(
		{ x, y, app, review }: { x: number; y: number; app: string; review?: true },
		signal?: AbortSignal,
		beforeSend?: () => boolean,
	) {
		if (!screenCoordinate(x) || !screenCoordinate(y) || !validAppName(app))
			throw new A11yError('bad_request', 'Invalid dictation target.')
		// Without the flag the helper refuses an editor that needs a review.
		const receipt = await this.request(
			'draft_boundary',
			{ version: 1, x, y, app, ...(review ? { review } : {}) },
			1800,
			signal,
			beforeSend,
		)
		return draftBoundaryReceipt(receipt)
	}

	/** One observation and one confirmation on a dedicated verified connection.
	 * A gesture can focus a field. It never inserts text or authorizes an edit. */
	static async focusDraftAtPoint(
		input: DraftFocusRequest,
		options: { env?: NodeJS.ProcessEnv; signal: AbortSignal },
	) {
		const { app, x, y, expiresAt, current, preview } = input
		const started = Date.now()
		const remaining = expiresAt - started
		const deadline = performance.now() + remaining
		if (
			Object.keys(input).length !== 6 ||
			'text' in input ||
			typeof app !== 'string' ||
			app !== app.trim() ||
			!/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app) ||
			!screenCoordinate(x) ||
			!screenCoordinate(y) ||
			!Number.isSafeInteger(expiresAt) ||
			remaining <= 0 ||
			remaining > 5000 ||
			typeof current !== 'function' ||
			typeof preview !== 'function' ||
			!options.signal
		)
			throw new A11yError('bad_request', 'Invalid draft focus target.')
		const signal = AbortSignal.any([options.signal, AbortSignal.timeout(remaining)])
		const fresh = () => {
			if (signal.aborted || current() !== true) return false
			const now = Date.now()
			return !signal.aborted && now >= started && now < expiresAt && performance.now() < deadline
		}
		if (!fresh()) throw new A11yError('target_changed', 'The draft focus request ended.')
		const { host, accessibility, screenCapture } = await openVerifiedMacHelper({
			env: options.env,
			signal,
		})
		// The general AX client may reconnect after a crash. Never carry a
		// prepared token to another connection, including after an async paint.
		const allowed = () => fresh() && host.isReady
		const check = () => {
			if (!host.isReady) throw new A11yError('helper_exited', 'The draft connection ended.')
			if (!allowed()) throw new A11yError('target_changed', 'The draft focus request ended.')
		}
		try {
			if (!accessibility)
				throw new A11yError(
					'accessibility_denied',
					`Drafts require ${macAccessibilityName()} access.`,
				)
			if (!screenCapture)
				throw new A11yError('screen_capture_denied', 'Drafts require Screen Recording access.')
			check()
			const target = await host.request(
				'prepare_draft_focus',
				{ version: 1, x, y, app, expiresAt },
				5000,
				signal,
				allowed,
			)
			check()
			const { token, hwnd, pid, press } = target
			if (
				!helperToken(token) ||
				!screenCoordinate(target.x) ||
				!screenCoordinate(target.y) ||
				typeof hwnd !== 'number' ||
				!Number.isSafeInteger(hwnd) ||
				hwnd <= 0 ||
				hwnd > 0xffffffff ||
				typeof pid !== 'number' ||
				!Number.isSafeInteger(pid) ||
				pid <= 0 ||
				pid > 0x7fffffff ||
				typeof target.app !== 'string' ||
				target.app.normalize('NFC').toLowerCase() !== app.normalize('NFC').toLowerCase() ||
				typeof press !== 'boolean'
			)
				throw new A11yError('bad_reply', 'The helper could not verify the draft target.')
			const point = { x: target.x, y: target.y }
			if (press) {
				// Closing the panel must also release the connection if painting stalls.
				let stop!: () => void
				const cancelled = new Promise<false>((resolve) => {
					stop = () => resolve(false)
					signal.addEventListener('abort', stop, { once: true })
				})
				try {
					if ((await Promise.race([preview({ ...point }), cancelled])) !== true)
						throw new A11yError('target_changed', 'The draft target preview was not shown.')
				} finally {
					signal.removeEventListener('abort', stop)
				}
			}
			check()
			// Set right before the commit is written: from then on a press may have gone out.
			let committed = false
			// Whatever ends a commit whose press may have gone out says only that: never "nothing
			// happened", which could invite a second press at the same point.
			const unconfirmed = (error: unknown): never => {
				if (!press || !committed || draftPressUnconfirmed(error)) throw error
				throw new A11yError(
					DRAFT_PRESS_UNCONFIRMED,
					'The press may have reached the window. Nothing more is sent.',
					error instanceof A11yError && error.check ? error.check : 'after_press',
				)
			}
			let receipt: Record<string, unknown>
			try {
				receipt = await host.request(
					'commit_draft_focus',
					{ version: 1, token },
					5000,
					signal,
					() => {
						if (!allowed()) return false
						committed = true
						return true
					},
				)
			} catch (error) {
				// The helper's own refusal says whether it pressed and passes on unchanged. Only an answer
				// that was lost, late or failed leaves the press unknown.
				if (error instanceof A11yError && !LOST_ANSWERS.has(error.code)) throw error
				return unconfirmed(error)
			}
			try {
				check()
				if (
					receipt.hwnd !== hwnd ||
					receipt.pid !== pid ||
					receipt.pressed !== press ||
					(receipt.review !== undefined && receipt.review !== true)
				)
					throw new A11yError('bad_reply', 'The helper could not confirm the draft target.')
				return {
					...draftBoundaryReceipt(receipt),
					pressed: press,
					// The window the check verified, so that the text goes to no other.
					hwnd,
					pid,
					// The app draws this editor itself. Only Full access writes into it.
					...(receipt.review === true ? { review: true as const } : {}),
					...point,
				}
			} catch (error) {
				return unconfirmed(error)
			}
		} finally {
			await host.close()
		}
	}

	/** Raise only the window already visible under this point. Never click
	 * inside a terminal or move the caret to satisfy the native draft check. */
	private async focusDraftWindow(
		x: number,
		y: number,
		allowed: () => boolean,
		signal: AbortSignal,
	) {
		const refuse = (): never => {
			throw new A11yError('target_changed', 'The visible Terminal window changed.')
		}
		const current = () => !signal.aborted && this.isReady && allowed() === true
		const visible = async () => {
			if (!current()) return refuse()
			const windows = await this.listWindows({ includeOwned: true }, signal)
			const hits = windows
				.filter(
					({ bounds: b, minimized }) =>
						!minimized && x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height,
				)
				.sort((a, b) => a.z - b.z)
			const win = hits[0]
			if (
				!win ||
				hits[1]?.z === win.z ||
				!Number.isSafeInteger(win.z) ||
				win.z < 0 ||
				win.processName !== 'Terminal' ||
				!Number.isSafeInteger(win.processId) ||
				win.processId <= 0 ||
				win.processId > 0x7fffffff ||
				cgWindowId(win.windowId) > 0xffffffff
			)
				return refuse()
			return win
		}
		if (!current()) return refuse()
		const initial = await this.presence(signal)
		const win = await visible()
		const check = async (focused: boolean) => {
			const seen = await visible()
			const a = seen.bounds
			const b = win.bounds
			if (
				seen.windowId !== win.windowId ||
				seen.processId !== win.processId ||
				seen.title !== win.title ||
				seen.focused !== focused ||
				a.x !== b.x ||
				a.y !== b.y ||
				a.width !== b.width ||
				a.height !== b.height ||
				!current()
			)
				return refuse()
			const now = await this.presence(signal)
			const front = focused
				? { windowId: cgWindowId(win.windowId), pid: win.processId }
				: initial.front
			if (
				!front ||
				now.front?.windowId !== front.windowId ||
				now.front.pid !== front.pid ||
				now.inputRevision !== initial.inputRevision ||
				now.escapes !== initial.escapes ||
				!current()
			)
				return refuse()
		}
		const target = { window: win, recheck: () => check(true) }
		if (win.focused) return target
		if (
			!initial.front ||
			initial.front.windowId === cgWindowId(win.windowId) ||
			initial.inputRevision === undefined ||
			initial.inputRevision < 0 ||
			!current()
		)
			return refuse()
		// Read just the executable for the candidate PID, never arguments or
		// the terminal's contents. The native grant checks the bundle as well.
		const identity = await runCommand(
			'/bin/ps',
			['-ww', '-p', String(win.processId), '-o', 'comm='],
			{
				timeoutMs: 500,
				env: { LC_ALL: 'C' },
			},
		)
		if (
			identity.timedOut ||
			identity.exitCode !== 0 ||
			identity.stdout.toString().trim() !==
				'/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal'
		)
			return refuse()
		await check(false)
		if (
			!(await this.focus(win.windowId, signal, false, current)).ok ||
			!current() ||
			!(await this.focus(win.windowId, signal, true, current)).ok
		)
			return refuse()
		await check(true)
		return target
	}

	/** Only the initial Terminal observation may raise a window. Later reads
	 * must verify the original stamp without changing focus. */
	static async readDraftBoundary(
		{
			x,
			y,
			app,
			focusIfNeeded,
		}: { x: number; y: number; app: string; focusIfNeeded?: () => boolean },
		options: { env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
	) {
		const { signal } = options
		const { host, accessibility, screenCapture } = await openVerifiedMacHelper(options)
		try {
			if (!accessibility || !screenCapture || !host.isReady)
				throw new A11yError('unavailable', 'Dictation requires a verified active display.')
			if (focusIfNeeded === undefined) return await host.draftBoundary({ x, y, app }, signal)
			if (
				!signal ||
				typeof focusIfNeeded !== 'function' ||
				typeof app !== 'string' ||
				app.toLowerCase() !== 'terminal' ||
				!screenCoordinate(x) ||
				!screenCoordinate(y)
			)
				throw new A11yError('bad_request', 'Invalid Terminal dictation target.')
			const target = await host.focusDraftWindow(x, y, focusIfNeeded, signal)
			const current = () => !signal.aborted && host.isReady && focusIfNeeded() === true
			if (!current()) throw new A11yError('target_changed', 'The Terminal window changed.')
			const boundary = await host.draftBoundary({ x, y, app: 'Terminal' }, signal, current)
			await target.recheck()
			return boundary
		} finally {
			await host.close()
		}
	}

	/** Prepare one reviewed insertion on a dedicated, verified helper connection.
	 * Terminal is the default. Another app needs the stamp of its focus check. */
	static async prepareTerminalDraft(
		{ x, y, text, stamp, literal, focusIfNeeded, app = 'Terminal' }: TerminalDraftRequest,
		{ env, signal }: { env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
	): Promise<{
		x: number
		y: number
		insert: (signal: AbortSignal) => Promise<boolean>
		close: () => Promise<void>
	}> {
		if (
			!screenCoordinate(x) ||
			!screenCoordinate(y) ||
			!validDraftText(text) ||
			!validAppName(app) ||
			(app !== 'Terminal' && stamp === undefined) ||
			(literal !== undefined &&
				(literal !== true || typeof stamp !== 'string' || !/^[0-9a-f]{64}$/u.test(stamp)))
		)
			throw new A11yError('bad_request', 'Invalid Terminal draft or target point.')
		const grant = await MacA11yHost.prepareFieldEdit(
			{ x, y, text, stamp, literal, app, focusIfNeeded },
			{ env, signal },
		)
		return { x: grant.x, y: grant.y, insert: grant.commit, close: grant.close }
	}

	/** Preview a single whole-field clear. The text stays inside the native helper. */
	static async prepareClearDraft(
		{ x, y, app }: { x: number; y: number; app: string },
		options: { env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
	) {
		if (
			!screenCoordinate(x) ||
			!screenCoordinate(y) ||
			typeof app !== 'string' ||
			app.trim() !== app ||
			!/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app) ||
			/^(terminal|iterm2?|wezterm|alacritty|ghostty|kitty|warp)(?:\.app)?$/iu.test(app)
		)
			throw new A11yError('bad_request', 'Invalid draft target.')
		const grant = await MacA11yHost.prepareFieldEdit({ x, y, app }, options)
		return {
			x: grant.x,
			y: grant.y,
			characters: grant.characters,
			clear: grant.commit,
			close: grant.close,
		}
	}

	private static async prepareFieldEdit(
		{
			x,
			y,
			app: expected,
			text,
			stamp,
			literal,
			focusIfNeeded,
		}: {
			x: number
			y: number
			app: string
			text?: string
			stamp?: string
			literal?: true
			focusIfNeeded?: () => boolean
		},
		{ env, signal }: { env?: NodeJS.ProcessEnv; signal?: AbortSignal },
	) {
		const clearing = text === undefined
		const terminal = expected === 'Terminal'
		const { host, accessibility, screenCapture } = await openVerifiedMacHelper({ env, signal })
		let used = false
		const close = async () => {
			used = true
			signal?.removeEventListener('abort', close)
			await host.close()
		}
		// The general AX client can reconnect after a helper exit. Neither the
		// draft text nor its token may go to a replacement connection.
		const requireConnection = () => {
			if (!host.isReady) throw new A11yError('helper_exited', 'The draft connection ended.')
		}
		try {
			if (!accessibility)
				throw new A11yError(
					'accessibility_denied',
					`Drafts require ${macAccessibilityName()} access.`,
				)
			if (!screenCapture)
				throw new A11yError('screen_capture_denied', 'Drafts require Screen Recording access.')
			requireConnection()
			const focus = !clearing && stamp === undefined ? focusIfNeeded : undefined
			if (focus && !signal) throw new A11yError('bad_request', 'Live focus requires cancellation.')
			let window: A11yWindow | undefined
			if (focus && signal) {
				try {
					window = (await host.focusDraftWindow(x, y, focus, signal)).window
				} catch (error) {
					if (signal.aborted || (error instanceof A11yError && error.code === 'aborted'))
						throw error
					throw new A11yError(
						'target_changed',
						'Focus the visible Terminal message input and try again.',
					)
				}
			}
			requireConnection()
			const preview = await host.request(
				clearing ? 'prepare_clear_draft' : 'prepare_terminal_draft',
				clearing
					? { version: 1, x, y, app: expected }
					: { version: 1, x, y, text, ...(terminal ? {} : { app: expected }) },
				5_000,
				signal,
				focus ? () => focus() === true : undefined,
			)
			if (stamp !== undefined) {
				const current = await host.draftBoundary(
					{ x, y, app: expected, ...(terminal ? {} : { review: true as const }) },
					signal,
				)
				if (current.stamp !== stamp || (literal !== true && !current.atEnd))
					throw new A11yError('target_changed', 'The message input changed before review.')
			}
			signal?.throwIfAborted()
			const { token, hwnd, pid, app } = preview
			const characters = clearing ? preview.characters : 0
			if (
				!helperToken(token) ||
				(window && (hwnd !== cgWindowId(window.windowId) || pid !== window.processId)) ||
				typeof app !== 'string' ||
				app.normalize('NFC').toLowerCase() !== expected.normalize('NFC').toLowerCase() ||
				(!clearing && terminal && app !== 'Terminal') ||
				typeof characters !== 'number' ||
				!Number.isSafeInteger(characters) ||
				(clearing && (characters < 1 || characters > 2000)) ||
				typeof hwnd !== 'number' ||
				!Number.isSafeInteger(hwnd) ||
				hwnd <= 0 ||
				hwnd > 0xffffffff ||
				typeof pid !== 'number' ||
				!Number.isSafeInteger(pid) ||
				pid <= 0 ||
				pid > 0x7fffffff ||
				!screenCoordinate(preview.x) ||
				!screenCoordinate(preview.y)
			)
				throw new A11yError('bad_reply', 'The helper could not verify the draft target.')
			signal?.addEventListener('abort', close, { once: true })
			return {
				x: preview.x,
				y: preview.y,
				characters,
				close,
				async commit(insertSignal: AbortSignal) {
					if (used) throw new A11yError('closed', 'This draft is no longer available.')
					used = true
					signal?.removeEventListener('abort', close)
					try {
						const live = signal ? AbortSignal.any([signal, insertSignal]) : insertSignal
						live.throwIfAborted()
						requireConnection()
						const reply = await host.request(
							clearing ? 'clear_draft' : 'insert_terminal_draft',
							clearing ? { version: 1, token } : { version: 1, token, text },
							5_000,
							live,
						)
						live.throwIfAborted()
						if (reply.done !== true || typeof reply.verified !== 'boolean')
							throw new A11yError('bad_reply', 'The helper could not confirm the draft edit.')
						return reply.verified
					} finally {
						await close()
					}
				},
			}
		} catch (error) {
			await close()
			throw error
		}
	}

	/**
	 * Types `text` into the window, or without one into whatever has the keyboard. With `actionRevision`, the
	 * person's actions as of the look it was planned on, it stops once they act again. Undefined once all of
	 * it was posted. With `onReadBack` the field with the keyboard is read afterwards and the answer is
	 * handed to it; a helper that cannot read back calls it not at all.
	 */
	async typeText(
		request: {
			readonly windowId?: string | number
			readonly text: string
			readonly actionRevision?: number
			readonly onReadBack?: (state: MacTypedState) => void
		},
		signal?: AbortSignal,
		beforeSend?: () => boolean,
	): Promise<MacTypingStop | undefined> {
		const result = await this.request(
			'type',
			{
				...(request.windowId ? { hwnd: cgWindowId(request.windowId) } : {}),
				text: request.text,
				...(request.actionRevision !== undefined ? { actionRevision: request.actionRevision } : {}),
				...(request.onReadBack ? { readBack: true } : {}),
			},
			// Text goes key by key and the app is asked between keys, so a slow one gets the longer. The
			// helper also waits a moment after each tab or return before it goes on.
			10_000 +
				request.text.length * 8 +
				(request.text.match(/[\t\n\v\f\r\u0085\u2028\u2029]/gu)?.length ?? 0) * 60,
			signal,
			beforeSend,
		)
		if (beforeSend && result.done !== true)
			throw new A11yError('bad_reply', 'The helper could not confirm text delivery.')
		const state = result.readBack
		if (state === 'there' || state === 'missing' || state === 'unknown') request.onReadBack?.(state)
		return typingStop(result)
	}

	/** `code` is a virtual key code, `character` one character to find on the keyboard layout. */
	async pressKey(
		request: {
			readonly windowId?: string | number
			readonly code?: number
			readonly character?: string
			readonly flags: readonly string[]
			/** The person's actions as of the look this was planned on; once they act, it does not go out. */
			readonly actionRevision?: number
		},
		signal?: AbortSignal,
	): Promise<'before' | undefined> {
		const reply = await this.request(
			'key',
			{
				...(request.windowId ? { hwnd: cgWindowId(request.windowId) } : {}),
				...(request.code !== undefined ? { code: request.code } : {}),
				...(request.character !== undefined ? { character: request.character } : {}),
				flags: request.flags,
				...(request.actionRevision !== undefined ? { actionRevision: request.actionRevision } : {}),
			},
			5_000,
			signal,
		)
		return reply.stopped === 'before' ? 'before' : undefined
	}

	/** One window as a PNG, whatever is in front of it. Needs Screen Recording. */
	async captureWindow(
		windowId: string | number,
		signal?: AbortSignal,
		/** `actions`: the point press revision counts no pointer movement. */
		pointPress: boolean | 'actions' = false,
	): Promise<MacCapture> {
		if (!this.captureDir)
			throw new A11yError('unavailable', 'the accessibility host has no capture folder')
		const reply = await this.request(
			'capture_window',
			{
				hwnd: cgWindowId(windowId),
				dir: this.captureDir,
				...(pointPress ? { pointPress: 1 } : {}),
				...(pointPress === 'actions' ? { actionsOnly: 1 } : {}),
			},
			15_000,
			signal,
		)
		const path = str(reply.path)
		if (!path.startsWith(this.captureDir.endsWith(sep) ? this.captureDir : this.captureDir + sep))
			throw new A11yError('bad_reply', 'the helper named a capture outside its folder')
		try {
			return {
				data: await readFile(path),
				width: num(reply.width),
				height: num(reply.height),
				via: str(reply.via),
				...captureMetadata(reply),
			}
		} finally {
			await unlink(path).catch(() => undefined)
		}
	}

	/** A verified foreground sample stays in memory and never falls back to a display capture. */
	async sampleFocusedWindow(
		windowId: string,
		pid: number,
		title: string,
		pointPress: boolean | 'actions' = false,
	): Promise<MacCapture | undefined> {
		const reply = await this.request(
			'sample_focused_window',
			{
				hwnd: cgWindowId(windowId),
				pid,
				title,
				...(pointPress ? { pointPress: 1 } : {}),
				...(pointPress === 'actions' ? { actionsOnly: 1 } : {}),
			},
			15_000,
		)
		const png = str(reply.png)
		if (!png || png.length > Math.ceil((8 * 1024 * 1024) / 3) * 4) return undefined
		return {
			data: Buffer.from(png, 'base64'),
			width: num(reply.width),
			height: num(reply.height),
			via: 'screencapturekit',
			...captureMetadata(reply),
		}
	}

	async selfCheck(signal?: AbortSignal): Promise<MacSelfCheck> {
		const reply = await this.request('selfcheck', {}, 8_000, signal)
		const checks = (Array.isArray(reply.checks) ? reply.checks : []) as Record<string, unknown>[]
		return {
			checks: checks.map((c) => ({
				name: str(c.name),
				ok: c.ok === true,
				detail: str(c.detail),
			})),
			pid: num(reply.pid),
			build: str(reply.build),
			path: str(reply.path),
			os: str(reply.os),
		}
	}

	/**
	 * The helper reads, acts on and watches a small window of its own and reports each step. Needs no
	 * permission (an app may read itself), so it tells a broken helper from a missing grant.
	 */
	async selfTest(signal?: AbortSignal): Promise<MacSelfCheck['checks']> {
		const reply = await this.request('selftest', {}, 25_000, signal)
		const checks = (Array.isArray(reply.checks) ? reply.checks : []) as Record<string, unknown>[]
		return checks.map((c) => ({
			name: str(c.name),
			ok: c.ok === true,
			detail: str(c.detail),
		}))
	}

	/** The rectangle as the helper reports it, for callers that read raw replies. */
	static rect(value: unknown): A11yRect {
		const r = Array.isArray(value) ? value : []
		return { x: num(r[0]), y: num(r[1]), width: num(r[2]), height: num(r[3]) }
	}
}

export interface MacA11yFactoryOptions {
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	/** Default true. `false` starts nothing, whatever the environment says. */
	readonly enabled?: boolean
	readonly onNotice?: (notice: string) => void
	/** Takes what is only true while a build runs; {@link onNotice} takes it when absent. */
	readonly onProgress?: (notice: string) => void
	/** The signal of the start this handle belongs to: it ends a build or a wait for the helper. */
	readonly signal?: AbortSignal
	/** For tests: a helper that is not the real one. */
	readonly spawnHelper?: () => A11yProcess
	/** By default the signed app for this Namzu home. */
	readonly ensure?: (options: EnsureMacHelperOptions) => Promise<MacHelperPaths>
}

/** The macOS accessibility host plus the step that builds its helper. */
export interface MacA11yHandle {
	readonly host: MacA11yHost
	/**
	 * Builds the helper when it is not built yet and starts it. Resolves with
	 * why it cannot (no compiler, no desktop session) instead of throwing.
	 */
	prepare(): Promise<
		{ readonly ok: true } | { readonly ok: false; readonly reason: string; readonly code?: string }
	>
}

/**
 * The accessibility host for this Mac, or undefined when it is turned off
 * (`NAMZU_COMPUTER_USE_A11Y=off`) or this is not macOS. Nothing is built or
 * started until `prepare()`.
 */
export function createMacA11yHost(options: MacA11yFactoryOptions = {}): MacA11yHandle | undefined {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	if (options.enabled === false || a11yDisabledByEnv(env)) return undefined
	if (platform !== 'darwin' && !options.spawnHelper) return undefined
	let paths: MacHelperPaths | undefined
	let building: Promise<MacHelperPaths> | undefined
	const ensure = (): Promise<MacHelperPaths> => {
		building ??= (options.ensure ?? ensureMacHelper)({
			env,
			...(options.onNotice ? { onNotice: options.onNotice } : {}),
			...(options.onProgress ? { onProgress: options.onProgress } : {}),
			...(options.signal ? { signal: options.signal } : {}),
		}).then(
			(p) => {
				paths = p
				return p
			},
			(error: unknown) => {
				building = undefined
				throw error
			},
		)
		return building
	}
	const host = new MacA11yHost({
		// A real helper may need a first compile before it can start; the compile has its own wait.
		startTimeoutMs: 60_000,
		spawnHelper:
			options.spawnHelper ??
			(() =>
				socketProcess(async () => {
					const p = paths ?? (await ensure())
					return connectMacHelper({
						paths: p,
						env,
						...(options.signal ? { signal: options.signal } : {}),
					})
				})),
	})
	return {
		host,
		async prepare() {
			if (options.spawnHelper)
				return (await host.ready())
					? { ok: true }
					: { ok: false, reason: 'the helper did not answer' }
			try {
				const p = await ensure()
				host.useCaptureDir(p.captures)
				if (await host.ready()) return { ok: true }
				return {
					ok: false,
					reason:
						'the macOS helper did not start; it must be launched from a logged-in desktop session',
				}
			} catch (error) {
				return {
					ok: false,
					reason: error instanceof Error ? error.message : String(error),
					...(error instanceof A11yError ? { code: error.code } : {}),
				}
			}
		},
	}
}

/**
 * Where the windows are, read by the Mac helper, for a shared screen that has to leave
 * applications out. Undefined where there is no helper. Nothing is built or started until the
 * first read; `close` lets the helper go.
 */
export function createMacScreenAreaReader(
	options: MacA11yFactoryOptions & {
		/** Only a helper that is already built is used; where there is none, there is no reader. */
		readonly builtOnly?: boolean
	} = {},
):
	| {
			read(signal?: AbortSignal): Promise<readonly ScreenArea[]>
			close(): Promise<void>
	  }
	| undefined {
	const built = options.builtOnly ? builtMacHelper(options.env ?? process.env) : undefined
	if (options.builtOnly && !built) return undefined
	// The paths found are the ones used: a read never goes on to build or sign.
	const handle = createMacA11yHost(built ? { ...options, ensure: async () => built } : options)
	if (!handle) return undefined
	return {
		read: (signal) => handle.host.listScreenAreas(signal),
		close: () => handle.host.close(),
	}
}

/** What had the keyboard as a person began to speak into another app. */
export interface MacDictationTarget {
	/** Names this place to the helper. */
	readonly token: number
	readonly accessibility: boolean
	/** `password` also while macOS keeps keys from others, as for a password field. */
	readonly field: 'text' | 'password' | 'none'
	/** A terminal inside an editor has the keyboard. */
	readonly terminal: boolean
	/** The name the system shows for the app, and its file name where that is another one. */
	readonly app?: string
	readonly file?: string
	readonly pid?: number
	readonly windowId?: string
}

/** The same place, asked about once the person has finished speaking. */
export interface MacDictationPlace {
	readonly accessibility: boolean
	/** The same app, window and field have the keyboard. */
	readonly same: boolean
	readonly field: 'text' | 'password' | 'none'
	/** The two characters before the caret, where the field says. */
	readonly before?: string
	readonly actionRevision: number
}

function dictationFieldOf(value: unknown): MacDictationTarget['field'] {
	return value === 'text' || value === 'password' ? value : 'none'
}

/** What a dictation into another app asks of the Mac helper. */
export interface MacDictationHelper {
	/** Builds and starts the helper where that is needed. False where it cannot run. */
	prepare(): Promise<boolean>
	target(signal?: AbortSignal): Promise<MacDictationTarget>
	place(token: number, signal?: AbortSignal): Promise<MacDictationPlace>
	personActing(signal?: AbortSignal): Promise<boolean>
	/** Types at the caret as key events, never Return or Tab. `typed` counts UTF-16 units. */
	type(
		request: Parameters<MacA11yHost['liveText']>[0] & {
			readonly dictation: number
		},
		signal?: AbortSignal,
	): Promise<{ readonly typed: number; readonly stopped?: string }>
	/** As {@link DictationHelper.quietSound}. */
	quietSound(signal?: AbortSignal): Promise<void>
	restoreSound(): Promise<void>
	close(): Promise<void>
}

/** Undefined where there is no helper. Nothing is built or started until the first question. */
export function createMacDictationHelper(
	options: MacA11yFactoryOptions = {},
): MacDictationHelper | undefined {
	let handle = createMacA11yHost(options)
	if (!handle) return undefined
	const connected = async (): Promise<MacA11yHost> => {
		handle ??= createMacA11yHost(options)
		if (!handle) throw new A11yError('disabled', 'The macOS accessibility helper is disabled.')
		const current = handle
		const prepared = await current.prepare()
		if (prepared.ok) return current.host
		// A helper that ended twice stays off in its client: the next question takes a new one.
		if (handle === current) handle = undefined
		await current.host.close()
		throw new A11yError(prepared.code ?? 'unavailable', prepared.reason)
	}
	return {
		prepare: () =>
			connected().then(
				() => true,
				() => false,
			),
		target: async (signal) => (await connected()).dictationTarget(signal),
		place: async (token, signal) => (await connected()).dictationPlace(token, signal),
		personActing: async (signal) => (await connected()).personActing(signal),
		type: async (request, signal) => (await connected()).liveText(request, signal),
		...soundInTurn(
			async (signal) => (await connected()).quietSound(signal),
			// Nothing is started to restore what no running helper holds.
			async () => handle?.host.restoreSound(),
		),
		async close() {
			const current = handle
			handle = undefined
			await current?.host.close()
		},
	}
}

/** Verify the running helper against the prepared app before sharing any draft text. */
async function openVerifiedMacHelper({
	env,
	signal,
	built,
}: {
	env?: NodeJS.ProcessEnv
	signal?: AbortSignal
	/** A helper found already built: it is used as it is, and nothing is built. */
	built?: MacHelperPaths
}) {
	signal?.throwIfAborted()
	let bundle: string | undefined
	const handle = createMacA11yHost({
		env,
		async ensure(build) {
			const paths = built ?? (await ensureMacHelper(build))
			signal?.throwIfAborted()
			if (!lstatSync(paths.bundle).isDirectory() || !lstatSync(paths.executable).isFile())
				throw new A11yError('helper_mismatch', 'The installed macOS helper is not a regular app.')
			bundle = resolve(paths.bundle)
			return paths
		},
	})
	if (!handle) throw new A11yError('disabled', 'The macOS accessibility helper is disabled.')
	try {
		const prepared = await handle.prepare()
		signal?.throwIfAborted()
		if (!prepared.ok) throw new A11yError(prepared.code ?? 'unavailable', prepared.reason)
		const reply = await handle.host.permissions({ prompt: false }, signal)
		signal?.throwIfAborted()
		if (
			!bundle ||
			reply.bundleId !== MAC_HELPER_BUNDLE_ID ||
			(reply.path !== bundle && reply.path !== realpathSync(bundle))
		)
			throw new A11yError('helper_mismatch', 'The running macOS helper is not the prepared app.')
		return {
			host: handle.host,
			bundle,
			accessibility: reply.accessibility,
			screenCapture: reply.screenCapture,
		}
	} catch (error) {
		await handle.host.close()
		throw error
	}
}

/**
 * Prepare the same helper as a computer task and read both switches without asking for access.
 * The bundle a person can drag into System Settings comes from the build, never from the socket.
 * `olderHelper` is there when a missing permission may be on for a helper compiled here before the
 * carried one: its row in the list has to go before the carried one can be added.
 */
export async function readMacHelperPermissions(options: { env?: NodeJS.ProcessEnv } = {}): Promise<{
	bundle: string
	accessibility: boolean
	screenCapture: boolean
	olderHelper?: true
}> {
	const { host, ...permissions } = await openVerifiedMacHelper(options)
	await host.close()
	const missing = !permissions.accessibility || !permissions.screenCapture
	return missing && olderMacHelper(options.env ?? process.env)
		? { ...permissions, olderHelper: true }
		: permissions
}

/**
 * Gives the Mac helper its place in the Dock and the app switcher for as long as this connection is
 * held, for the app in which the person opened computer use. It starts a built helper and never builds
 * one: `undefined` where there is none. `show` is a click on the tile or "Show" in its menu; `stop` is
 * "Stop" there, or a Quit, after which the helper waits about a second for the connection to be let go
 * and ends. `ended` says that there is no place, without the returned function having been called:
 * `held` is true when one had been given and the helper then went without a word, as when it is ended
 * from outside, and false when none was given, also by a helper too old to have one. A helper that
 * refuses because it is quitting is asked once more after it has gone. Returns what lets go of it.
 */
export function holdMacDock(options: {
	env?: NodeJS.ProcessEnv
	show(): void
	stop(quit: boolean): void
	ended(held: boolean): void
}): (() => void) | undefined {
	const env = options.env ?? process.env
	const paths = a11yDisabledByEnv(env) ? undefined : builtMacHelper(env)
	if (!paths) return
	let released = false
	let current: A11yProcess | undefined
	const claim = (again: boolean) => {
		let held = false
		let quitting = false
		const helper = socketProcess(() => connectMacHelper({ paths, env }))
		current = helper
		helper.onExit(() => {
			if (quitting && again && !released) claim(false)
			else options.ended(held)
		})
		helper.onLine((line) => {
			let message: {
				id?: unknown
				ok?: unknown
				code?: unknown
				event?: unknown
				quit?: unknown
			}
			try {
				message = JSON.parse(line) as typeof message
			} catch {
				return
			}
			if (message.event === 'show') options.show()
			else if (message.event === 'stop') options.stop(message.quit === true)
			else if (message.id !== 1) return
			else if (message.ok === true) held = true
			else if (message.code === 'dock_quitting') quitting = true
			else {
				helper.kill()
				options.ended(false)
			}
		})
		helper.write(JSON.stringify({ id: 1, cmd: 'dock' }))
	}
	claim(true)
	return () => {
		released = true
		current?.kill()
	}
}

/** The keys that can be held to speak, as the Mac helper names them. */
export const MAC_HOLD_KEYS = [
	'right-command',
	'right-option',
	'right-control',
	'right-shift',
	'fn',
] as const

export type MacHoldKey = (typeof MAC_HOLD_KEYS)[number]

/**
 * Tells of one key being held. The Mac helper watches that key, and no other, only while this
 * connection is held. It starts a built helper and never builds one: `undefined` where there is none.
 * `down` and `up` are the key itself; `other` says that another key came while it was held, or that
 * macOS began to hide keys. `ended` says that the watch is over without the returned function having
 * been called, as when the helper goes. Returns what ends the watch.
 */
export function watchMacHoldKey(options: {
	env?: NodeJS.ProcessEnv
	key: MacHoldKey
	down(): void
	up(): void
	other(): void
	ended(): void
}): (() => void) | undefined {
	const env = options.env ?? process.env
	const paths = a11yDisabledByEnv(env) ? undefined : builtMacHelper(env)
	if (!paths) return
	let released = false
	const helper = socketProcess(() => connectMacHelper({ paths, env }))
	helper.onExit(() => {
		if (!released) options.ended()
	})
	helper.onLine((line) => {
		if (released) return
		let message: { id?: unknown; ok?: unknown; event?: unknown; state?: unknown }
		try {
			message = JSON.parse(line) as typeof message
		} catch {
			return
		}
		if (message.event === 'hold_key') {
			if (message.state === 'down') options.down()
			else if (message.state === 'up') options.up()
			else if (message.state === 'other') options.other()
		} else if (message.id === 1 && message.ok !== true) {
			// Refused: there is no watch, and the connection has nothing more to say.
			released = true
			helper.kill()
			options.ended()
		}
	})
	helper.write(JSON.stringify({ id: 1, cmd: 'hold_key', key: options.key }))
	return () => {
		released = true
		helper.kill()
	}
}

/** A shortcut an app would register for itself: one key, named as `key` of a computer task names
 * it, and its modifiers. */
export interface MacShortcut {
	readonly key: string
	readonly modifiers: readonly ('command' | 'control' | 'option' | 'shift')[]
}

/**
 * For each shortcut, whether the person's settings give those keys to macOS itself, read by the Mac
 * helper. Nothing is built and no access is asked for: `undefined` where the helper is not built yet.
 * macOS does not say which keys another app holds. Rejects for a key with no key code.
 */
export async function readMacSystemShortcuts(
	shortcuts: readonly MacShortcut[],
	options: { env?: NodeJS.ProcessEnv } = {},
): Promise<boolean[] | undefined> {
	const asked = shortcuts.map(({ key, modifiers }) => ({
		code: keyEventOf(key).code,
		...([...key].length === 1 ? { character: key } : {}),
		modifiers,
	}))
	const built = builtMacHelper(options.env ?? process.env)
	if (!built) return
	const { host } = await openVerifiedMacHelper({ ...options, built })
	try {
		return await host.shortcutsTaken(asked)
	} finally {
		await host.close()
	}
}

/**
 * For the live panel. Pass backing pixels and the exact single-line draft.
 * Show the returned global desktop point and text for consent before calling
 * insert once. Always close a declined preview. Insertion never sends Return.
 */
export const prepareMacTerminalDraft = MacA11yHost.prepareTerminalDraft

/** One reviewed clear for the same unchanged, focused macOS field. */
export const prepareMacClearDraft = MacA11yHost.prepareClearDraft

/** Focus the verified field at the given backing pixels. The preview and
 * returned position are global macOS points. A separate grant governs edits. */
export const focusMacDraftAtPoint = MacA11yHost.focusDraftAtPoint

/** No application text is returned. Coordinates are global backing pixels.
 * Only the trusted panel can supply a live Terminal focus check and cancellation. */
export const readMacDraftBoundary = MacA11yHost.readDraftBoundary
