import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
	ComputerUseAction,
	ComputerUseCapabilities,
	ComputerUseResult,
	ComputerUseSettleRequest,
	ComputerUseSettleResult,
	DisplayGeometry,
	DisplayInfo,
	FocusWindowResult,
	Point,
	ScreenArea,
	ScreenshotResult,
	UiActResult,
	UiElementAction,
	UiPickFileResult,
	UiSnapshot,
	UiSnapshotOptions,
	WindowBinding,
	WindowInfo,
	WindowInputAction,
	WindowInputResult,
	WindowScreenshotResult,
} from '@namzu/sdk'
import type { MacA11yHandle } from '../a11y/macos.js'
import type { ForegroundLadder } from '../foreground/ladder.js'
import { holdForPerson } from '../foreground/quiet.js'
import type { LiveModifier } from '../live-input.js'
import { CallAbortedError, currentCallSignal, markSent } from '../util/call-scope.js'
import { hasExecutable, runCommand, runCommandOrThrow } from '../util/spawn.js'
import {
	type LiveDraftTarget,
	type LiveVisualTarget,
	MacAxSurface,
	type MacPointer,
	type MacPointerPreview,
	reportPointer,
} from './darwin-ax.js'
import { ActionCapabilityError, type Adapter, AdapterUnavailableError } from './types.js'

// ---------------------------------------------------------------------------
// Key code table — AppleScript System Events `key code` for non-printable keys.
// Covers the non-printable keys a pointer-and-keyboard tool needs.
// Printable keys go through `keystroke`, not `key code`.
// ---------------------------------------------------------------------------

const KEY_CODES: Readonly<Record<string, number>> = {
	return: 36,
	enter: 76,
	tab: 48,
	space: 49,
	escape: 53,
	esc: 53,
	backspace: 51,
	delete: 51,
	forward_delete: 117,
	left: 123,
	right: 124,
	down: 125,
	up: 126,
	page_up: 116,
	page_down: 121,
	home: 115,
	end: 119,
	f1: 122,
	f2: 120,
	f3: 99,
	f4: 118,
	f5: 96,
	f6: 97,
	f7: 98,
	f8: 100,
	f9: 101,
	f10: 109,
	f11: 103,
	f12: 111,
	f13: 105,
	f14: 107,
	f15: 113,
	f16: 106,
	f17: 64,
	f18: 79,
	f19: 80,
	f20: 90,
	help: 114,
}

/** The virtual key codes of the left-hand modifier keys, for a modifier pressed on its own. */
const MODIFIER_KEY_CODES: Readonly<Record<LiveModifier, number>> = {
	command: 55,
	shift: 56,
	option: 58,
	control: 59,
	fn: 63,
}

/** The right-hand modifier keys of a live key, for one that has to be told from its left-hand twin. */
const RIGHT_MODIFIERS: Readonly<Record<string, { code: number; modifier: LiveModifier }>> = {
	right_command: { code: 54, modifier: 'command' },
	right_cmd: { code: 54, modifier: 'command' },
	right_shift: { code: 60, modifier: 'shift' },
	right_option: { code: 61, modifier: 'option' },
	right_alt: { code: 61, modifier: 'option' },
	right_control: { code: 62, modifier: 'control' },
	right_ctrl: { code: 62, modifier: 'control' },
}

let graphemes: Intl.Segmenter | undefined

/** One user-perceived character, without control characters or line and paragraph separators. */
function oneCharacter(text: string): boolean {
	if (!text || text.length > 16 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return false
	graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
	return [...graphemes.segment(text)].length === 1
}

/** The fixed code of a named key, never a name inherited from `Object.prototype`. */
function namedKeyCode(name: string): number | undefined {
	return Object.hasOwn(KEY_CODES, name) ? KEY_CODES[name] : undefined
}

/**
 * What a live key names, for the macOS helper. A named key and a modifier on its own have fixed key
 * codes; `modifier` says which modifier the code is. One character is left to the helper, which finds
 * it on the keyboard layout selected at the moment of the press. A combination such as `cmd+t` names
 * its last key, as it always has here: the modifiers of a live key come from the input itself.
 * Undefined for a name no key has.
 */
export function liveKeyOf(
	key: string,
):
	| { readonly code: number; readonly modifier?: LiveModifier }
	| { readonly character: string }
	| undefined {
	const name = key.toLowerCase()
	const named = namedKeyCode(name)
	if (named !== undefined) return { code: named }
	if (Object.hasOwn(MODIFIER_KEY_CODES, name)) {
		const modifier = name as LiveModifier
		return { code: MODIFIER_KEY_CODES[modifier], modifier }
	}
	const right = Object.hasOwn(RIGHT_MODIFIERS, name) ? RIGHT_MODIFIERS[name] : undefined
	if (right) return { ...right }
	const character = key.normalize('NFC')
	if (oneCharacter(character)) return { character }
	if (!key.includes('+')) return undefined
	let mainKey: string
	try {
		mainKey = parseKeyCombo(key).mainKey
	} catch {
		return undefined
	}
	const code = namedKeyCode(mainKey.toLowerCase())
	if (code !== undefined) return { code }
	const last = mainKey.normalize('NFC')
	return oneCharacter(last) ? { character: last } : undefined
}

const MODIFIER_ALIASES: Readonly<Record<string, 'command' | 'control' | 'option' | 'shift'>> = {
	cmd: 'command',
	command: 'command',
	meta: 'command',
	super: 'command',
	win: 'command',
	ctrl: 'control',
	control: 'control',
	opt: 'option',
	option: 'option',
	alt: 'option',
	shift: 'shift',
}

/** Virtual key codes of the printable keys on a US layout, for shortcuts (`cmd+a`). */
const ANSI_KEY_CODES: Readonly<Record<string, number>> = {
	a: 0,
	s: 1,
	d: 2,
	f: 3,
	h: 4,
	g: 5,
	z: 6,
	x: 7,
	c: 8,
	v: 9,
	b: 11,
	q: 12,
	w: 13,
	e: 14,
	r: 15,
	y: 16,
	t: 17,
	'1': 18,
	'2': 19,
	'3': 20,
	'4': 21,
	'6': 22,
	'5': 23,
	'=': 24,
	'9': 25,
	'7': 26,
	'-': 27,
	'8': 28,
	'0': 29,
	']': 30,
	o: 31,
	u: 32,
	'[': 33,
	i: 34,
	p: 35,
	l: 37,
	j: 38,
	"'": 39,
	k: 40,
	';': 41,
	'\\': 42,
	',': 43,
	'/': 44,
	n: 45,
	m: 46,
	'.': 47,
	'`': 50,
}

interface ParsedKeyCombo {
	readonly modifiers: readonly ('command' | 'control' | 'option' | 'shift')[]
	readonly mainKey: string
}

export function parseKeyCombo(input: string): ParsedKeyCombo {
	const parts = input
		.split('+')
		.map((p) => p.trim())
		.filter((p) => p.length > 0)
	if (parts.length === 0) {
		throw new Error('parseKeyCombo: empty key combo')
	}
	const mainKey = parts[parts.length - 1]
	if (!mainKey) throw new Error(`parseKeyCombo: missing main key in "${input}"`)
	const mods = parts.slice(0, -1).map((m) => {
		const normalized = MODIFIER_ALIASES[m.toLowerCase()]
		if (!normalized) throw new Error(`parseKeyCombo: unknown modifier "${m}"`)
		return normalized
	})
	return { modifiers: mods, mainKey }
}

/** A key combination as a virtual key code and modifier names, for events posted to a window. */
export function keyEventOf(input: string): { code: number; flags: readonly string[] } {
	const { modifiers, mainKey } = parseKeyCombo(input)
	const code = KEY_CODES[mainKey.toLowerCase()] ?? ANSI_KEY_CODES[mainKey.toLowerCase()]
	if (code === undefined) throw new Error(`DarwinAdapter: unknown key "${mainKey}"`)
	return { code, flags: modifiers }
}

function unknownKey(mainKey: string): Error {
	return new Error(
		`DarwinAdapter: unknown key "${mainKey}" — use a named key (see KEY_CODES) or a single character`,
	)
}

const PASSWORD_NOT_PRESSED =
	'Nothing was pressed: this is a password field, and only the person types there. Ask them to do this step.'
const PASSWORD_NOT_TYPED =
	'Nothing was typed: a password field has the keyboard, and only the person types there. Ask them to do this step.'

/** One key or run of text of a script, and whether it can move the keyboard. */
interface TypedStep {
	readonly statement: string
	readonly moves?: 'tab' | 'line'
}

const PASSWORD_CUT_SHORT =
	'Part of the text was typed and the rest was not: a password field took the keyboard, and only the person types there. Ask them to do this step.'

/** A step the adapter did not send, with what it tells the model. */
function notSent(detail: string) {
	return { type: 'ok', delivery: 'not_delivered', retrySafety: 'safe', detail } as const
}

/** What the scripts below answer where the input would go to a password field. */
function saysPassword(reply: { readonly stdout?: { toString(): string } } | undefined): boolean {
	return reply?.stdout?.toString().trim() === 'password'
}

/**
 * AppleScript for System Events that runs each of `statements`, keys and text, only while no
 * password field has the keyboard; it answers `password` where one had it before anything was sent,
 * and `partial` where it took the keyboard between two of them. The field with the keyboard says
 * what it is. Where it cannot be read as a place for text, secure keyboard input held by the front
 * app, or by a process that is no app, stands for a password field.
 */
function unlessPassword(statements: readonly TypedStep[]): string {
	const check = String.raw`on passwordHasKeyboard()
	tell application "System Events"
		set isText to false
		set frontID to ""
		try
			set frontApp to first application process whose frontmost is true
			set frontID to (unix id of frontApp) as text
			set focusedControl to value of attribute "AXFocusedUIElement" of frontApp
		end try
		try
			set focusedRole to value of attribute "AXRole" of focusedControl
			if focusedRole is "AXSecureTextField" then return true
			if focusedRole is in {"AXTextField", "AXTextArea", "AXComboBox"} then set isText to true
		end try
		try
			if value of attribute "AXSubrole" of focusedControl is "AXSecureTextField" then return true
		end try
		try
			if value of attribute "AXProtectedContent" of focusedControl is true then return true
		end try
		if not isText then
			set holder to do shell script "/usr/sbin/ioreg -l -d 1 -w 0 | /usr/bin/sed -n 's/.*\"kCGSSessionSecureInputPID\"=\\([0-9]*\\).*/\\1/p'"
			if holder is not "" then
				if holder is frontID or not (exists (first application process whose unix id is (holder as integer))) then return true
			end if
		end if
		return false
	end tell
end passwordHasKeyboard`
	const lines = statements.flatMap(({ moves }, index) => (moves === 'line' ? [index] : []))
	// The line breaks a form is likeliest to move on: the first, and the last with text after it.
	const settled = new Set([lines[0], lines.filter((index) => index < statements.length - 1).at(-1)])
	const sends = statements.map(({ statement }, index) => {
		const sent = `tell application "System Events" to ${statement}`
		if (index === 0) return `if passwordHasKeyboard() then return "password"\n${sent}`
		// A tab or a line break sent before may have moved the keyboard. A tab's move is given a
		// moment to show, and so is that of the first and the last line break: a form can move on
		// with either. The others are only looked after, since a text in its box can hold many.
		const moved = statements[index - 1]?.moves
		if (!moved) return sent
		const wait = moved === 'tab' || settled.has(index - 1) ? 'delay 0.1\n' : ''
		return `${wait}if passwordHasKeyboard() then return "partial"\n${sent}`
	})
	return [check, ...sends].join('\n')
}

/** JavaScript for `osascript` that answers `password` where the control at a point takes one. */
function passwordAtScript({ x, y }: Point): string {
	return `ObjC.import('ApplicationServices')
function run() {
	const read = (element, name) => {
		const out = Ref()
		return $.AXUIElementCopyAttributeValue(element, $(name), out) === 0 ? out[0] : undefined
	}
	const text = (value) => (value === undefined ? '' : ObjC.unwrap(ObjC.castRefToObject(value)))
	const found = Ref()
	const system = $.AXUIElementCreateSystemWide()
	if ($.AXUIElementCopyElementAtPosition(system, ${x}, ${y}, found) !== 0) return 'other'
	let element = found[0]
	for (let level = 0; level < 3 && element !== undefined; level++) {
		if (
			[read(element, 'AXRole'), read(element, 'AXSubrole')].map(text).includes('AXSecureTextField') ||
			text(read(element, 'AXProtectedContent')) == true
		)
			return 'password'
		element = read(element, 'AXParent')
	}
	return 'other'
}`
}

/** A program the adapter waits for, ended when its call is stopped. */
function run(command: string, args: readonly string[], timeoutMs?: number) {
	const signal = currentCallSignal()
	const limit = timeoutMs === undefined ? {} : { timeoutMs }
	return signal || timeoutMs !== undefined
		? runCommandOrThrow(command, args, { ...limit, ...(signal ? { signal } : {}) })
		: runCommandOrThrow(command, args)
}

/** One that acts on the screen: counted as sent from when it starts, never started once stopped. */
function act(command: string, args: readonly string[], timeoutMs?: number) {
	if (currentCallSignal()?.aborted) throw new CallAbortedError(command, false)
	markSent()
	return run(command, args, timeoutMs)
}

function modifiersClause(mods: readonly ('command' | 'control' | 'option' | 'shift')[]): string {
	if (mods.length === 0) return ''
	const items = mods.map((m) => `${m} down`)
	const list = items.length === 1 ? items[0] : `{${items.join(', ')}}`
	return ` using ${list}`
}

function escapeAppleScriptString(text: string): string {
	return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

// ---------------------------------------------------------------------------
// Capability probe
// ---------------------------------------------------------------------------

interface ProbeResult {
	readonly hasScreencapture: boolean
	readonly hasOsascript: boolean
	readonly hasPbcopy: boolean
	readonly hasCliclick: boolean
}

async function probe(has = hasExecutable): Promise<ProbeResult> {
	const [hasScreencapture, hasOsascript, hasPbcopy, hasCliclick] = await Promise.all([
		has('screencapture'),
		has('osascript'),
		has('pbcopy'),
		has('cliclick'),
	])
	return { hasScreencapture, hasOsascript, hasPbcopy, hasCliclick }
}

/** What the adapter offers with these programs on PATH and, or not, the accessibility helper. */
function darwinCapabilities(probeResult: ProbeResult, hasAx: boolean): ComputerUseCapabilities {
	return Object.freeze({
		...(hasAx
			? {
					displays: true,
					windows: true,
					windowCapture: true,
					windowScroll: true,
					// The helper sends down and up to one window with the same flags.
					windowKeyChords: Object.freeze([
						'ctrl+a',
						'ctrl+e',
						'ctrl+u',
						'cmd+left',
						'cmd+right',
						'cmd+f',
					]),
					windowNamedKeys: Object.freeze([
						'pageup',
						'pagedown',
						'tab',
						'escape',
						'backspace',
						'space',
						'enter',
						'f1',
						'f2',
						'f3',
						'f4',
						'f5',
						'f6',
						'f7',
						'f8',
						'f9',
						'f10',
						'f11',
						'f12',
					]),
					uiTree: true,
					filePanel: true,
					awayWindows: true,
					maxClickCount: 3 as const,
				}
			: {}),
		displayServer: 'darwin',
		screenshot: probeResult.hasScreencapture,
		mouse: probeResult.hasOsascript,
		keyboard: probeResult.hasOsascript,
		cursorPosition: probeResult.hasCliclick,
		clipboard: probeResult.hasPbcopy,
		supportedActions: Object.freeze([
			...(probeResult.hasScreencapture ? ['screenshot' as const] : []),
			...(probeResult.hasOsascript
				? ['mouse_click' as const, 'type_text' as const, 'key' as const]
				: []),
			...(probeResult.hasCliclick
				? ['cursor_position' as const, 'mouse_move' as const, 'mouse_drag' as const]
				: []),
			...(hasAx ? ['scroll' as const] : []),
		]),
		mouseClickButtons: Object.freeze(
			probeResult.hasCliclick ? ['left' as const, 'right' as const] : ['left' as const],
		),
		mouseDragButtons: Object.freeze(probeResult.hasCliclick ? ['left' as const] : []),
	})
}

/** {@link DarwinAdapter.create}'s capabilities as far as they are known with no helper started. */
export async function plannedDarwinCapabilities(
	hasAx: boolean,
	has: (name: string) => Promise<boolean>,
): Promise<ComputerUseCapabilities> {
	return darwinCapabilities(await probe(has), hasAx)
}

// ---------------------------------------------------------------------------
// Adapter
// ---------------------------------------------------------------------------

export interface DarwinAdapterOptions {
	readonly verifyPointerOwner?: boolean
	readonly liveVisualTarget?: () => LiveVisualTarget | undefined
	readonly liveDraftTarget?: () => LiveDraftTarget | undefined
	readonly onPointer?: (point: MacPointer) => void
	readonly previewPointer?: MacPointerPreview
	/** The accessibility helper; absent, windows, the tree and scroll are not offered. */
	readonly ax?: MacA11yHandle
	/** The ladder that watches the person: a window action or a control press waits while they work in that window. */
	readonly foreground?: ForegroundLadder
	/** True where the host holds input up for the person's keys, buttons and scrolling: moving the mouse
	 * then puts nothing off, and the ladder is not asked to wait, only for its stop. */
	readonly personHolds?: boolean
	/** The person's actions as of the last look, where text must stop once they act again. */
	readonly personRevision?: () => number | undefined
	/** For tests: pixels per point instead of the display's. */
	readonly scale?: () => Promise<number>
}

/**
 * Units: the host contract is physical pixels. `screencapture` writes the
 * backing store (2880x1800 on a 1440x900-point Retina panel), while
 * `cliclick` and System Events work in points. The conversion happens here
 * and only here: every point going in is divided by pixels-per-point and
 * every point coming out is multiplied by it, once.
 *
 * Pixels-per-point is learned from a capture (its width over the display's
 * width in points), so it is the backing store's own ratio whatever "Looks
 * like" resolution is chosen; `system_profiler`'s panel pixels are not the
 * backing store in a scaled mode. Before the first capture the live panel
 * reads the primary backing scale from its helper. Other callers and older
 * helpers use `system_profiler`'s ratio, read once.
 */
export class DarwinAdapter implements Adapter {
	readonly capabilities: ComputerUseCapabilities
	/** Every route stops with its call: the helper is told to stop, and a program is ended. */
	readonly cancelsInFlight = true
	private readonly hasCliclick: boolean
	private geometry: Promise<MainDisplay> | undefined
	/** Captured pixels per point on the main display, from the latest capture. */
	private pixelsPerPoint: number | undefined
	/** The pixel size of the latest picture of the main display. */
	private pictured: Size | undefined

	private readonly ax: MacAxSurface | undefined
	/** The helper, which alone knows where each display is. */
	private displayHost: MacA11yHandle['host'] | undefined
	readonly backend: string
	readonly fallbackReason: string | undefined

	private constructor(
		probeResult: ProbeResult,
		ax?: MacAxSurface,
		note?: string,
		private readonly onPointer?: (point: MacPointer) => void,
		private readonly verifyPointerOwner = false,
	) {
		this.hasCliclick = probeResult.hasCliclick
		this.ax = ax
		this.backend = ax ? 'osascript + namzu-helper' : 'osascript'
		this.fallbackReason = note
		this.capabilities = darwinCapabilities(probeResult, ax !== undefined)
	}

	/**
	 * `options.ax` is the accessibility helper's host (see `createMacA11yHost`); it is built and started
	 * here, and when it cannot be the adapter works as before, with `fallbackReason` saying why.
	 */
	static async create(options: DarwinAdapterOptions = {}): Promise<DarwinAdapter> {
		const probeResult = await probe()
		const missing: string[] = []
		if (!probeResult.hasScreencapture) missing.push('screencapture')
		if (!probeResult.hasOsascript) missing.push('osascript')
		if (missing.length > 0) {
			throw new AdapterUnavailableError(
				`DarwinAdapter requires ${missing.join(' and ')} (macOS built-ins); not found on PATH`,
				missing,
			)
		}
		let surface: MacAxSurface | undefined
		let note: string | undefined
		if (options.ax) {
			const prepared = await options.ax.prepare()
			if (prepared.ok) {
				const adapterScale = options.scale
				surface = new MacAxSurface({
					host: options.ax.host,
					...(options.verifyPointerOwner
						? {
								verifyPointerOwner: true,
								liveVisualTarget: options.liveVisualTarget,
								liveDraftTarget: options.liveDraftTarget,
							}
						: {}),
					onPointer: options.onPointer,
					previewPointer: options.previewPointer,
					scale: adapterScale ?? (async () => (await readMainDisplay()).scaleFactor),
					...(options.personHolds ? { personHolds: true } : {}),
					...(options.personRevision ? { personRevision: options.personRevision } : {}),
					keyEvent: keyEventOf,
					...(options.foreground
						? {
								quiet: (windowId: string, app: string, requested?: true, takesFront?: true) =>
									holdForPerson(options.foreground, {
										hwnd: windowId,
										app,
										// Taking the front waits for stillness in every case. Otherwise, the
										// ladder's wait also counts pointer movement: where the host holds for
										// the person itself, only its stop is asked of the ladder.
										...(takesFront
											? { takesFront: true }
											: requested || options.personHolds
												? { requested: true }
												: {}),
									}),
							}
						: {}),
				})
				const perms = await options.ax.host.permissions().catch(() => undefined)
				if (perms && perms.steps.length > 0)
					note = `${perms.app} still needs permission: ${perms.steps.join(' ')}`
			} else {
				note = `the macOS accessibility helper is not in use: ${prepared.reason}`
			}
		}
		const adapter = new DarwinAdapter(
			probeResult,
			surface,
			note,
			options.onPointer,
			options.verifyPointerOwner,
		)
		if (surface) adapter.displayHost = options.ax?.host
		if (surface && !options.scale) surface.bindScale(() => adapter.scale())
		return adapter
	}

	async dispose(): Promise<void> {
		await this.ax?.close()
	}

	async release(): Promise<void> {
		this.ax?.release()
	}

	async listWindows(): Promise<readonly WindowInfo[]> {
		return this.requireAx().listWindows()
	}

	async listScreenAreas(): Promise<readonly ScreenArea[]> {
		return this.requireAx().listScreenAreas()
	}

	async focusWindow(id: string): Promise<FocusWindowResult> {
		return this.requireAx().focusWindow(id)
	}

	async captureWindow(id: string): Promise<WindowScreenshotResult> {
		return this.requireAx().captureWindow(id)
	}

	async bindWindow(id: string): Promise<WindowBinding> {
		return this.requireAx().bindWindow(id)
	}

	isFocusedWindow(window: WindowInfo): Promise<boolean> {
		return this.requireAx().isFocusedWindow(window)
	}

	sampleFocusedWindow(window: WindowInfo): Promise<(() => WindowScreenshotResult) | undefined> {
		return this.requireAx().sampleFocusedWindow(window)
	}

	async executeWindow(
		captureId: string,
		action: WindowInputAction,
	): Promise<WindowInputResult | undefined> {
		return this.requireAx().executeWindow(captureId, action)
	}

	async settleAfterInput(
		request: ComputerUseSettleRequest,
		signal?: AbortSignal,
	): Promise<ComputerUseSettleResult | undefined> {
		return this.ax?.settleAfterInput(request, signal)
	}

	async uiSnapshot(windowId?: string | number, options?: UiSnapshotOptions): Promise<UiSnapshot> {
		return this.requireAx().uiSnapshot(windowId, options)
	}

	async uiAct(ref: string, action: UiElementAction, value?: string): Promise<UiActResult> {
		return this.requireAx().uiAct(ref, action, value)
	}

	async invokeVisible(ref: string): Promise<UiActResult> {
		return this.requireAx().invokeVisible(ref)
	}

	async listAwayWindows(): Promise<readonly WindowInfo[]> {
		return this.ax ? this.ax.listAwayWindows() : []
	}

	/** Picks a file in the open or save panel in front, through its accessibility tree. macOS only. */
	async uiPickFile(
		path: string,
		options?: {
			readonly windowId?: string | number
			readonly held?: () => Promise<string | undefined>
		},
	): Promise<UiPickFileResult> {
		// Only a panel that says it is one: any window with a Cancel and a Save would take the path.
		const picked = await this.requireAx().pickFile(path, { ...options, identified: true })
		if (picked.noPanel)
			return { ...picked, delivery: 'not_delivered', retrySafety: 'safe', noPanel: true }
		// A panel that closed does not say which file was taken, and a step that failed may still have
		// moved it, so it is looked at before a retry.
		return {
			...picked,
			delivery: 'delivered_unverified',
			retrySafety: 'unsafe',
		}
	}

	private requireAx(): MacAxSurface {
		if (!this.ax)
			throw new AdapterUnavailableError(
				this.fallbackReason ?? 'the macOS accessibility helper is not running',
			)
		return this.ax
	}

	/** The main display in physical pixels (the capture's), with pixels per point. */
	async getDisplayGeometry(): Promise<DisplayGeometry> {
		const now = await this.mainNow()
		const main = now ?? (await this.readGeometry())
		const { logical } = main
		const scaleFactor = now?.scaleFactor ?? this.pixelsPerPoint ?? main.scaleFactor
		return {
			width: Math.round(logical.width * scaleFactor),
			height: Math.round(logical.height * scaleFactor),
			scaleFactor,
		}
	}

	/**
	 * Every display on the primary one's pixel grid, which is the grid window bounds are on: the
	 * global space is in points, and displays of different densities only share it at one scale.
	 */
	async listDisplays(): Promise<readonly DisplayInfo[]> {
		const listed = (await this.displayHost?.listDisplays()) ?? []
		const scale = listed.find((display) => display.primary)?.scale
		if (!scale) throw new Error('DarwinAdapter: the helper lists no primary display')
		this.pixelsPerPoint = scale
		return listed.map((display) => ({
			id: display.primary ? MAIN_DISPLAY : display.id,
			...display.bounds,
			scaleFactor: scale,
			primary: display.primary,
			...(display.name ? { name: display.name } : {}),
		}))
	}

	private async displayNamed(id: string): Promise<DisplayInfo> {
		const found = (await this.listDisplays()).find((display) => display.id === id)
		if (!found)
			throw new Error('That display is not connected any more. Take a new screenshot first.')
		return found
	}

	/** Where the display an action names starts on the grid; the primary one starts at (0, 0). */
	private async originOf(id: string | undefined): Promise<Point> {
		return id === undefined || id === MAIN_DISPLAY ? { x: 0, y: 0 } : this.displayNamed(id)
	}

	/**
	 * The main display as the helper has it, or undefined without one. The helper is told of every
	 * change, so nothing is asked and nothing is kept here.
	 */
	private async mainNow(): Promise<MainDisplay | undefined> {
		return this.displayHost
			? primaryBackingDisplay(this.displayHost).catch(() => undefined)
			: undefined
	}

	/**
	 * The main display as the system reports it, for where the helper does not answer. The report is
	 * slow, so it is kept until a picture does not fit it; a failed read is retried next time.
	 */
	private readGeometry(): Promise<MainDisplay> {
		if (!this.geometry) {
			this.geometry = readMainDisplay().catch((error: unknown) => {
				this.geometry = undefined
				throw error
			})
		}
		return this.geometry
	}

	private async scale(): Promise<number> {
		const now = await this.mainNow()
		return now?.scaleFactor ?? this.pixelsPerPoint ?? (await this.readGeometry()).scaleFactor
	}

	private async toPoints(pixels: Point): Promise<Point> {
		const scale = await this.scale()
		return { x: Math.round(pixels.x / scale), y: Math.round(pixels.y / scale) }
	}

	private async toPixels(points: Point): Promise<Point> {
		const scale = await this.scale()
		return { x: Math.round(points.x * scale), y: Math.round(points.y * scale) }
	}

	async execute(action: ComputerUseAction): Promise<ComputerUseResult> {
		if (
			this.verifyPointerOwner &&
			(action.type === 'mouse_move' ||
				action.type === 'mouse_click' ||
				action.type === 'mouse_drag')
		) {
			throw new ActionCapabilityError(
				action.type,
				'mouse',
				'display pointer actions require a verified window target',
			)
		}
		if (action.type === 'screenshot')
			return { type: 'screenshot', result: await this.screenshot(action.display) }
		// Points arrive on one display and leave on the desktop.
		const origin = await this.originOf('display' in action ? action.display : undefined)
		const placed = (point: Point): Point => ({ x: point.x + origin.x, y: point.y + origin.y })
		switch (action.type) {
			case 'cursor_position': {
				const at = await this.toPixels(await this.cursorPosition())
				return { type: 'cursor_position', point: { x: at.x - origin.x, y: at.y - origin.y } }
			}
			case 'mouse_move':
				await this.mouseMove(placed(action.to))
				return { type: 'ok' }
			case 'mouse_click':
				return (await this.mouseClick(placed(action.at), action.button))
					? { type: 'ok' }
					: notSent(PASSWORD_NOT_PRESSED)
			case 'mouse_drag':
				if (action.button !== 'left')
					throw new ActionCapabilityError(
						'mouse_drag',
						'mouse',
						'macOS drag supports only the left button',
					)
				return (await this.mouseDrag(placed(action.from), placed(action.to)))
					? { type: 'ok' }
					: notSent(PASSWORD_NOT_PRESSED)
			case 'scroll':
				// A wheel step for no window goes out system-wide, at the person's pointer's expense.
				// Where input must leave that pointer alone, only a captured window is scrolled.
				if (this.ax && this.verifyPointerOwner)
					return {
						type: 'ok',
						delivery: 'not_delivered',
						retrySafety: 'safe',
						detail: 'Capture the window first and scroll inside it. Nothing was scrolled.',
					}
				if (this.ax) {
					await this.ax.scrollAt(placed(action.at), action.direction, action.amount)
					return { type: 'ok' }
				}
				throw new ActionCapabilityError(
					action.type,
					'mouse',
					'scroll is not supported on macOS without the Namzu helper (it builds with the Xcode Command Line Tools); use keyboard page navigation instead',
				)
			case 'type_text':
				if (this.ax) return { type: 'ok', ...(await this.ax.typeDisplay(action.text)) }
				switch (await this.typeText(action.text)) {
					case 'password':
						return notSent(PASSWORD_NOT_TYPED)
					case 'partial':
						return {
							type: 'ok',
							delivery: 'delivered_unverified',
							retrySafety: 'unsafe',
							detail: PASSWORD_CUT_SHORT,
							interrupted: true,
						}
					default:
						return { type: 'ok' }
				}
			case 'key':
				if (this.ax) return { type: 'ok', ...(await this.pressKeyByHelper(this.ax, action.keys)) }
				return (await this.pressKey(action.keys)) ? { type: 'ok' } : notSent(PASSWORD_NOT_TYPED)
		}
	}

	// --- screenshot ---------------------------------------------------------

	private async screenshot(id?: string): Promise<ScreenshotResult> {
		const other = id === undefined || id === MAIN_DISPLAY ? undefined : await this.displayNamed(id)
		const tmpPath = join(tmpdir(), `namzu-cu-${randomUUID()}.png`)
		let data: Buffer
		try {
			// `-m` is the main display; another one is named by its rectangle, in points.
			const which = other
				? [
						'-R',
						[other.x, other.y, other.width, other.height]
							.map((value) => Math.round(value / other.scaleFactor))
							.join(','),
					]
				: ['-m']
			await run('screencapture', ['-t', 'png', '-x', ...which, tmpPath])
			data = await readFile(tmpPath)
		} finally {
			await unlink(tmpPath).catch(() => undefined)
		}
		const dims = decodePngDims(data)
		if (other) return { data, mimeType: 'image/png', ...dims, display: other }
		const helper = await this.mainNow()
		let main = helper ?? (await this.readGeometry().catch(() => undefined))
		// A picture of another size than the last one, or than the helper's display: macOS changed it
		// without a word to us, so it is read again and the picture and the input after it agree. The
		// report's own size is not compared: a scaled resolution is pictured at another one.
		const expected = this.pictured ?? helper?.physical
		this.pictured = dims
		if (expected && (dims.width !== expected.width || dims.height !== expected.height)) {
			this.geometry = undefined
			this.displayHost?.forgetDisplays?.()
			main = (await this.mainNow()) ?? (await this.readGeometry().catch(() => undefined))
		}
		const ratio = main && main.logical.width > 0 ? dims.width / main.logical.width : 1
		const scaleFactor = Number.isFinite(ratio) && ratio > 0 ? ratio : 1
		this.pixelsPerPoint = main ? scaleFactor : undefined
		const display: DisplayInfo = {
			id: MAIN_DISPLAY,
			x: 0,
			y: 0,
			width: dims.width,
			height: dims.height,
			scaleFactor,
			primary: true,
		}
		return { data, mimeType: 'image/png', width: dims.width, height: dims.height, display }
	}

	// --- cursor position (requires cliclick) --------------------------------

	/** The cursor in points, as cliclick reports it; {@link execute} converts it. */
	private async cursorPosition(): Promise<Point> {
		if (!this.hasCliclick) {
			throw new ActionCapabilityError(
				'cursor_position',
				'cursorPosition',
				'install `cliclick` (brew install cliclick) to enable cursor position on macOS',
			)
		}
		const result = await run('cliclick', ['p'])
		// cliclick p emits "x,y"
		const [xStr, yStr] = result.stdout.toString('utf8').trim().replaceAll('=', '').split(',')
		const x = Number(xStr)
		const y = Number(yStr)
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			throw new Error(
				`DarwinAdapter: unexpected cliclick output "${result.stdout.toString('utf8')}"`,
			)
		}
		return { x, y }
	}

	// --- mouse --------------------------------------------------------------

	// Each takes physical pixels and converts to points after its refusals,
	// so a refused gesture never costs a display read.

	private async mouseMove(pixels: Point) {
		if (this.hasCliclick) {
			const to = await this.toPoints(pixels)
			await act('cliclick', [`m:${cliclickPoint(to)}`])
			reportPointer(this.onPointer, 'move', to)
			return
		}
		throw new ActionCapabilityError(
			'mouse_move',
			'mouse',
			'install `cliclick` (brew install cliclick) to enable mouse move on macOS; click remains available without it',
		)
	}

	/** Whether the control at a point, in global points, takes a password; false where it cannot be told. */
	private async onPasswordField(at: Point): Promise<boolean> {
		if (this.ax) return this.ax.passwordAt(at)
		try {
			const reply = await run('osascript', ['-l', 'JavaScript', '-e', passwordAtScript(at)])
			return saysPassword(reply)
		} catch {
			return false
		}
	}

	/** False where the press would go to a password field, and nothing was pressed. */
	private async mouseClick(pixels: Point, button: 'left' | 'right' | 'middle'): Promise<boolean> {
		if (button === 'middle')
			throw new ActionCapabilityError(
				'mouse_click',
				'mouse',
				'middle-click is not supported by this macOS adapter',
			)
		if (!this.hasCliclick && button !== 'left') {
			throw new ActionCapabilityError(
				'mouse_click',
				'mouse',
				`${button}-click requires \`cliclick\` on macOS (osascript only supports left-click)`,
			)
		}
		const at = await this.toPoints(pixels)
		if (await this.onPasswordField(at)) return false
		if (this.hasCliclick) {
			const prefix = button === 'right' ? 'rc' : 'c'
			await act('cliclick', [`${prefix}:${cliclickPoint(at)}`])
		} else {
			const script = `tell application "System Events" to click at {${at.x}, ${at.y}}`
			await act('osascript', ['-e', script])
		}
		reportPointer(this.onPointer, 'click', at)
		return true
	}

	/** False where either end is a password field, and nothing was dragged. */
	private async mouseDrag(fromPixels: Point, toPixels: Point): Promise<boolean> {
		if (!this.hasCliclick) {
			throw new ActionCapabilityError(
				'mouse_drag',
				'mouse',
				'install `cliclick` (brew install cliclick) to enable drag on macOS',
			)
		}
		const from = await this.toPoints(fromPixels)
		const to = await this.toPoints(toPixels)
		if ((await this.onPasswordField(from)) || (await this.onPasswordField(to))) return false
		await act('cliclick', [`dd:${cliclickPoint(from)}`, `du:${cliclickPoint(to)}`])
		reportPointer(this.onPointer, 'drag', to)
		return true
	}

	// --- keyboard -----------------------------------------------------------

	// With the helper, text and keys are its own commands; System Events only where there is none.

	private async pressKeyByHelper(ax: MacAxSurface, combo: string) {
		const { modifiers, mainKey } = parseKeyCombo(combo)
		const code = KEY_CODES[mainKey.toLowerCase()]
		if (code !== undefined) return ax.keyDisplay({ code, flags: modifiers })
		if (mainKey.length !== 1) throw unknownKey(mainKey)
		return ax.keyDisplay({ character: mainKey, flags: modifiers })
	}

	/** `password` where nothing was typed, `partial` where only the text before one was. */
	private async typeText(text: string): Promise<'password' | 'partial' | undefined> {
		// Each tab and line break can move the keyboard, so what follows one is checked again.
		const parts = text.split(/([\t\r\n])/).filter(Boolean)
		const script = unlessPassword(
			(parts.length > 0 ? parts : [text]).map((part) => ({
				statement: `keystroke "${escapeAppleScriptString(part)}"`,
				...(part === '\t' ? { moves: 'tab' as const } : {}),
				...(part === '\r' || part === '\n' ? { moves: 'line' as const } : {}),
			})),
		)
		// Each of them also costs a look at the field and at times a pause, so a long table is given
		// longer than the usual 15 s: the script must not be ended with part of it typed.
		const moves = parts.filter((part) => /^[\t\r\n]$/.test(part)).length
		const limit = moves > 0 ? 15_000 + moves * 300 : undefined
		const reply = (await act('osascript', ['-e', script], limit))?.stdout?.toString().trim()
		return reply === 'password' || reply === 'partial' ? reply : undefined
	}

	/** False where the key would write into a password field, and it was not sent. */
	private async pressKey(combo: string): Promise<boolean> {
		const { modifiers, mainKey } = parseKeyCombo(combo)
		const modifierClause = modifiersClause(modifiers)
		const code = KEY_CODES[mainKey.toLowerCase()]
		if (code === undefined && mainKey.length !== 1) throw unknownKey(mainKey)
		const statement =
			code !== undefined
				? `key code ${code}${modifierClause}`
				: `keystroke "${escapeAppleScriptString(mainKey)}"${modifierClause}`
		return !saysPassword(await act('osascript', ['-e', unlessPassword([{ statement }])]))
	}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface Size {
	readonly width: number
	readonly height: number
}

/** The id of the main display here, in captures and in the list. */
const MAIN_DISPLAY = 'main'

/** A point as `cliclick` reads it: a bare minus would mean "that far from where the pointer is". */
function cliclickPoint({ x, y }: Point): string {
	return [x, y].map((value) => (value < 0 ? `=${value}` : `${value}`)).join(',')
}

/** The main display in pixels and points, with the corresponding scale. */
interface MainDisplay {
	readonly physical: Size
	readonly logical: Size
	readonly scaleFactor: number
}

/** The helper uses primary backing pixels for all AX bounds. A second
 * display's own scale must never enter that conversion. */
async function primaryBackingDisplay(
	host: MacA11yHandle['host'],
): Promise<MainDisplay | undefined> {
	const primary = (await host.listDisplays()).filter((d) => d.primary)
	if (primary.length !== 1 || !primary[0]) return
	const { scale, bounds } = primary[0]
	const { width, height } = bounds
	if (
		bounds.x !== 0 ||
		bounds.y !== 0 ||
		!Number.isFinite(scale) ||
		scale <= 0 ||
		![width, height, width / scale, height / scale].every((n) => Number.isSafeInteger(n) && n > 0)
	)
		return
	return {
		physical: { width, height },
		logical: { width: width / scale, height: height / scale },
		scaleFactor: scale,
	}
}

async function readMainDisplay(): Promise<MainDisplay> {
	const result = await runCommandOrThrow('system_profiler', ['-json', 'SPDisplaysDataType'])
	const parsed = JSON.parse(result.stdout.toString('utf8')) as {
		SPDisplaysDataType?: readonly {
			spdisplays_ndrvs?: readonly {
				_spdisplays_resolution?: string
				_spdisplays_pixels?: string
				spdisplays_main?: string
			}[]
		}[]
	}
	// The main display need not be the first one, nor on the first graphics processor.
	const displays = parsed.SPDisplaysDataType?.flatMap((card) => card.spdisplays_ndrvs ?? []) ?? []
	const primary =
		displays.find((display) => display.spdisplays_main === 'spdisplays_yes') ?? displays[0]
	if (!primary) {
		throw new Error('DarwinAdapter: could not parse display geometry from system_profiler')
	}
	const physical = parsePixelDims(primary._spdisplays_pixels ?? primary._spdisplays_resolution)
	const logical = parsePixelDims(primary._spdisplays_resolution)
	if (!physical || !logical) {
		throw new Error('DarwinAdapter: missing pixel/resolution fields in system_profiler output')
	}
	const ratio = logical.width > 0 ? physical.width / logical.width : 1
	return { physical, logical, scaleFactor: Number.isFinite(ratio) && ratio > 0 ? ratio : 1 }
}

function parsePixelDims(value: string | undefined): { width: number; height: number } | null {
	if (!value) return null
	// system_profiler emits e.g. "2560 x 1600" or "2560 x 1600 @ 60.00Hz"
	const match = value.match(/(\d+)\s*x\s*(\d+)/i)
	if (!match) return null
	const width = Number(match[1])
	const height = Number(match[2])
	if (!Number.isFinite(width) || !Number.isFinite(height)) return null
	return { width, height }
}

/**
 * Minimal PNG IHDR decode: bytes 16..23 hold width/height big-endian u32.
 * Avoids pulling in an image library for a simple dimensions read.
 */
function decodePngDims(buffer: Buffer): { width: number; height: number } {
	if (buffer.length < 24) {
		throw new Error('DarwinAdapter: screenshot buffer too small to contain PNG header')
	}
	const width = buffer.readUInt32BE(16)
	const height = buffer.readUInt32BE(20)
	return { width, height }
}

// Re-export for diagnostics / tests
export { runCommand as _runCommand }
