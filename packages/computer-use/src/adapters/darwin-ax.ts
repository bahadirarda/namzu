import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type {
	ActionDelivery,
	ComputerUseSettleRequest,
	ComputerUseSettleResult,
	FocusWindowResult,
	Rect,
	ScreenArea,
	UiActFailureCode,
	UiActResult,
	UiElement,
	UiElementAction,
	UiSnapshot,
	UiSnapshotOptions,
	WindowBinding,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'
import { namesBeside } from '../a11y/field-names.js'
import type { A11ySeq, A11yWindow } from '../a11y/interface.js'
import { A11yError } from '../a11y/interface.js'
import { LOST_ANSWERS, cgWindowId } from '../a11y/macos.js'
import type {
	MacA11yHost,
	MacControlAction,
	MacFrontTaken,
	MacNode,
	MacTree,
	MacTypedState,
	MacTypingStop,
} from '../a11y/macos.js'
import { waitForRest } from '../a11y/rest.js'
import {
	PERSON_CUT_TEXT,
	PERSON_USED_TEXT,
	TARGET_CHANGED_TEXT,
	TARGET_CUT_TEXT,
	TYPING_CUT_TEXT,
	TYPING_STOPPED_TEXT,
} from '../presence/notice.js'
import { currentCallSignal } from '../util/call-scope.js'
import { decodePngSize } from './png.js'

/** A window with more shown controls than this is returned as an outline. */
const OUTLINE_THRESHOLD = 400
/** The most controls an outline shows; the rest are counted, not listed. */
const OUTLINE_BUDGET = 300
/** The most children of one element an outline lists; a long list is opened as a region. */
const OUTLINE_PER_PARENT = 20
/** The children of a region opened by itself that one page lists. */
const OUTLINE_PAGE = 60
/** The most nodes one read asks the helper for. */
const READ_MAX_NODES = 3_000
// Native and Chromium chat composers can sit 33 levels deep in small trees.
// Keep the total node limit and read deadline independent of depth.
const READ_MAX_DEPTH = 40
const READ_TIMEOUT_MS = 8_000
// A valid write near picture expiry may still be publishing its AX value.
const DRAFT_READBACK_MS = 1_000
// A slow tree read or a pause for review must not leave a pointer over a stale field.
const FIELD_HINT_MS = 1_000
/** Refs the model holds; the oldest are forgotten past this. */
const MAX_REFS = 6_000

/** Containers that say nothing: passed through, their children take their place. */
const TRANSPARENT_ROLES: ReadonlySet<string> = new Set([
	'AXGroup',
	'AXUnknown',
	'AXLayoutArea',
	'AXLayoutItem',
])
const TEXT_INPUT_ROLES: ReadonlySet<string> = new Set([
	'AXTextField',
	'AXTextArea',
	'AXComboBox',
	'AXSearchField',
	'AXSecureTextField',
])

interface RefEntry {
	readonly windowId: string
	readonly node: MacNode
	/** The ref names a region of hidden children, not a control to act on. */
	readonly region: boolean
}

interface CaptureFrame {
	readonly captureId: string
	readonly window: WindowInfo
	readonly width: number
	readonly height: number
	readonly desktopScale: number
	readonly pointPressRevision?: number
	readonly pointPressToken?: string
	readonly modifiersClear: boolean
	/** Named without a picture. Only the live point it was named for may use it. */
	readonly bound?: true
}

/** Global screen points sent to macOS. Window clicks need not move the person's cursor. */
export interface MacPointer {
	readonly kind: 'move' | 'click' | 'drag' | 'scroll' | 'control'
	readonly x: number
	readonly y: number
}

export type MacPointerPreview = (
	point: { x: number; y: number },
	foregroundTyping?: boolean,
) => Promise<boolean>

/** A move previews a target. Press feedback is reserved for actual delivery. */
export function reportPointer(
	listener: ((point: MacPointer) => void) | undefined,
	kind: MacPointer['kind'],
	{ x, y }: { readonly x: number; readonly y: number },
): void {
	if (!listener || currentCallSignal()?.aborted || !Number.isFinite(x) || !Number.isFinite(y))
		return
	try {
		void Promise.resolve(listener({ kind, x, y })).catch(() => undefined)
	} catch {
		// A display failure must never change an input's outcome.
	}
}

export interface LiveVisualTarget {
	readonly windowId: string
	readonly pid: number
	/** Dimensions of the SDK tool image, which may be smaller than the captured PNG. */
	readonly imageWidth: number
	readonly imageHeight: number
	/** Global backing pixels, in the same coordinate system as window bounds. */
	readonly x: number
	readonly y: number
	readonly label: string
	readonly expiresAt: number
	/** Set only by the trusted host, for a single bound click under Full Access. It needs no picture. */
	readonly pointMode?: true
	/** The approval is newer than the picture, so a name at the point has to fit `label`. */
	readonly named?: true
	/** Host-only evidence that the visual press was refused before dispatch. */
	readonly onRefused?: (cause?: string) => void
	/** `sent` means that the click went out and its effect was not looked at. */
	readonly onPosted?: (observation: 'changed' | 'unchanged' | 'unknown' | 'sent') => void
	/** Called once, right before a `pointMode` click is sent. False means it may no longer go out. */
	readonly claim?: () => boolean
}

type VisualRefusalCause = 'frame' | 'owner' | 'input' | 'surface' | 'label' | 'patch' | 'event'

/** Helper codes that prove a visual press was refused before any input. */
const VISUAL_REFUSALS: ReadonlyMap<string, VisualRefusalCause> = new Map([
	['visual_frame', 'frame'],
	['visual_owner', 'owner'],
	['visual_input', 'input'],
	['visual_surface', 'surface'],
	['visual_label', 'label'],
	['visual_patch', 'patch'],
	['visual_event', 'event'],
])

/** Other answers the helper gives only before it sends anything. */
const PRE_DISPATCH_CODES: ReadonlySet<string> = new Set([
	'unknown_command',
	'bad_request',
	'pointer_target_unverified',
	'window_gone',
	'accessibility_denied',
	'password_field',
])

const UNCERTAIN_PRESS: WindowInputResult = {
	delivery: 'delivered_unverified',
	retrySafety: 'unsafe',
	detail: 'Pointer delivery is uncertain. Check the result before any further action.',
	// It may have gone out or not: what was planned after it does not run.
	interrupted: true,
}

/** An input whose answer was lost after it was asked for may have gone out: it is never told as not sent. */
function lostInput(error: unknown): WindowInputResult | undefined {
	if (!(error instanceof A11yError) || error.code === 'aborted') return
	if (!LOST_ANSWERS.has(error.code) && error.code !== 'bad_reply') return
	return {
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		detail: 'The input may have been sent; look at the window before repeating it.',
		interrupted: true,
	}
}

/** A single panel request. Coordinates are global backing pixels, like window bounds. */
export interface LiveDraftTarget {
	/** Required for a draft formatted using a local insertion point. */
	readonly stamp?: string
	readonly windowId: string
	readonly pid: number
	readonly x: number
	readonly y: number
	readonly expiresAt: number
	readonly app: string
	readonly text: string
	/** One-use host grant. Only the final socket guard may claim a draft. */
	readonly claimDraftWrite?: () => boolean
	readonly onPosted?: (verified: boolean) => void
}

export interface MacAxSurfaceOptions {
	readonly host: MacA11yHost
	/** Panel window pointer actions must verify the visible point's process before delivery. */
	readonly verifyPointerOwner?: boolean
	readonly liveVisualTarget?: () => LiveVisualTarget | undefined
	readonly liveDraftTarget?: () => LiveDraftTarget | undefined
	readonly onPointer?: (point: MacPointer) => void
	readonly previewPointer?: MacPointerPreview
	/** Captured pixels per point of the main display; the adapter binds its own after construction. */
	readonly scale: () => Promise<number>
	/** A key combination as a virtual key code and modifier names; throws on one it cannot press. */
	readonly keyEvent: (combo: string) => { readonly code: number; readonly flags: readonly string[] }
	/**
	 * Asks whether the person is working in that window: a sentence when the
	 * action must wait (nothing was sent), undefined when it may go. Absent,
	 * actions go at once. `requested` marks a click the person asked for at this point.
	 */
	readonly quiet?: (
		windowId: string,
		app: string,
		requested?: true,
		takesFront?: true,
	) => Promise<string | undefined>
	/** True where the person's own input holds input up: moving the mouse then puts none of it off. */
	readonly personHolds?: boolean
	/** The person's actions as of the last look, where text must stop once they act again. */
	readonly personRevision?: () => number | undefined
	/** For tests. */
	readonly now?: () => number
	/** Waits between looks at a panel that is still listing a folder; for tests. */
	readonly wait?: (ms: number) => Promise<void>
}

const stripAx = (role: string): string => role.replace(/^AX/i, '').toLowerCase()

function windowInfo(w: A11yWindow): WindowInfo {
	return {
		id: String(cgWindowId(w.windowId)),
		title: w.title,
		app: w.processName,
		...(w.bundleName ? { bundleName: w.bundleName } : {}),
		pid: w.processId,
		bounds: w.bounds,
		focused: w.focused,
		minimized: w.minimized,
		...(w.otherDesktop ? { otherDesktop: true } : {}),
	}
}

function failure(code: UiActFailureCode, detail: string): UiActResult {
	return { ok: false, delivery: 'not_delivered', retrySafety: 'safe', code, detail }
}

function contains(b: Rect, x: number, y: number): boolean {
	return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height
}

function sameForegroundWindow(expected: WindowInfo, current: WindowInfo): boolean {
	const a = expected.bounds
	const b = current.bounds
	return (
		expected.focused &&
		!expected.minimized &&
		current.focused &&
		!current.minimized &&
		current.id === expected.id &&
		current.pid === expected.pid &&
		current.app === expected.app &&
		current.title === expected.title &&
		a.x === b.x &&
		a.y === b.y &&
		a.width === b.width &&
		a.height === b.height
	)
}

function focusedField(frame: CaptureFrame, tree: MacTree): MacNode | undefined {
	const { window, desktopScale } = frame
	if (
		tree.truncated ||
		tree.windowId !== window.id ||
		tree.pid !== window.pid ||
		tree.app !== window.app ||
		tree.title !== window.title ||
		!Number.isFinite(desktopScale) ||
		desktopScale <= 0
	)
		return
	const fields = tree.nodes.filter((n) => n.focused && TEXT_INPUT_ROLES.has(n.role))
	const field = fields[0]
	if (fields.length !== 1 || !field?.enabled || field.offscreen || secureField(field)) return
	const b = field.bounds
	const x = b.x + b.width / 2
	const y = b.y + b.height / 2
	if (!(b.width > 0 && b.height > 0 && contains(window.bounds, x, y))) return
	return field
}

function fieldCenter(frame: CaptureFrame, { bounds: b }: MacNode) {
	return {
		x: (b.x + b.width / 2) / frame.desktopScale,
		y: (b.y + b.height / 2) / frame.desktopScale,
	}
}

/** Text the helper could not send, all of it or the rest of it, in its own words. */
function unsentText(error: unknown): WindowInputResult | undefined {
	if (!(error instanceof A11yError)) return
	if (error.code === 'input_not_sent')
		return { delivery: 'not_delivered', retrySafety: 'safe', detail: error.message }
	if (error.code === 'input_partial')
		return {
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
			detail: error.message,
			interrupted: true,
		}
	return
}

/** What is said of text that all went out, from what the field read afterwards. */
function typedOutcome(state: MacTypedState | undefined): WindowInputResult {
	// A helper that reads nothing back says nothing more than that it was sent.
	if (!state) return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
	return {
		delivery: state === 'there' ? 'delivered_verified' : 'delivered_unverified',
		retrySafety: 'unsafe',
		detail: {
			there: 'The typed words stand in the field.',
			missing: 'The field with the keyboard does not show the typed words.',
			unknown: 'Whether the typed words stand in a field cannot be known from here.',
		}[state],
	}
}

/** Text that did not all go out, in the words of its cause. */
function typingCut({ stopped, cause, typed, total }: MacTypingStop): WindowInputResult {
	const [before, partway] = {
		person: [PERSON_USED_TEXT, PERSON_CUT_TEXT],
		target: [TARGET_CHANGED_TEXT, TARGET_CUT_TEXT],
		stop: [TYPING_STOPPED_TEXT, TYPING_CUT_TEXT],
	}[cause]
	if (stopped === 'before')
		return { delivery: 'not_delivered', retrySafety: 'safe', detail: before }
	const count = total === undefined ? '' : ` ${typed} of ${total} characters went out.`
	return {
		delivery: 'delivered_unverified',
		retrySafety: 'unsafe',
		detail: `${partway}${count}`,
		interrupted: true,
	}
}

/** A key or a wheel step that the person's own input kept from going out. */
function personCut(): WindowInputResult {
	return { delivery: 'not_delivered', retrySafety: 'safe', detail: PERSON_USED_TEXT }
}

function typingRefusal(): WindowInputResult {
	return {
		delivery: 'not_delivered',
		retrySafety: 'safe',
		detail:
			'The focused text field or request changed or could not be verified. Nothing was typed.',
	}
}

function validDraft(frame: CaptureFrame, draft: LiveDraftTarget, text: string) {
	const { window } = frame
	const remaining = draft.expiresAt - Date.now()
	if (
		!Number.isSafeInteger(draft.expiresAt) ||
		remaining <= 0 ||
		remaining > 5000 ||
		draft.windowId !== window.id ||
		(draft.stamp !== undefined &&
			(typeof draft.stamp !== 'string' || !/^[0-9a-f]{64}$/u.test(draft.stamp))) ||
		!draft.app ||
		draft.app !== window.app ||
		!Number.isSafeInteger(draft.pid) ||
		draft.pid <= 0 ||
		draft.pid !== window.pid ||
		!Number.isFinite(draft.x) ||
		!Number.isFinite(draft.y) ||
		!contains(window.bounds, draft.x, draft.y) ||
		typeof text !== 'string' ||
		!text.trim() ||
		text !== draft.text ||
		text.length > 240 ||
		/[\p{C}\p{Default_Ignorable_Code_Point}]|[^\S ]/u.test(text)
	)
		return false
	// The existing helper posts chunks of 16 UTF-16 units. Never split a surrogate pair.
	for (let i = 15; i < text.length; i += 16) {
		if (text.charCodeAt(i) >= 0xd800 && text.charCodeAt(i) <= 0xdbff) return false
	}
	return true
}

/** An AX focus flag alone can also identify a read-only terminal or custom canvas. */
function editableAt(tree: MacTree, field: MacNode, draft: LiveDraftTarget): boolean {
	const { runtimeId, processStart, role } = field.fingerprint
	if (
		!runtimeId ||
		!Number.isFinite(processStart) ||
		processStart <= 0 ||
		role !== field.role ||
		!['AXTextArea', 'AXTextField', 'AXSearchField'].includes(role) ||
		!field.actions.includes('value') ||
		field.value === undefined ||
		field.value.length >= 2000 ||
		tree.selectedText ||
		field.selected ||
		!contains(field.bounds, draft.x, draft.y) ||
		tree.nodes.some(
			(other) =>
				other !== field &&
				(other.fingerprint.runtimeId === runtimeId ||
					(!other.offscreen &&
						contains(other.bounds, draft.x, draft.y) &&
						(TEXT_INPUT_ROLES.has(other.role) || other.actions.includes('invoke')))),
		)
	)
		return false
	let node: MacNode | undefined = field
	while (node) {
		if (
			tree.nodes[node.index] !== node ||
			!node.enabled ||
			secureField(node) ||
			/password|passcode|passwort|parola|şifre|sifre/iu.test(
				[node.role, node.name, node.className].join(' '),
			)
		)
			return false
		if (node.parent === -1) return node.index === 0
		if (node.parent >= node.index) return false
		node = tree.nodes[node.parent]
	}
	return false
}

function sameInput(a: MacNode, b: MacNode) {
	return (
		isDeepStrictEqual(a.fingerprint, b.fingerprint) &&
		a.name === b.name &&
		a.role === b.role &&
		a.className === b.className &&
		isDeepStrictEqual(a.bounds, b.bounds)
	)
}

/** Only an exact insertion counts. Finding the requested text somewhere isn't sufficient. */
function inserted(before: string | undefined, after: string | undefined, text: string) {
	if (before === undefined || after === undefined || after.length !== before.length + text.length)
		return false
	for (let i = after.indexOf(text); i >= 0; i = after.indexOf(text, i + 1)) {
		if (after.slice(0, i) + after.slice(i + text.length) === before) return true
	}
	return false
}

/** Older helpers return a depth-first tree. Overlapping candidates are safe
 * only when all of them lie on one ancestor chain. Never choose by area. */
function pressableAt(nodes: readonly MacNode[], x: number, y: number): MacNode | undefined {
	const matches = nodes.filter(
		(n) =>
			!n.offscreen &&
			contains(n.bounds, x, y) &&
			(n.actions.some((action) => action !== 'scroll') ||
				TEXT_INPUT_ROLES.has(n.role) ||
				/^AX(Button|Link|CheckBox|RadioButton|Tab|MenuItem|PopUpButton)$/u.test(n.role)),
	)
	const hit = matches.at(-1)
	if (!hit?.actions.includes('invoke') || !hit.fingerprint.runtimeId) return
	// The old helper indexes controls by runtime ID. A duplicate anywhere in
	// the tree could redirect the press to the last registered control.
	if (nodes.some((n) => n !== hit && n.fingerprint.runtimeId === hit.fingerprint.runtimeId)) return
	let remaining = matches.length
	let node: MacNode | undefined = hit
	while (node) {
		if (nodes[node.index] !== node || !node.enabled) return
		if (node.offscreen && !TRANSPARENT_ROLES.has(node.role)) return
		if (node === matches[remaining - 1]) remaining--
		if (node.parent === -1) return remaining === 0 && node.index === 0 ? hit : undefined
		if (node.parent >= node.index) return
		node = nodes[node.parent]
	}
	return undefined
}

/** macOS usually exposes a secure field as AXTextField with an AXSubrole. */
function secureField(node: MacNode): boolean {
	return node.role === 'AXSecureTextField' || node.className === 'AXSecureTextField'
}

function statesOf(node: MacNode, sayOff: boolean): string[] {
	const states: string[] = []
	if (secureField(node)) states.push('secure')
	if (!node.enabled) states.push('disabled')
	if (node.focused) states.push('focused')
	if (node.selected) states.push('selected')
	if (node.toggle === 'on') states.push('checked')
	else if (sayOff && node.toggle === 'off') states.push('unchecked')
	else if (node.toggle === 'mixed') states.push('mixed')
	if (node.expand === 'expanded' || node.expand === 'collapsed') states.push(node.expand)
	// A sheet or a dialog window takes all input until it is answered.
	if (
		node.role === 'AXSheet' ||
		node.className === 'AXDialog' ||
		node.className === 'AXSystemDialog'
	)
		states.push('modal')
	return states
}

function actionsOf(node: MacNode): UiElementAction[] {
	const out: UiElementAction[] = []
	for (const a of node.actions) {
		if (a === 'invoke') out.push('invoke')
		else if (a === 'value' && !secureField(node)) out.push('set_value')
		else if (a === 'toggle') out.push('toggle')
		else if (a === 'selectionItem') out.push('select')
		else if (a === 'expandCollapse') out.push('expand', 'collapse')
		else if (a === 'scrollIntoView') out.push('scroll_into_view')
	}
	if (TEXT_INPUT_ROLES.has(node.role) && !out.includes('focus')) out.push('focus')
	return out
}

function refFor(windowId: string, node: MacNode): string {
	const digest = createHash('sha1')
		.update(`${windowId}|${node.fingerprint.runtimeId}`)
		.digest('hex')
	return `ax${digest.slice(0, 8)}`
}

/**
 * macOS windows and accessibility for the macOS adapter, answered by the
 * helper app. A ref names a control by its fingerprint, not by one reading:
 * it survives snapshots, and when the control is rebuilt the helper finds it
 * again by id, name and place, or says `STALE_REF` / `AMBIGUOUS_TARGET`.
 */
export class MacAxSurface {
	private readonly refs = new Map<string, RefEntry>()
	private readonly frames = new Map<string, CaptureFrame>()
	private readonly consumedDrafts = new WeakSet<LiveDraftTarget | CaptureFrame>()
	private checkingInput = false
	/** One-use geometry from the keyboard safety check. Never retain field text or use this to target input. */
	private fieldHint?: { captureId: string; x: number; y: number; expires: number }
	/** The application of each window seen, for the words said when a press waits for the person. */
	private readonly apps = new Map<string, string>()
	private readonly marks = new Map<string, A11ySeq>()
	private captureCounter = 0

	private scaleOf: () => Promise<number>

	constructor(private readonly options: MacAxSurfaceOptions) {
		this.scaleOf = options.scale
	}

	/** Uses the adapter's own pixels-per-point, which a capture keeps exact. */
	bindScale(scale: () => Promise<number>): void {
		this.scaleOf = scale
	}

	async close(): Promise<void> {
		await this.host.close()
	}

	release(): void {
		this.host.release()
	}

	private get host(): MacA11yHost {
		return this.options.host
	}

	private async previewPoint(
		{ x, y }: { x: number; y: number },
		foregroundTyping = false,
	): Promise<boolean> {
		const signal = currentCallSignal()
		if (signal?.aborted || !Number.isFinite(x) || !Number.isFinite(y)) return false
		const preview = this.options.previewPointer
		if (!preview) {
			reportPointer(this.options.onPointer, 'move', { x, y })
			return !signal?.aborted
		}
		try {
			return (await preview({ x, y }, foregroundTyping)) === true && !signal?.aborted
		} catch {
			return false
		}
	}

	async listWindows(): Promise<readonly WindowInfo[]> {
		const windows = (await this.host.listWindows({ includeOwned: true })).map(windowInfo)
		for (const w of windows) this.apps.set(w.id, w.app)
		return windows
	}

	/** Every window on screen, whatever its layer. */
	async listScreenAreas(): Promise<readonly ScreenArea[]> {
		return this.host.listScreenAreas()
	}

	/** Windows in the Dock or on another desktop; see {@link focusWindow}, which brings one back. */
	async listAwayWindows(): Promise<readonly WindowInfo[]> {
		const windows = (await this.host.listAwayWindows()).map(windowInfo)
		for (const w of windows) this.apps.set(w.id, w.app)
		return windows
	}

	/** A request for this window: it may be in the Dock or on another desktop. */
	async focusWindow(id: string | number): Promise<FocusWindowResult> {
		this.fieldHint = undefined
		const result = await this.host.focus(String(cgWindowId(id)), undefined, false, undefined, true)
		return {
			ok: result.ok,
			focusedId: result.focusedId,
			...(result.ok
				? {}
				: {
						detail: 'macOS did not put that window in front; another app may be holding the focus',
					}),
		}
	}

	private async windowById(id: string | number): Promise<WindowInfo> {
		const wanted = String(cgWindowId(id))
		const found = (await this.listWindows()).find((w) => w.id === wanted)
		if (!found)
			throw new Error(`window ${wanted} is not on screen; list the windows again and pick one`)
		return found
	}

	async captureWindow(id: string): Promise<WindowScreenshotResult> {
		const window = await this.windowById(id)
		const shot = this.options.verifyPointerOwner
			? await this.host.captureWindow(window.id, currentCallSignal(), this.pointPressMode())
			: await this.host.captureWindow(window.id)
		return this.publishCapture(window, shot, await this.scaleOf())
	}

	/** Window pixels map one to one, so the live point needs no conversion through a picture. */
	async bindWindow(id: string): Promise<WindowBinding> {
		const window = await this.windowById(id)
		const desktopScale = await this.scaleOf()
		const captureId = `mac-${window.id}-${++this.captureCounter}`
		const { width, height } = window.bounds
		this.frames.set(window.id, {
			captureId,
			window,
			desktopScale,
			modifiersClear: false,
			bound: true,
			width,
			height,
		})
		return { desktopScale, width, height, window, captureId }
	}

	async isFocusedWindow(expected: WindowInfo): Promise<boolean> {
		const current = await this.windowById(expected.id)
		const a = expected.bounds
		const b = current.bounds
		return (
			current.focused &&
			!current.minimized &&
			current.pid === expected.pid &&
			current.title === expected.title &&
			a.x === b.x &&
			a.y === b.y &&
			a.width === b.width &&
			a.height === b.height &&
			(await this.host.focus(expected.id, undefined, true)).ok
		)
	}

	async sampleFocusedWindow(
		window: WindowInfo,
	): Promise<(() => WindowScreenshotResult) | undefined> {
		if (!(await this.isFocusedWindow(window)) || currentCallSignal()?.aborted) return undefined
		const shot = this.options.verifyPointerOwner
			? await this.host.sampleFocusedWindow(
					window.id,
					window.pid,
					window.title,
					this.pointPressMode(),
				)
			: await this.host.sampleFocusedWindow(window.id, window.pid, window.title)
		if (!shot) return
		const scale = await this.scaleOf()
		return () => this.publishCapture(window, shot, scale)
	}

	private publishCapture(
		window: WindowInfo,
		shot: Awaited<ReturnType<MacA11yHost['captureWindow']>>,
		desktopScale: number,
	): WindowScreenshotResult {
		const size = decodePngSize(shot.data) ?? {
			width: shot.width,
			height: shot.height,
		}
		const captureId = `mac-${window.id}-${++this.captureCounter}`
		this.frames.set(window.id, {
			captureId,
			window,
			desktopScale,
			pointPressRevision: shot.pointPressRevision,
			pointPressToken: shot.pointPressToken,
			modifiersClear: shot.modifiers?.length === 0,
			width: size.width,
			height: size.height,
		})
		return {
			desktopScale,
			...(shot.capturedAtMs !== undefined ? { capturedAtMs: shot.capturedAtMs } : {}),
			...(shot.modifiers !== undefined ? { modifiers: shot.modifiers } : {}),
			data: shot.data,
			mimeType: 'image/png',
			width: size.width,
			height: size.height,
			window,
			captureId,
			captureCoverage:
				shot.via === 'screencapturekit' ? 'window only' : 'window only (screencapture)',
		}
	}

	/** How a capture counts the person's input until the press planned on it. */
	private pointPressMode(): true | 'actions' {
		return this.options.personHolds ? 'actions' : true
	}

	private actionsOnly(): { actionsOnly?: 1 } {
		return this.pointPressMode() === 'actions' ? { actionsOnly: 1 } : {}
	}

	private plannedActions(): { actionRevision?: number } {
		const revision = this.options.personRevision?.()
		return revision === undefined ? {} : { actionRevision: revision }
	}

	/** Global screen points for a pixel of the capture. */
	private async pointOf(
		frame: CaptureFrame,
		x: number,
		y: number,
	): Promise<{ x: number; y: number }> {
		const scale = await this.scaleOf()
		const b = frame.window.bounds
		const ratioX = frame.width > 0 ? b.width / frame.width : 1
		const ratioY = frame.height > 0 ? b.height / frame.height : 1
		return { x: (b.x + x * ratioX) / scale, y: (b.y + y * ratioY) / scale }
	}

	/** Consume the frame before yielding to the overlay. A new capture or a
	 * different window under the cursor invalidates a pending preview. */
	private async previewPress(
		frame: CaptureFrame,
		point: { x: number; y: number },
		onCause?: (cause: VisualRefusalCause) => void,
		direct = false,
	): Promise<boolean> {
		const { window, desktopScale } = frame
		if (this.frames.get(window.id) !== frame) {
			onCause?.('frame')
			return false
		}
		this.frames.delete(window.id)
		const capture = this.captureCounter
		if (!(await this.previewPoint(point))) return false
		if (!this.options.previewPointer) return true
		// For a live point the helper reads the window itself, right before it posts.
		const covers =
			direct ||
			// A failed window listing is not evidence of another owner.
			(await this.stillCoversPoint(frame, point.x * desktopScale, point.y * desktopScale).catch(
				() => undefined,
			))
		if (covers !== true) {
			if (covers === false) onCause?.('owner')
			return false
		}
		if (capture !== this.captureCounter) {
			onCause?.('frame')
			return false
		}
		return !currentCallSignal()?.aborted
	}

	private refusal(visual?: LiveVisualTarget) {
		const signal = currentCallSignal()
		const onRefused = visual?.onRefused
		return (detail: string, cause?: VisualRefusalCause): WindowInputResult => {
			if (onRefused && !signal?.aborted) {
				try {
					void Promise.resolve(cause ? onRefused(cause) : onRefused()).catch(() => undefined)
				} catch {
					/* Observation reporting cannot change delivery. */
				}
			}
			return { delivery: 'not_delivered', retrySafety: 'safe', detail }
		}
	}

	/**
	 * One click at the point a live session chose. The helper reads the window and the control
	 * right before it posts, so nothing here captures, compares or waits for an effect.
	 */
	private async pressLivePoint(
		frame: CaptureFrame,
		visual: LiveVisualTarget,
	): Promise<WindowInputResult> {
		const { window: target, desktopScale: scale } = frame
		const signal = currentCallSignal()
		const refuse = this.refusal(visual)
		const changed = 'The target changed or is covered. Check the window again.'
		const now = Date.now()
		if (
			this.frames.get(target.id) !== frame ||
			visual.windowId !== target.id ||
			!target.pid ||
			visual.pid !== target.pid ||
			!Number.isFinite(scale) ||
			scale <= 0 ||
			!Number.isFinite(visual.x) ||
			!Number.isFinite(visual.y) ||
			!contains(target.bounds, visual.x, visual.y) ||
			!Number.isSafeInteger(visual.expiresAt) ||
			visual.expiresAt <= now ||
			visual.expiresAt > now + 5000 ||
			typeof visual.label !== 'string' ||
			!visual.label.trim() ||
			visual.label.length > 160 ||
			/[\p{C}\p{Zl}\p{Zp}]/u.test(visual.label)
		)
			return refuse(changed)
		const point = { x: visual.x / scale, y: visual.y / scale }
		const proposal = { ...visual }
		let cause: VisualRefusalCause | undefined
		const previewed = await this.previewPress(
			frame,
			point,
			(value) => {
				cause = value
			},
			true,
		)
		if (!previewed) return refuse(changed, cause)
		try {
			if (
				proposal.expiresAt <= Date.now() ||
				!isDeepStrictEqual(this.options.liveVisualTarget?.(), proposal) ||
				// From here on the click may be on its way, so the picture's age no longer ends the turn.
				proposal.claim?.() === false
			)
				return refuse(changed, 'frame')
		} catch {
			return refuse(changed)
		}
		const { pid } = target
		const press = () =>
			this.host.pressPoint(
				{
					windowId: target.id,
					pid,
					app: target.app,
					bounds: target.bounds,
					scale,
					...point,
					label: proposal.label,
					expiresAt: proposal.expiresAt,
					...(proposal.named === true ? { named: true as const } : {}),
				},
				signal,
			)
		try {
			// A refusal for the person's own input is not sent again: it was aimed on an older picture.
			await press()
		} catch (error) {
			if (signal?.aborted) throw error
			// The helper can only answer with these before it posts. A malformed reply or a lost
			// connection leaves delivery uncertain.
			const refusal = error instanceof A11yError ? VISUAL_REFUSALS.get(error.code) : undefined
			if (error instanceof A11yError && (refusal || PRE_DISPATCH_CODES.has(error.code)))
				return refuse(error.message, refusal)
			return UNCERTAIN_PRESS
		}
		try {
			proposal.onPosted?.('sent')
		} catch {
			/* Observation reporting cannot change delivery. */
		}
		reportPointer(this.options.onPointer, 'control', point)
		return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
	}

	/**
	 * A single left click in older helpers posts a system-wide mouse move.
	 * Resolve the requested pixel to one pressable control in the same window
	 * instead. Never fall through to a global click or retry a press.
	 */
	private async virtualPress(
		frame: CaptureFrame,
		x: number,
		y: number,
		visual?: LiveVisualTarget,
	): Promise<WindowInputResult> {
		const target = frame.window
		const signal = currentCallSignal()
		const refuse = this.refusal(visual)
		const changed = 'The target changed or is covered. Check the foreground window again.'
		if (
			!target.focused ||
			target.minimized ||
			!target.pid ||
			!contains({ x: 0, y: 0, width: frame.width, height: frame.height }, x, y)
		)
			return refuse(changed)
		const b = target.bounds
		const px = b.x + (x * b.width) / frame.width
		const py = b.y + (y * b.height) / frame.height
		const revision = frame.pointPressRevision
		if (visual) {
			// Replay both center-based projections: backing -> tool image -> PNG.
			// A downscaled tool pixel can cover two adjacent backing pixels.
			const matchesAxis = (
				position: number,
				origin: number,
				size: number,
				image: number,
				png: number,
				pixel: number,
			) => {
				if (
					![position, origin, size].every(Number.isFinite) ||
					size <= 0 ||
					!Number.isSafeInteger(image) ||
					image < 1 ||
					image > 16384 ||
					!Number.isSafeInteger(png) ||
					png < 1 ||
					!Number.isSafeInteger(pixel) ||
					pixel < 0 ||
					pixel >= png
				)
					return false
				const offset = position - origin
				if (offset < 0 || offset >= size) return false
				const projected = Math.min(image - 1, Math.floor(((offset + 0.5) * image) / size))
				const mapped = Math.min(size - 1, Math.floor(((projected + 0.5) * size) / image))
				const expected = Math.min(png - 1, Math.floor(((projected + 0.5) * png) / image))
				return pixel === expected && Math.abs(offset - mapped) <= 1
			}
			const scale = frame.desktopScale
			const now = Date.now()
			if (
				revision === undefined ||
				!Number.isSafeInteger(revision) ||
				revision < 0 ||
				!frame.pointPressToken ||
				!Number.isFinite(scale) ||
				scale <= 0 ||
				this.frames.get(target.id) !== frame ||
				visual.windowId !== target.id ||
				visual.pid !== target.pid ||
				!Number.isFinite(visual.x) ||
				!Number.isFinite(visual.y) ||
				!matchesAxis(visual.x, b.x, b.width, visual.imageWidth, frame.width, x) ||
				!matchesAxis(visual.y, b.y, b.height, visual.imageHeight, frame.height, y) ||
				!Number.isSafeInteger(visual.expiresAt) ||
				visual.expiresAt <= now ||
				visual.expiresAt > now + 5000 ||
				typeof visual.label !== 'string' ||
				!visual.label.trim() ||
				visual.label.length > 160 ||
				/[\p{C}\p{Zl}\p{Zp}]/u.test(visual.label)
			)
				return refuse(changed)
			const point = { x: visual.x / scale, y: visual.y / scale }
			signal?.throwIfAborted()
			const proposal = { ...visual }
			let cause: VisualRefusalCause | undefined
			const previewed = await this.previewPress(frame, point, (value) => {
				cause = value
			})
			if (!previewed) return refuse(changed, cause)
			if (this.options.previewPointer) {
				try {
					if (
						proposal.expiresAt <= Date.now() ||
						!isDeepStrictEqual(this.options.liveVisualTarget?.(), proposal)
					)
						return refuse(changed, 'frame')
				} catch {
					return refuse(changed)
				}
			}
			let observation: 'changed' | 'unchanged' | 'unknown'
			try {
				observation = await this.host.pressVisualPoint(
					{
						windowId: target.id,
						pid: target.pid,
						app: target.app,
						title: target.title,
						bounds: b,
						scale,
						revision,
						...this.actionsOnly(),
						token: frame.pointPressToken,
						...point,
						label: proposal.label,
						expiresAt: proposal.expiresAt,
					},
					signal,
				)
			} catch (error) {
				if (signal?.aborted) throw error
				// pressVisualPointReply can only throw these before posting to the PID.
				// A malformed reply or a lost connection leaves delivery uncertain.
				const refusal = error instanceof A11yError ? VISUAL_REFUSALS.get(error.code) : undefined
				if (error instanceof A11yError && refusal) return refuse(error.message, refusal)
				if (error instanceof A11yError && PRE_DISPATCH_CODES.has(error.code))
					return refuse(error.message)
				return UNCERTAIN_PRESS
			}
			signal?.throwIfAborted()
			try {
				proposal.onPosted?.(observation)
			} catch {
				/* Observation reporting cannot change delivery. */
			}
			reportPointer(this.options.onPointer, 'control', point)
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		}
		if (revision !== undefined) {
			const scale = frame.desktopScale
			if (!Number.isFinite(scale) || scale <= 0 || this.frames.get(target.id) !== frame)
				return refuse(changed)
			const point = { x: px / scale, y: py / scale }
			signal?.throwIfAborted()
			if (!(await this.previewPress(frame, point))) return refuse(changed)
			try {
				await this.host.pressAtPoint(
					{
						windowId: target.id,
						pid: target.pid,
						app: target.app,
						title: target.title,
						bounds: b,
						scale,
						revision,
						...this.actionsOnly(),
						...point,
					},
					signal,
				)
			} catch (error) {
				if (error instanceof A11yError && PRE_DISPATCH_CODES.has(error.code))
					return refuse(error.message)
				return UNCERTAIN_PRESS
			}
			reportPointer(this.options.onPointer, 'control', point)
			return { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		}
		const tree = await this.host.readTree(
			{
				windowId: target.id,
				maxNodes: READ_MAX_NODES,
				maxDepth: READ_MAX_DEPTH,
				allowChromium: true,
			},
			signal,
		)
		if (
			tree.truncated ||
			tree.pid !== target.pid ||
			tree.title !== target.title ||
			tree.windowId !== target.id ||
			tree.app !== target.app
		)
			return refuse(changed)
		const hit = pressableAt(tree.nodes, px, py)
		if (!hit)
			return refuse('No unique pressable control at this point. The virtual pointer did not click.')
		if (this.frames.get(target.id) !== frame) return refuse(changed)
		signal?.throwIfAborted()
		const result = await this.actOnControl(
			this.remember(target.id, hit, false),
			'invoke',
			undefined,
			false,
			{ frame, px, py },
		)
		return {
			delivery: result.delivery ?? 'delivered_unverified',
			retrySafety: result.retrySafety ?? 'unsafe',
			// A press nobody can vouch for ends what was planned after it.
			...(!result.ok && result.delivery === 'delivered_unverified'
				? { interrupted: true as const }
				: {}),
			...(result.detail ? { detail: result.detail } : {}),
			...(result.readBack ? { readBack: result.readBack } : {}),
		}
	}

	/** The window in the picture is still open where it was, whatever is in front of it now. */
	private async stillCoversPoint(
		frame: CaptureFrame,
		px: number,
		py: number,
		signal?: AbortSignal,
	): Promise<boolean> {
		const windows = await this.host.listWindows({ includeOwned: true }, signal)
		const top = windows
			.filter((w) => !w.minimized && contains(w.bounds, px, py))
			.sort((a, b) => a.z - b.z)[0]
		const target = frame.window
		const b = target.bounds
		return (
			!!top?.focused &&
			String(cgWindowId(top.windowId)) === target.id &&
			top.processId === target.pid &&
			top.processName === target.app &&
			top.title === target.title &&
			top.bounds.x === b.x &&
			top.bounds.y === b.y &&
			top.bounds.width === b.width &&
			top.bounds.height === b.height
		)
	}

	private async clickWindow(
		request: Parameters<MacA11yHost['click']>[0],
	): Promise<WindowInputResult | undefined> {
		const verified = this.options.verifyPointerOwner === true
		try {
			await this.host.click(verified ? { ...request, verifyPointOwner: true } : request)
		} catch (error) {
			if (!(error instanceof A11yError)) throw error
			// The helper says this before anything is posted.
			if (error.code === 'password_field')
				return { delivery: 'not_delivered', retrySafety: 'safe', detail: error.message }
			// A drag that did not go out whole is told as text is: not sent, or partway.
			const told = unsentText(error) ?? lostInput(error)
			if (told) return told
			if (!verified) throw error
			if (
				error.code === 'pointer_target_obscured' ||
				error.code === 'pointer_target_unverified' ||
				error.code === 'unknown_command'
			) {
				return {
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail:
						error.code === 'unknown_command'
							? 'The macOS helper cannot verify the pointer target for foreground window input.'
							: error.message,
				}
			}
			throw error
		}
		return undefined
	}

	/** A preview yields to the panel. Require a second observation of the same
	 * field, and check the live request again at the socket write. No activation,
	 * alternate delivery or retry is allowed on this path. */
	private async typeAtField(
		frame: CaptureFrame,
		text: string,
		target?: LiveDraftTarget,
	): Promise<WindowInputResult> {
		const { window, pointPressRevision: revision, desktopScale } = frame
		const signal = currentCallSignal()
		const draft = target && { ...target }
		if (
			!window.focused ||
			window.minimized ||
			!frame.modifiersClear ||
			revision === undefined ||
			(draft && !validDraft(frame, draft, text))
		)
			return typingRefusal()
		const dispatch = {
			signal,
			expiresAt: draft?.expiresAt ?? Number.POSITIVE_INFINITY,
			deadline: draft
				? performance.now() + (draft.expiresAt - Date.now())
				: Number.POSITIVE_INFINITY,
		}
		const current = (scope = dispatch) =>
			!scope.signal?.aborted &&
			this.frames.get(window.id) === frame &&
			this.options.liveDraftTarget?.() === target &&
			(!draft ||
				(isDeepStrictEqual(draft, target) &&
					Date.now() < scope.expiresAt &&
					performance.now() < scope.deadline))
		const readField = async (scope = dispatch): Promise<MacNode | undefined> => {
			if (!current(scope)) return
			const tree = await this.host.readTree(
				{
					windowId: window.id,
					maxNodes: READ_MAX_NODES,
					maxDepth: READ_MAX_DEPTH,
					allowChromium: true,
					timeoutMs: READ_TIMEOUT_MS,
				},
				scope.signal,
			)
			const field = focusedField(frame, tree)
			if (!field || (draft && !editableAt(tree, field, draft)) || !current(scope)) return
			const b = field.bounds
			const x = draft?.x ?? b.x + b.width / 2
			const y = draft?.y ?? b.y + b.height / 2
			if (
				!(await this.stillCoversPoint(frame, x, y, scope.signal)) ||
				!(await this.host.focus(window.id, scope.signal, true)).ok
			)
				return
			const presence = await this.host.presence(scope.signal)
			if (
				(this.options.personHolds ? presence.actionRevision : presence.inputRevision) !==
					revision ||
				presence.front?.pid !== window.pid ||
				String(presence.front?.windowId) !== window.id ||
				!current(scope)
			)
				return
			return field
		}
		let posted = false
		let cut: MacTypingStop | undefined
		let readback: typeof dispatch | undefined
		let verified = false
		let stands: MacTypedState | undefined
		try {
			const held = await this.options.quiet?.(window.id, window.app)
			if (held) return { delivery: 'not_delivered', retrySafety: 'safe', detail: held }
			this.marks.set(window.id, await this.host.seq(window.id, signal).catch(() => 0))
			const before = await readField()
			if (!before) return typingRefusal()
			const point = draft
				? { x: draft.x / desktopScale, y: draft.y / desktopScale }
				: fieldCenter(frame, before)
			if (!(await this.previewPoint(point, true))) return typingRefusal()
			const refreshed = await readField()
			if (!refreshed || !sameInput(before, refreshed) || before.value !== refreshed.value)
				return typingRefusal()
			if (draft?.stamp !== undefined) {
				const boundary = await this.host.draftBoundary(draft, signal)
				if (!boundary.atEnd || boundary.stamp !== draft.stamp || !current()) return typingRefusal()
			}
			const typed = {
				windowId: window.id,
				text,
				...this.plannedActions(),
				// A draft is read back its own way, below.
				...(draft
					? {}
					: {
							onReadBack: (state: MacTypedState) => {
								stands = state
							},
						}),
			}
			cut = await this.host.typeText(typed, undefined, () => {
				if (posted || !current()) return false
				if (draft) {
					if (draft.claimDraftWrite !== undefined && draft.claimDraftWrite() !== true) return false
					// Start the observation budget at the socket write. A late helper
					// reply cannot restart it or authorize another input.
					const timeout = AbortSignal.timeout(DRAFT_READBACK_MS)
					readback = {
						signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
						expiresAt: Date.now() + DRAFT_READBACK_MS,
						deadline: performance.now() + DRAFT_READBACK_MS,
					}
					if (!current()) return false
				}
				posted = true
				return true
			})
			if (draft && readback) {
				// Most fields publish the new value immediately. Re-read only an
				// unchanged field. A different edit or a lost target ends verification.
				const wait =
					this.options.wait ??
					((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
				for (const delay of [0, 32, 64, 100]) {
					if (delay) await wait(delay)
					const after = await readField(readback)
					if (!after || !sameInput(before, after)) break
					if (after.value === before.value) continue
					verified =
						draft.stamp !== undefined
							? before.value !== undefined && after.value === before.value + text
							: inserted(before.value, after.value, text)
					break
				}
			}
		} catch (error) {
			if (signal?.aborted) throw error
			if (!posted) return typingRefusal()
			// The helper says which of the text could not go out.
			const unsent = unsentText(error)
			if (unsent) return unsent
			// A lost socket reply can still mean the text was inserted.
		}
		// How far it got is said even when the call was stopped meanwhile.
		if (cut) return typingCut(cut)
		signal?.throwIfAborted()
		try {
			draft?.onPosted?.(verified)
		} catch {
			// The UI cannot change the outcome.
		}
		if (!draft) return typedOutcome(stands)
		return {
			delivery: verified ? 'delivered_verified' : 'delivered_unverified',
			retrySafety: 'unsafe',
		}
	}

	/** One click at the point the person just named. The helper refuses it after a key, a button or a scroll. */
	private requestedPoint(action: WindowInputAction): LiveVisualTarget | undefined {
		if (action.type !== 'mouse_click' || !this.options.verifyPointerOwner) return
		try {
			const target = this.options.liveVisualTarget?.()
			return target?.pointMode === true ? target : undefined
		} catch {
			return
		}
	}

	async executeWindow(
		captureId: string,
		action: WindowInputAction,
	): Promise<WindowInputResult | undefined> {
		// Input that had to take the front gives it back once it is out, however it ended.
		const front: { taken?: MacFrontTaken } = {}
		try {
			return await this.deliverToWindow(captureId, action, front)
		} finally {
			if (front.taken) await this.host.restoreFront(front.taken).catch(() => undefined)
		}
	}

	private async deliverToWindow(
		captureId: string,
		action: WindowInputAction,
		front: { taken?: MacFrontTaken },
	): Promise<WindowInputResult | undefined> {
		const hint = this.fieldHint
		this.fieldHint = undefined
		const frame = [...this.frames.values()].find((f) => f.captureId === captureId)
		if (!frame || this.frames.get(frame.window.id)?.captureId !== captureId)
			throw new Error('that capture is out of date; capture the window again before acting on it')
		const requested = this.requestedPoint(action)
		if (frame.bound && !requested)
			return {
				delivery: 'not_delivered',
				retrySafety: 'safe',
				detail: 'This window was named for one live click and has no picture. Capture it first.',
			}
		if (
			this.options.verifyPointerOwner &&
			(this.options.liveDraftTarget || this.options.previewPointer)
		) {
			// Claim before the first await. A preview or a callback may re-enter this
			// surface or revoke the turn; neither may downgrade a draft to plain input.
			if (this.checkingInput || this.consumedDrafts.has(frame)) return typingRefusal()
			this.checkingInput = true
			try {
				let target: LiveDraftTarget | undefined
				try {
					target = this.options.liveDraftTarget?.()
				} catch {
					this.consumedDrafts.add(frame)
					return typingRefusal()
				}
				if (target !== undefined) {
					this.consumedDrafts.add(frame)
					if (!target || typeof target !== 'object' || this.consumedDrafts.has(target))
						return typingRefusal()
					this.consumedDrafts.add(target)
					if (action.type !== 'type_text' || action.delivery_mode !== 'foreground')
						return typingRefusal()
				}
				if (
					(target || this.options.previewPointer) &&
					action.type === 'type_text' &&
					action.delivery_mode === 'foreground'
				)
					return await this.typeAtField(frame, action.text, target)
			} finally {
				this.checkingInput = false
			}
		}
		/** Nothing was sent yet, so the person hears why instead of an uncertain result. */
		const reportRefusal = (cause: VisualRefusalCause) => {
			try {
				if (!currentCallSignal()?.aborted) requested?.onRefused?.(cause)
			} catch {
				/* Observation reporting cannot change delivery. */
			}
		}
		const current = await this.windowById(frame.window.id).catch((error: unknown) => {
			reportRefusal('owner')
			throw error
		})
		const a = frame.window.bounds
		const b = current.bounds
		if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) {
			reportRefusal('owner')
			throw new Error('the window moved or changed size since the capture; capture it again')
		}
		const windowId = frame.window.id
		// Input that will take the front waits until the person is still anywhere, not only in this app.
		const takesFront =
			(action.type === 'type_text' || action.type === 'key') &&
			action.delivery_mode === 'foreground' &&
			!frame.window.focused &&
			!current.focused
		const held = await (takesFront
			? this.options.quiet?.(windowId, frame.window.app, undefined, true)
			: requested
				? this.options.quiet?.(windowId, frame.window.app, true)
				: this.options.quiet?.(windowId, frame.window.app))
		if (held) reportRefusal('input')
		if (held)
			return { delivery: 'not_delivered' as ActionDelivery, retrySafety: 'safe', detail: held }
		this.marks.set(windowId, await this.host.seq(windowId).catch(() => 0))
		if (
			(action.type === 'type_text' || action.type === 'key') &&
			action.delivery_mode === 'foreground'
		) {
			if (frame.window.focused && !current.focused)
				return {
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: 'The target lost focus. Check the active window before continuing.',
				}
			const signal = currentCallSignal()
			signal?.throwIfAborted()
			const focus = await this.host.focus(windowId, signal, current.focused === true)
			front.taken = focus.took
			signal?.throwIfAborted()
			if (!focus.ok || focus.focusedId !== windowId)
				return {
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: 'macOS did not confirm focus on the requested window.',
				}
		}
		const unverified = (detail?: string): WindowInputResult => ({
			delivery: 'delivered_unverified' as ActionDelivery,
			retrySafety: 'unsafe',
			...(detail ? { detail } : {}),
		})
		switch (action.type) {
			case 'mouse_click': {
				if (this.options.verifyPointerOwner) {
					let visual: LiveVisualTarget | undefined
					try {
						visual = this.options.liveVisualTarget?.()
					} catch {
						return {
							delivery: 'not_delivered',
							retrySafety: 'safe',
							detail: 'The visual target could not be verified.',
						}
					}
					if (
						visual &&
						(action.button === 'right' || action.button === 'middle' || (action.count ?? 1) !== 1)
					)
						return {
							delivery: 'not_delivered',
							retrySafety: 'safe',
							detail: 'The visual target requires one left click.',
						}
					if (action.button === 'middle' || ![1, 2, 3].includes(action.count ?? 1))
						return {
							delivery: 'not_delivered',
							retrySafety: 'safe',
							detail: 'Unsupported virtual click.',
						}
					if (action.button !== 'right' && (action.count ?? 1) === 1) {
						if (
							current.minimized ||
							current.pid !== frame.window.pid ||
							current.app !== frame.window.app ||
							(!requested && (!current.focused || current.title !== frame.window.title))
						) {
							reportRefusal('owner')
							return {
								delivery: 'not_delivered',
								retrySafety: 'safe',
								detail: 'The focused window changed. Check the target before continuing.',
							}
						}
						return requested
							? this.pressLivePoint(frame, requested)
							: this.virtualPress(frame, action.at.x, action.at.y, visual)
					}
				}
				const at = await this.pointOf(frame, action.at.x, action.at.y)
				if (
					this.options.verifyPointerOwner &&
					this.options.previewPointer &&
					(!sameForegroundWindow(frame.window, current) || !(await this.previewPress(frame, at)))
				)
					return {
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: 'The foreground click target could not be confirmed.',
					}
				const refused = await this.clickWindow({
					windowId,
					...at,
					...(action.button === 'right' ? { button: 'right' as const } : {}),
					...(action.count ? { count: action.count } : {}),
				})
				if (refused) return refused
				reportPointer(this.options.onPointer, 'click', at)
				return unverified()
			}
			case 'mouse_drag': {
				const from = await this.pointOf(frame, action.from.x, action.from.y)
				const to = await this.pointOf(frame, action.to.x, action.to.y)
				const refused = await this.clickWindow({ windowId, ...from, to })
				if (refused) return refused
				reportPointer(this.options.onPointer, 'drag', to)
				return unverified()
			}
			case 'scroll': {
				const at = await this.pointOf(frame, action.at.x, action.at.y)
				const stopped = await this.host.scroll({
					windowId,
					direction: action.direction,
					amount: action.amount,
					at,
					...this.plannedActions(),
				})
				if (stopped) return personCut()
				reportPointer(this.options.onPointer, 'scroll', at)
				return unverified()
			}
			case 'type_text': {
				let cut: MacTypingStop | undefined
				let typed: MacTypedState | undefined
				try {
					cut = await this.host.typeText({
						windowId,
						text: action.text,
						...this.plannedActions(),
						onReadBack: (state) => {
							typed = state
						},
					})
				} catch (error) {
					const told = unsentText(error) ?? lostInput(error)
					if (told) return told
					throw error
				}
				if (cut) return typingCut(cut)
				// The arrow marks the focused field, not the caret or a click. Delivery remains unverified.
				if (
					action.delivery_mode === 'foreground' &&
					action.text.length > 0 &&
					hint?.captureId === captureId &&
					performance.now() <= hint.expires &&
					this.frames.get(windowId) === frame &&
					sameForegroundWindow(frame.window, current)
				)
					reportPointer(this.options.onPointer, 'move', hint)
				return typedOutcome(typed)
			}
			case 'key': {
				const key = this.options.keyEvent(action.keys)
				try {
					const stopped = await this.host.pressKey({
						windowId,
						code: key.code,
						flags: key.flags,
						...this.plannedActions(),
					})
					return stopped ? personCut() : unverified()
				} catch (error) {
					const told = unsentText(error) ?? lostInput(error)
					if (told) return told
					throw error
				}
			}
		}
	}

	async settleAfterInput(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined> {
		if (request.windowId === undefined || !this.host.isReady) return undefined
		const windowId = String(cgWindowId(request.windowId))
		const since = this.marks.get(windowId)
		try {
			return await waitForRest(
				this.host,
				{ ...request, windowId, ...(since !== undefined ? { since } : {}) },
				signal,
			)
		} catch {
			return undefined
		}
	}

	/** Whether the control at a point, in global points, takes a password; false where it cannot be asked. */
	async passwordAt(at: { readonly x: number; readonly y: number }): Promise<boolean> {
		try {
			return await this.host.passwordAt(at, currentCallSignal())
		} catch {
			return false
		}
	}

	async scrollAt(
		at: { readonly x: number; readonly y: number },
		direction: 'up' | 'down' | 'left' | 'right',
		amount: number,
	): Promise<void> {
		const scale = await this.scaleOf()
		const point = { x: at.x / scale, y: at.y / scale }
		await this.host.scroll({ direction, amount, at: point })
		reportPointer(this.options.onPointer, 'scroll', point)
	}

	/** Text for whatever has the keyboard: the same helper command as for a window, without one. */
	async typeDisplay(text: string): Promise<WindowInputResult> {
		try {
			let typed: MacTypedState | undefined
			const cut = await this.host.typeText({
				text,
				onReadBack: (state) => {
					typed = state
				},
			})
			return cut ? typingCut(cut) : typedOutcome(typed)
		} catch (error) {
			const told = unsentText(error) ?? lostInput(error)
			if (told) return told
			throw error
		}
	}

	/** A key for whatever has the keyboard, or a shortcut of macOS or of another app. */
	async keyDisplay(
		key: ({ readonly code: number } | { readonly character: string }) & {
			readonly flags: readonly string[]
		},
	): Promise<WindowInputResult> {
		try {
			const stopped = await this.host.pressKey(key)
			return stopped ? personCut() : { delivery: 'delivered_unverified', retrySafety: 'unsafe' }
		} catch (error) {
			if (error instanceof A11yError && error.code === 'key_unavailable')
				return { delivery: 'not_delivered', retrySafety: 'safe', detail: error.message }
			const told = unsentText(error) ?? lostInput(error)
			if (told) return told
			throw error
		}
	}

	// --- accessibility tree -------------------------------------------------

	private remember(windowId: string, node: MacNode, region: boolean): string {
		const ref = refFor(windowId, node)
		this.refs.delete(ref)
		this.refs.set(ref, { windowId, node, region })
		if (this.refs.size > MAX_REFS) {
			const oldest = this.refs.keys().next().value
			if (oldest !== undefined) this.refs.delete(oldest)
		}
		return ref
	}

	private async pickWindow(requested: string | number | undefined): Promise<WindowInfo> {
		if (requested !== undefined) return this.windowById(requested)
		const windows = await this.listWindows()
		const front = windows.find((w) => w.focused) ?? windows[0]
		if (!front) throw new Error('no window is on screen')
		return front
	}

	async uiSnapshot(
		requested?: string | number,
		options: UiSnapshotOptions = {},
	): Promise<UiSnapshot> {
		this.fieldHint = undefined
		let windowId = requested === undefined ? undefined : String(cgWindowId(requested))
		let rootEntry: RefEntry | undefined
		if (options.root !== undefined) {
			rootEntry = this.refs.get(options.root)
			if (!rootEntry)
				throw new Error(
					`STALE_REF: ${options.root} is not a region or control this session was shown. Take a ui_snapshot of the window and use a ref from it.`,
				)
			if (windowId !== undefined && windowId !== rootEntry.windowId)
				throw new Error(
					`${options.root} belongs to window ${rootEntry.windowId}, not ${windowId}. Pass the window it came from, or leave window_id out.`,
				)
			windowId = rootEntry.windowId
		}
		const window = await this.pickWindow(windowId)
		const frame = this.frames.get(window.id)
		const started = performance.now()
		const tree = await this.host.readTree({
			windowId: window.id,
			maxNodes: READ_MAX_NODES,
			maxDepth: READ_MAX_DEPTH,
			timeoutMs: READ_TIMEOUT_MS,
			allowChromium: true,
			...(rootEntry ? { root: rootEntry.node.fingerprint } : {}),
		})
		const built = this.buildTree(tree, options.offStates === true)
		const query = options.query?.trim().toLowerCase()
		const roles = new Set(
			(options.role ?? '')
				.split(',')
				.map((r) => stripAx(r.trim()))
				.filter((r) => r.length > 0),
		)
		let root = built.element
		let regions = false
		let next: number | undefined
		if (query || roles.size > 0) {
			root = prune(root, (el) => {
				const text = `${el.name} ${el.value ?? ''}`.toLowerCase()
				const textOk = !query || text.includes(query)
				const roleOk = roles.size === 0 || roles.has(stripAx(el.role))
				return textOk && roleOk
			})
		} else if (visibleCount(root) > OUTLINE_THRESHOLD) {
			const out = outlineOf(
				root,
				OUTLINE_BUDGET,
				rootEntry ? { offset: options.offset ?? 0 } : undefined,
			)
			root = out.root
			regions = out.regions
			next = out.next
		}
		root = this.bindRefs(window.id, root, built.nodes)
		this.apps.set(window.id, tree.app || window.app)
		if (
			this.options.verifyPointerOwner &&
			this.options.onPointer &&
			frame &&
			!rootEntry &&
			!query &&
			!roles.size &&
			!currentCallSignal()?.aborted &&
			sameForegroundWindow(frame.window, window)
		) {
			const field = focusedField(frame, tree)
			if (field)
				this.fieldHint = {
					captureId: frame.captureId,
					...fieldCenter(frame, field),
					expires: started + FIELD_HINT_MS,
				}
		}
		// The helper reports selection separately from the tree. If the field's
		// focus flag was absent, don't expose a selection from a possible secret.
		const secureSelection =
			tree.selectedText &&
			tree.nodes.some(secureField) &&
			(tree.nodes.some((node) => node.focused && secureField(node)) ||
				!tree.nodes.some((node) => node.focused && TEXT_INPUT_ROLES.has(node.role)))
		return {
			windowId: window.id,
			...(window.title ? { title: tree.title || window.title } : {}),
			app: tree.app || window.app,
			...(tree.bundleName ? { bundleName: tree.bundleName } : {}),
			root,
			...(tree.truncated ? { truncated: true } : {}),
			...(regions ? { outline: true } : {}),
			total: tree.total,
			...(rootEntry ? { region: true } : {}),
			...(next !== undefined ? { next } : {}),
			...(tree.selectedText && !secureSelection ? { selectedText: tree.selectedText } : {}),
		}
	}

	/** The tree as elements; each element's `ref` is its fingerprint's key until bound. */
	private buildTree(
		tree: MacTree,
		offStates: boolean,
	): { element: UiElement; nodes: Map<UiElement, MacNode> } {
		const byIndex = new Map<number, MacNode[]>()
		for (const node of tree.nodes) {
			const list = byIndex.get(node.parent) ?? []
			list.push(node)
			byIndex.set(node.parent, list)
		}
		const nodes = new Map<UiElement, MacNode>()
		const beside = namesBeside(tree.nodes)
		const make = (node: MacNode): UiElement[] => {
			const secure = secureField(node)
			// Some controls repeat the value as a static text child.
			const kids = secure ? [] : (byIndex.get(node.index) ?? []).flatMap(make)
			const hidden = !secure && kids.length === 0 ? (node.childCount ?? 0) : 0
			const actions = actionsOf(node)
			const own = secure && node.name === node.value ? '' : (node.name ?? '')
			const near = own ? undefined : beside.get(node.index)
			const name = own || node.label || near || ''
			if (
				TRANSPARENT_ROLES.has(node.role) &&
				name === '' &&
				node.value === undefined &&
				actions.length === 0 &&
				hidden === 0 &&
				node.index !== 0
			)
				return kids
			const states = statesOf(node, offStates || this.options.verifyPointerOwner === true)
			const r = node.bounds
			const bounds: Rect | undefined =
				r.width > 0 && r.height > 0 && !node.offscreen
					? { x: r.x, y: r.y, width: r.width, height: r.height }
					: undefined
			const element: UiElement = {
				ref: '',
				role: node.role,
				name,
				...(!own && !node.label && near ? { nameInferred: true as const } : {}),
				...(!secure && node.value !== undefined ? { value: node.value } : {}),
				...(node.automationId ? { automationId: node.automationId } : {}),
				...(bounds ? { bounds } : {}),
				...(states.length > 0 ? { states } : {}),
				...(actions.length > 0 ? { actions } : {}),
				...(kids.length > 0 ? { children: kids } : {}),
				...(hidden > 0 ? { hiddenChildren: hidden } : {}),
			}
			nodes.set(element, node)
			return [element]
		}
		const top = tree.nodes.find((n) => n.parent === -1)
		const made = top ? make(top) : []
		const element = made[0] ?? { ref: '', role: 'AXWindow', name: tree.title }
		return { element, nodes }
	}

	/** Gives the kept elements their refs: controls that can be acted on, and regions with hidden children. */
	private bindRefs(windowId: string, root: UiElement, nodes: Map<UiElement, MacNode>): UiElement {
		const walk = (el: UiElement): UiElement => {
			const children = (el.children ?? []).map(walk)
			const node = nodes.get(el) ?? nodes.get(original.get(el) as UiElement)
			const actionable = (el.actions?.length ?? 0) > 0
			const isRegion = (el.hiddenChildren ?? 0) > 0
			const ref = node && (actionable || isRegion) ? this.remember(windowId, node, !actionable) : ''
			const { children: _children, ...rest } = el
			return Object.freeze({
				...rest,
				ref,
				...(children.length > 0 ? { children: Object.freeze(children) } : {}),
			}) as UiElement
		}
		return walk(root)
	}

	invokeVisible(ref: string): Promise<UiActResult> {
		return this.actOnControl(ref, 'invoke', undefined, true)
	}

	async uiAct(ref: string, action: UiElementAction, value?: string): Promise<UiActResult> {
		return this.actOnControl(ref, action, value, false)
	}

	private async controlStillCurrent(
		win: WindowInfo,
		node: MacNode,
		visibleOnly: boolean,
	): Promise<boolean> {
		const signal = currentCallSignal()
		if (!isDeepStrictEqual(await this.windowById(win.id), win)) return false
		// invoke_visible rechecks the exact point in the helper. Ordinary AX
		// actions follow their fingerprint even if the control has moved.
		if (visibleOnly) return true
		const tree = await this.host.readTree(
			{ windowId: win.id, root: node.fingerprint, maxNodes: 1, maxDepth: 1, allowChromium: true },
			signal,
		)
		const [current] = tree.nodes
		return (
			tree.app === win.app &&
			tree.pid === win.pid &&
			tree.title === win.title &&
			!!current?.enabled &&
			!current.offscreen &&
			current.role === node.role &&
			!!node.fingerprint.runtimeId &&
			current.fingerprint.runtimeId === node.fingerprint.runtimeId &&
			current.fingerprint.nameHash === node.fingerprint.nameHash &&
			current.fingerprint.automationId === node.fingerprint.automationId &&
			current.fingerprint.processStart === node.fingerprint.processStart &&
			isDeepStrictEqual(current.bounds, node.bounds) &&
			(await this.host.focus(win.id, signal, true)).ok
		)
	}

	private async actOnControl(
		ref: string,
		action: UiElementAction,
		value: string | undefined,
		visibleOnly: boolean,
		livePoint?: { frame: CaptureFrame; px: number; py: number },
	): Promise<UiActResult> {
		this.fieldHint = undefined
		const entry = this.refs.get(ref)
		if (!entry)
			return failure(
				'STALE_REF',
				`${ref} is not a control this session was shown. Take a ui_snapshot and use a ref from it.`,
			)
		if (entry.region)
			return failure(
				'STALE_REF',
				`${ref} names a region, not a control. Open it with ui_snapshot root.`,
			)
		if (
			visibleOnly &&
			(!this.options.verifyPointerOwner ||
				action !== 'invoke' ||
				!entry.node.enabled ||
				entry.node.offscreen ||
				!entry.node.fingerprint.runtimeId ||
				!entry.node.actions.includes('invoke'))
		) {
			return failure('STALE_REF', 'A visible press needs an enabled, identifiable control.')
		}
		const mapped: Record<UiElementAction, MacControlAction> = {
			invoke: 'invoke',
			focus: 'focus',
			set_value: 'set_value',
			toggle: 'toggle',
			select: 'select',
			expand: 'expand',
			collapse: 'collapse',
			scroll_into_view: 'scroll_into_view',
		}
		if (action === 'set_value' && value === undefined)
			return failure('STALE_REF', 'set_value needs a value')
		if (action === 'set_value' && secureField(entry.node))
			return failure('STALE_REF', 'The person must enter a secure field themselves.')
		const held = await this.options.quiet?.(
			entry.windowId,
			this.apps.get(entry.windowId) ?? 'that window',
		)
		if (held) return { ok: false, delivery: 'not_delivered', retrySafety: 'safe', detail: held }
		this.marks.set(entry.windowId, await this.host.seq(entry.windowId).catch(() => 0))
		const onPointer = this.options.verifyPointerOwner ? this.options.onPointer : undefined
		let expectedPoint: { x: number; y: number } | undefined
		let issued = false
		try {
			const signal = currentCallSignal()
			if (action === 'set_value' && TEXT_INPUT_ROLES.has(entry.node.role)) {
				// Subrole isn't in the fingerprint. A field can become secure while
				// retaining its ref, including across a snapshot with a different filter.
				const { fingerprint } = entry.node
				const fresh = await this.host.readTree(
					{
						windowId: entry.windowId,
						root: fingerprint,
						maxNodes: 1,
						maxDepth: 1,
						allowChromium: true,
					},
					signal,
				)
				const matches = fresh.nodes.filter((n) => n.fingerprint.runtimeId === fingerprint.runtimeId)
				const field = matches[0]
				if (
					!fingerprint.runtimeId ||
					matches.length !== 1 ||
					!field ||
					field.role !== entry.node.role ||
					field.fingerprint.processStart !== fingerprint.processStart ||
					secureField(field) ||
					this.refs.get(ref) !== entry
				)
					return failure('STALE_REF', 'The field changed or is secure. Nothing was entered.')
			}
			if (
				this.options.verifyPointerOwner &&
				['invoke', 'toggle', 'select', 'expand', 'collapse'].includes(action)
			) {
				const win = livePoint?.frame.window ?? (await this.windowById(entry.windowId))
				const rect = entry.node.bounds
				const x = rect.x + rect.width / 2
				const y = rect.y + rect.height / 2
				const preview = this.options.previewPointer
				const scale = onPointer || preview || visibleOnly ? await this.scaleOf() : 1
				if (visibleOnly) {
					if (
						win.minimized ||
						!win.pid ||
						this.apps.get(win.id) !== win.app ||
						!(rect.width > 0 && rect.height > 0 && contains(win.bounds, x, y)) ||
						!Number.isFinite(scale) ||
						scale <= 0
					)
						return failure('STALE_REF', 'The control is outside its visible window.')
					expectedPoint = { x: x / scale, y: y / scale }
				} else if (
					!win.focused ||
					win.minimized ||
					!(await this.host.focus(entry.windowId, signal, true)).ok
				)
					return failure('STALE_REF', 'The control is no longer in the focused window.')
				if (
					livePoint &&
					!(await this.stillCoversPoint(livePoint.frame, livePoint.px, livePoint.py))
				)
					return failure(
						'STALE_REF',
						'The target changed or is covered. Check the foreground window again.',
					)
				const canPreview =
					entry.node.enabled &&
					!entry.node.offscreen &&
					rect.width > 0 &&
					rect.height > 0 &&
					contains(win.bounds, x, y) &&
					scale > 0 &&
					Number.isFinite(scale)
				if (preview) {
					if (
						!canPreview ||
						!(await this.previewPoint({ x: x / scale, y: y / scale })) ||
						!(await this.controlStillCurrent(win, entry.node, visibleOnly).catch(() => false)) ||
						(livePoint &&
							!(await this.stillCoversPoint(livePoint.frame, livePoint.px, livePoint.py))) ||
						this.refs.get(ref) !== entry
					)
						return failure('STALE_REF', 'The previewed control could not be confirmed.')
				} else if (onPointer && canPreview)
					reportPointer(onPointer, 'move', { x: x / scale, y: y / scale })
			}
			signal?.throwIfAborted()
			if (livePoint) {
				if (this.frames.get(entry.windowId) !== livePoint.frame)
					return failure('STALE_REF', 'The frame changed during the virtual click.')
				this.frames.delete(entry.windowId)
			}
			issued = true
			const result = await this.host.act(
				{
					windowId: entry.windowId,
					fingerprint: entry.node.fingerprint,
					action: mapped[action],
					...(expectedPoint ? { expectedPoint } : {}),
					...(expectedPoint && this.options.personHolds ? { actionsOnly: true } : {}),
					...(value !== undefined ? { value } : {}),
					...(onPointer ? { reportControlPoint: true } : {}),
				},
				signal,
			)
			// The app may have taken it: nothing may go on as if it had not.
			if (result.unknown)
				return {
					ok: false,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					detail: `The app did not confirm it: ${result.detail ?? 'no answer'}.`,
				}
			if (!result.done)
				return {
					ok: false,
					delivery: 'not_delivered',
					retrySafety: 'safe',
					detail: result.detail ?? 'the control did not accept that action',
				}
			const readBack =
				!secureField(entry.node) && (result.expected !== undefined || result.after !== undefined)
					? {
							...(result.expected !== undefined ? { expected: result.expected } : {}),
							...(result.after !== undefined ? { observed: result.after } : {}),
						}
					: undefined
			if (result.verified === false)
				return {
					ok: true,
					delivery: 'delivered_unverified',
					retrySafety: 'unsafe',
					detail: 'the control took the action but its state did not read back as asked',
					...(readBack ? { readBack } : {}),
				}
			if (result.controlPoint) reportPointer(onPointer, 'control', result.controlPoint)
			return {
				ok: true,
				delivery: result.verified === true ? 'delivered_verified' : 'delivered_unverified',
				retrySafety: 'unsafe',
				...(readBack ? { readBack } : {}),
			}
		} catch (error) {
			if (error instanceof A11yError) {
				if (issued && expectedPoint && error.code === 'unknown_command')
					return {
						ok: false,
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: 'Update Namzu Computer Use to press a visible control in another window.',
					}
				if (error.code === 'STALE_REF' || error.code === 'AMBIGUOUS_TARGET')
					return failure(error.code, error.message)
				// An answer lost after the action was asked for says nothing about whether it was done.
				if (issued && (LOST_ANSWERS.has(error.code) || error.code === 'bad_reply'))
					return {
						ok: false,
						delivery: 'delivered_unverified',
						retrySafety: 'unsafe',
						detail: 'The control may have changed. Check its state before continuing.',
					}
				return { ok: false, delivery: 'not_delivered', retrySafety: 'safe', detail: error.message }
			}
			throw error
		}
	}

	/**
	 * Picks a file in the open or save panel that is in front, through the
	 * panel's accessibility tree: no key shortcut (Cmd+Shift+G does not reach a
	 * panel through posted key events). It uses, in this order, a "Go to the
	 * folder" sheet that is already open; the panel's own path or name field (a
	 * save panel has one); and the panel's "Go to Folder" button when it has
	 * one. It then presses the panel's default button (Open, Choose, Select or
	 * Save) unless `confirm` is false.
	 */
	async pickFile(
		path: string,
		options: {
			readonly windowId?: string | number
			readonly confirm?: boolean
			/** For `~` and for the sidebar's home row; default the current user's home. */
			readonly home?: string
			/** Take only a panel known by its identifiers, never by the names of its buttons. */
			readonly identified?: boolean
			/** Asked before each thing sent to the panel: why it must not be sent now, if it must not. */
			readonly held?: () => Promise<string | undefined>
		} = {},
	): Promise<PickFileResult> {
		const wanted = path.trim()
		if (wanted.length === 0) return { ok: false, detail: 'pickFile needs a path' }
		// Where the panel names itself, nothing outside it is read or touched.
		let identified = false
		const read: PanelRead = async (query, roles = PANEL_ROLES) => {
			const snap = await this.uiSnapshot(options.windowId, {
				...(query === undefined ? { role: roles } : { query }),
			})
			const panel = firstOf(snap.root, (e) => PANEL_IDS.has(e.automationId ?? ''))
			if (panel) identified = true
			if (!identified) return flatten(snap.root)
			return panel ? flatten(panel) : []
		}
		const act: PanelAct = async (ref, action, value) => {
			const held = await options.held?.()
			if (held !== undefined) return { ok: false, detail: held }
			return this.uiAct(ref, action, value)
		}
		let elements = await read()
		if (
			!findPanel(
				elements.map((e) => e.element),
				options.identified === true,
			)
		)
			return {
				ok: false,
				noPanel: true,
				detail:
					'no open or save panel is in that window; open it first (its Open, Save or Choose button and Cancel button show it)',
			}
		const confirm = options.confirm !== false
		let sheet = findGoSheet(elements)
		if (!sheet) {
			const field = findPathField(
				elements.filter((e) => this.refs.get(e.element.ref)?.node.className !== 'AXSearchField'),
			)
			if (field) {
				const set = await act(field.ref, 'set_value', wanted)
				if (!tookAsWritten(set))
					return {
						ok: false,
						detail: set.detail ?? 'the path field refused the path',
						via: 'path_field',
					}
				return this.confirmPick(read, act, confirm, 'path_field')
			}
			const goButton = elements.find(
				(e) =>
					e.element.ref &&
					isRole(e.element, 'button', 'menuitem', 'menubutton') &&
					GO_TO_FOLDER.test(e.element.name),
			)
			if (!goButton) return this.browseTo(wanted, options.home ?? homedir(), read, act, confirm)
			const opened = await act(goButton.element.ref, 'invoke')
			if (!opened.ok)
				return { ok: false, detail: opened.detail ?? 'Go to Folder did not open', via: 'go_sheet' }
			elements = await read()
			sheet = findGoSheet(elements)
			if (!sheet)
				return {
					ok: false,
					detail: 'Go to Folder was pressed but its sheet did not appear',
					via: 'go_sheet',
				}
		}
		const set = await act(sheet.field.ref, 'set_value', wanted)
		if (!tookAsWritten(set))
			return {
				ok: false,
				detail: set.detail ?? 'the Go to Folder field refused the path',
				via: 'go_sheet',
			}
		const go = await act(sheet.go.ref, 'invoke')
		if (!go.ok)
			return { ok: false, detail: go.detail ?? 'the Go button did not press', via: 'go_sheet' }
		return this.confirmPick(read, act, confirm, 'go_sheet')
	}

	/**
	 * An open panel that offers no field for a path (the usual one): start at the sidebar's home (or the
	 * startup disk) and select each folder of the path in the browser, then the file.
	 */
	private async browseTo(
		wanted: string,
		home: string,
		read: PanelRead,
		act: PanelAct,
		confirm: boolean,
	): Promise<PickFileResult> {
		const via = 'browse' as const
		const absolute = wanted === '~' || wanted.startsWith('~/') ? home + wanted.slice(1) : wanted
		if (!absolute.startsWith('/'))
			return { ok: false, detail: `${wanted} is not an absolute path`, via }
		const underHome = absolute === home || absolute.startsWith(`${home}/`)
		const start = underHome ? basename(home) : 'Macintosh HD'
		const parts = (underHome ? absolute.slice(home.length) : absolute).split('/').filter(Boolean)
		const row = (await read(start)).find(
			(e) => e.inSidebar && isRole(e.element, 'statictext') && e.element.name === start,
		)
		const sidebarRow = row && lastOf(row.ancestors, (a) => isRole(a, 'row') && a.ref !== '')
		if (!sidebarRow)
			return { ok: false, detail: `the panel's sidebar has no "${start}" entry to start from`, via }
		const first = await act(sidebarRow.ref, 'select')
		if (!first.ok) return { ok: false, detail: first.detail ?? `${start} did not open`, via }
		// Entries already chosen: right after a folder opens its old column can still be the last one listed,
		// and a same-named entry there (a/a) must not be taken for the next step.
		const chosen = new Set<string>()
		/** The entries of the next name that were listed before its folder was opened. */
		let seen: ReadonlySet<string> = new Set()
		for (const [index, part] of parts.entries()) {
			const last = index === parts.length - 1
			const next = parts[index + 1]
			const parent = [...chosen].at(-1)
			const before = seen
			const hit = await this.waitForEntry(read, part, chosen, parent, before)
			if (!hit) return { ok: false, detail: `"${part}" is not in the folder the panel shows`, via }
			chosen.add(hit.element.ref)
			if (next !== undefined)
				seen = new Set(entriesNamed(await read(undefined, BROWSER_ROLES), next).map((e) => e.ref))
			const how = isRole(hit.element, 'group', 'row') ? 'select' : 'invoke'
			const done = await act(hit.element.ref, how)
			// A choice that reads back as not made opens nothing afterwards.
			if (!tookAsWritten(done)) {
				// Opening the file closes the panel under the call, and macOS answers that call with an error.
				if (last && (await this.panelGone(read)))
					return { ok: true, detail: 'the panel opened the file', via }
				return { ok: false, detail: done.detail ?? `${part} did not open`, via }
			}
			if (!last && hit.element.actions?.includes('expand') && how === 'select') {
				const opened = await act(hit.element.ref, 'expand')
				// A late answer: nothing more is pressed on a guess of what it did.
				if (!opened.ok && opened.delivery === 'delivered_unverified')
					return { ok: false, detail: opened.detail ?? `${part} did not open`, via }
			}
		}
		return this.confirmPick(read, act, confirm, via)
	}

	private async panelGone(read: PanelRead): Promise<boolean> {
		try {
			return !findPanel((await read()).map((e) => e.element))
		} catch {
			return false
		}
	}

	/** The browser entry named `name`, in the rightmost column, not one in `skip`; the panel needs a moment to list a folder. */
	private async waitForEntry(
		read: PanelRead,
		name: string,
		skip: ReadonlySet<string> = new Set(),
		/** The folder the name is in, once one was opened, and the entries of the name seen before. */
		parent?: string,
		before: ReadonlySet<string> = new Set(),
	): Promise<{ readonly element: UiElement } | undefined> {
		for (let attempt = 0; attempt < 8; attempt++) {
			// The whole browser, not a search of it: the sidebar is told by its place, and the folder's
			// column by standing before the name's.
			const listed = await read(undefined, BROWSER_ROLES)
			const column = columnOf(listed, parent)
			const entries = entriesNamed(listed, name).filter((e) => {
				if (skip.has(e.ref)) return false
				if (parent === undefined) return true
				const own = columnOf(listed, e.ref)
				// In columns the folder's contents are in a later one; in one list they appear anew.
				return column !== undefined && own !== undefined ? own > column : !before.has(e.ref)
			})
			const entry = entries.at(-1)
			if (entry) return { element: entry }
			await (
				this.options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
			)(150)
		}
		return undefined
	}

	private async confirmPick(
		read: PanelRead,
		act: PanelAct,
		confirm: boolean,
		via: PickFileResult['via'],
	): Promise<PickFileResult> {
		if (!confirm) return { ok: true, detail: 'the path is entered; the panel is still open', via }
		const elements = await read().catch(() => undefined)
		if (!elements)
			return {
				ok: false,
				detail: 'the path is entered, but the window could not be read, so nothing was confirmed',
				via,
			}
		if (!findPanel(elements.map((e) => e.element)))
			return { ok: true, detail: 'the panel closed with the file chosen', closed: true, via }
		const button = findDefaultButton(elements)
		if (!button)
			return {
				ok: false,
				detail:
					'the path is entered; the panel has no Open, Choose or Save button in view to press',
				via,
			}
		const pressed = await act(button.ref, 'invoke')
		if (!pressed.ok)
			return { ok: false, detail: pressed.detail ?? `${button.name} did not press`, via }
		return { ok: true, detail: `pressed ${button.name}`, via }
	}

	forgetRefs(): void {
		this.refs.clear()
	}
}

// ---------------------------------------------------------------------------
// Open and save panels
// ---------------------------------------------------------------------------

export interface PickFileResult {
	readonly ok: boolean
	readonly detail: string
	/** The window shows no open or save panel; nothing was sent. */
	readonly noPanel?: boolean
	/** The panel closed with the file chosen. */
	readonly closed?: boolean
	/** Which part of the panel took the path. */
	readonly via?: 'go_sheet' | 'path_field' | 'browse'
}

/**
 * The entries of this name in a panel's browser: the row (a list) or the item (a column) that holds
 * the name, which `select` picks, or the name itself where its holder is not in the tree.
 */
function entriesNamed(listed: readonly Located[], name: string): UiElement[] {
	return listed
		.filter(
			(e) =>
				!e.inSidebar &&
				isRole(e.element, 'textfield', 'statictext') &&
				(e.element.value === name || ownName(e.element) === name),
		)
		.flatMap((h) => {
			const e =
				lastOf(h.ancestors, (a) => a.ref !== '' && isRole(a, 'group', 'row')) ??
				(h.element.ref !== '' ? h.element : undefined)
			return e ? [e] : []
		})
}

/** Where, in reading order, the column that holds this control begins; undefined outside columns. */
function columnOf(listed: readonly Located[], ref: string | undefined): number | undefined {
	if (ref === undefined) return
	const found = listed.find((e) => e.element.ref === ref)
	const column = found && lastOf(found.ancestors, (a) => isRole(a, 'list', 'column'))
	if (!column) return
	return listed.findIndex((e) => e.element === column)
}

type PanelRead = (query?: string, roles?: string) => Promise<readonly Located[]>

/** The roles of a panel's file browser: its columns, rows and names. */
const BROWSER_ROLES = 'AXBrowser,AXColumn,AXList,AXOutline,AXRow,AXGroup,AXStaticText,AXTextField'

type PanelAct = (ref: string, action: UiElementAction, value?: string) => Promise<UiActResult>

/** Whether a write was taken: one that reads back otherwise is not confirmed. */
const tookAsWritten = (set: UiActResult): boolean =>
	set.ok && !(set.delivery === 'delivered_unverified' && set.detail !== undefined)

const PANEL_ROLES =
	'AXSheet,AXWindow,AXButton,AXMenuItem,AXMenuButton,AXTextField,AXComboBox,AXSearchField'
const GO_TO_FOLDER = /^go to( the)? folder/i
const DEFAULT_BUTTON = /^(open|choose|select|save)$/i

function lastOf<T>(items: readonly T[], test: (item: T) => boolean): T | undefined {
	for (let i = items.length - 1; i >= 0; i--) if (test(items[i] as T)) return items[i]
	return undefined
}

/** An element with the elements above it, and whether it sits in the panel's sidebar. */
interface Located {
	readonly element: UiElement
	readonly ancestors: readonly UiElement[]
	readonly inSidebar: boolean
}

function flatten(root: UiElement): Located[] {
	const out: Located[] = []
	// A panel's sidebar is named in the system's language: where none is called "sidebar", it is
	// the first outline of the panel.
	const sidebar = firstOf(root, (e) => e.name === 'sidebar') ?? firstOf(root, isOutline)
	const walk = (element: UiElement, ancestors: readonly UiElement[]): void => {
		out.push({
			element,
			ancestors,
			inSidebar: sidebar !== undefined && ancestors.includes(sidebar),
		})
		for (const child of element.children ?? []) walk(child, [...ancestors, element])
	}
	walk(root, [])
	return out
}

const isRole = (element: UiElement, ...roles: string[]): boolean =>
	roles.includes(stripAx(element.role))

const isOutline = (element: UiElement): boolean => isRole(element, 'outline')

function firstOf(root: UiElement, test: (e: UiElement) => boolean): UiElement | undefined {
	if (test(root)) return root
	for (const child of root.children ?? []) {
		const found = firstOf(child, test)
		if (found) return found
	}
	return undefined
}

// AppKit gives its panels and their buttons identifiers that are the same in every language. The
// English names below them are for a panel that carries none.
const PANEL_IDS: ReadonlySet<string> = new Set(['open-panel', 'save-panel'])
const hasId = (element: UiElement, id: string): boolean => element.automationId === id

/**
 * A panel shows by its identifier, by its two buttons' identifiers, or as a Cancel button beside an
 * Open, Choose, Select or Save one.
 */
function findPanel(elements: readonly UiElement[], identified = false): boolean {
	if (elements.some((e) => PANEL_IDS.has(e.automationId ?? ''))) return true
	const buttons = elements.filter((e) => isRole(e, 'button'))
	if (buttons.some((b) => hasId(b, 'OKButton')) && buttons.some((b) => hasId(b, 'CancelButton')))
		return true
	if (identified) return false
	return (
		buttons.some((b) => /^cancel$/i.test(b.name)) &&
		buttons.some((b) => DEFAULT_BUTTON.test(b.name))
	)
}

function findDefaultButton(elements: readonly Located[]): UiElement | undefined {
	const buttons = elements.filter((e) => e.element.ref && isRole(e.element, 'button'))
	return (
		buttons.find((e) => hasId(e.element, 'OKButton')) ??
		buttons.find((e) => DEFAULT_BUTTON.test(e.element.name))
	)?.element
}

/**
 * The "Go to the folder" sheet holds a path field, and either a Go button or a field that is
 * confirmed by itself.
 */
function findGoSheet(
	elements: readonly Located[],
): { readonly field: UiElement; readonly go: UiElement } | undefined {
	const typed = elements.find((e) => e.element.ref && hasId(e.element, 'PathTextField'))?.element
	if (typed?.actions?.includes('invoke')) return { field: typed, go: typed }
	for (const sheet of elements.filter((e) => isRole(e.element, 'sheet'))) {
		const inside = flatten(sheet.element).map((e) => e.element)
		const field = inside.find((e) => e.ref && isRole(e, 'textfield', 'combobox'))
		const go = inside.find((e) => e.ref && isRole(e, 'button') && /^go$/i.test(e.name))
		if (field && go) return { field, go }
	}
	return undefined
}

/** The name the application gave a control; text that only stands beside it names nothing here. */
const ownName = (element: UiElement): string => (element.nameInferred ? '' : element.name)

/**
 * A save panel's name field takes a full path. Never the search field (it holds a search button), and
 * never a name inside the file browser, where every file's name is a text field.
 */
function findPathField(elements: readonly Located[]): UiElement | undefined {
	const fields = elements.filter(
		(e) =>
			e.element.ref &&
			isRole(e.element, 'textfield', 'combobox') &&
			!e.ancestors.some((a) => isRole(a, 'browser', 'outline', 'table', 'list', 'row')) &&
			!/search/i.test(ownName(e.element)) &&
			!(e.element.children ?? []).some((c) => /search/i.test(ownName(c))),
	)
	return (
		fields.find((f) => /save as|name|path|go to|folder|where/i.test(ownName(f.element))) ??
		(fields.length === 1 ? fields[0] : undefined)
	)?.element
}

// ---------------------------------------------------------------------------
// Views of a tree
// ---------------------------------------------------------------------------

/** Original element of a rebuilt (frozen) one, so a pruned view still finds its node. */
const original = new WeakMap<UiElement, UiElement>()

function isSilent(element: UiElement): boolean {
	return (
		(element.actions?.length ?? 0) === 0 &&
		(element.hiddenChildren ?? 0) === 0 &&
		element.name.trim().length === 0 &&
		element.value === undefined
	)
}

function visibleCount(element: UiElement): number {
	let count = isSilent(element) ? 0 : 1
	for (const child of element.children ?? []) count += visibleCount(child)
	return count
}

/** The elements that match, with every element above them. */
function prune(root: UiElement, matches: (element: UiElement) => boolean): UiElement {
	const walk = (element: UiElement): UiElement | undefined => {
		const kept = (element.children ?? []).map(walk).filter((c): c is UiElement => c !== undefined)
		if (!matches(element) && kept.length === 0) return undefined
		const { children: _children, hiddenChildren: _hidden, ...rest } = element
		const copy = Object.freeze({
			...rest,
			...(kept.length > 0 ? { children: Object.freeze(kept) } : {}),
		}) as UiElement
		original.set(copy, element)
		return copy
	}
	const { children: _children, ...bare } = root
	return walk(root) ?? (Object.freeze({ ...bare, hiddenChildren: 0 }) as UiElement)
}

/**
 * The top of a big tree, breadth first, so the window's layout shows before
 * any one region's detail; what is left out is counted on the element that
 * holds it, and that element is a region the model can open.
 */
function outlineOf(
	root: UiElement,
	budget: number,
	page?: { readonly offset: number },
): { root: UiElement; regions: boolean; next: number | undefined } {
	const keep = new Set<UiElement>([root])
	const queue: UiElement[] = [root]
	let used = isSilent(root) ? 0 : 1
	let next: number | undefined
	while (queue.length > 0) {
		const element = queue.shift() as UiElement
		const isRoot = element === root
		const children = element.children ?? []
		const first = isRoot && page ? Math.min(page.offset, children.length) : 0
		const cap = isRoot && page ? OUTLINE_PAGE : OUTLINE_PER_PARENT
		let listed = 0
		let cut = false
		for (let index = first; index < children.length; index++) {
			const child = children[index] as UiElement
			const cost = isSilent(child) ? 0 : 1
			if (cut || used + cost > budget || listed + cost > cap || keep.size > budget * 4) {
				cut = true
				if (isRoot && page && next === undefined) next = index
				continue
			}
			used += cost
			listed += cost
			keep.add(child)
			queue.push(child)
		}
	}
	let regions = false
	const build = (element: UiElement): UiElement => {
		const children = element.children ?? []
		const kept = children.filter((c) => keep.has(c)).map(build)
		const hidden = children.length - kept.length + (element.hiddenChildren ?? 0)
		if (children.length - kept.length > 0) regions = true
		const { children: _children, hiddenChildren: _hidden, ...rest } = element
		const copy = Object.freeze({
			...rest,
			...(kept.length > 0 ? { children: Object.freeze(kept) } : {}),
			...(hidden > 0 ? { hiddenChildren: hidden } : {}),
		}) as UiElement
		original.set(copy, element)
		return copy
	}
	return { root: build(root), regions, next }
}
