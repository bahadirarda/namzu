/**
 * What the Namzu host says about its `computer_use` tool, read before anything trusts it. The desktop
 * half of `packages/cli/src/commands/desktop-computer-feed.ts`: the notification is
 * `namzu/session/computer-frame`, one per call that returned a screenshot to the model.
 *
 * The picture is small already (the host fits it); this side still bounds it, because the host can be
 * another version, and keeps only the newest few per conversation.
 */
export const COMPUTER_FRAME_NOTIFICATION = 'namzu/session/computer-frame'

/** The request lives in the editable draft, including when queued or restored after a failed send. */
export const COMPUTER_USE_REQUEST = 'Use my computer for this task.\n'

/** Pictures kept per conversation; the oldest are let go first. */
export const MAX_COMPUTER_FRAMES = 8
/** The most base64 characters of one picture taken at face value (about 600 KB of PNG). */
export const MAX_COMPUTER_FRAME_CHARS = 800_000
const MAX_ID = 200
const MAX_TEXT = 300
const MAX_EDGE = 4096

/** What a person is shown of one call: the picture the model received, and where a click landed. */
export interface ComputerFrameView {
	sessionId: string
	/** The call row this belongs to. */
	toolCallId?: string
	frameId: string
	/** What the model did, in the words of the call row. */
	action: string
	/** The application the call worked on, when the host could tell. */
	app?: string
	mimeType: 'image/png' | 'image/jpeg'
	/** The picture, base64. */
	data: string
	width: number
	height: number
	/** Where a click landed, as fractions of the picture. */
	point?: { x: number; y: number }
}

/** The applications a conversation has allowed and the ones it has used. */
export interface ComputerAppsView {
	/** Allowed for this conversation; the person can take each back. */
	granted: string[]
	/** Used in this conversation, allowed or not (Full access lists them without a card). */
	used: string[]
	/** Those of `granted` allowed in every conversation: taking one back does so everywhere. */
	always?: string[]
}

/** What "Always allow" gives, said beside it on every card that offers it: it reaches further than
 * the card's own yes. */
export function alwaysAllowNote(apps: readonly string[], browser = false): string {
	const them = apps.join(' and ')
	const gives = browser ? `see, click and type in every ${them} window` : `see and use ${them}`
	return `Always allow lets Namzu ${gives} in every conversation, until you remove it in Settings, Computer use.`
}

/** An application the person chose "Always allow" for, and what that lets happen in it. */
export interface ComputerAllowedApp {
	name: string
	/** Clicking and typing in it as a browser. */
	browser?: true
	/** Looking at its window as well as using it. */
	look?: true
}

/** Browsers whose process name is not how a person says it: the name they know, by lower case process name. */
const BROWSER_NAMES: Record<string, string> = {
	'brave-browser': 'Brave',
	'brave browser': 'Brave',
	brave: 'Brave',
	'google-chrome': 'Chrome',
	'google chrome': 'Chrome',
	chrome: 'Chrome',
	msedge: 'Microsoft Edge',
	'microsoft-edge': 'Microsoft Edge',
	'microsoft edge': 'Microsoft Edge',
	firefox: 'Firefox',
}

/** The name an application is compared by: no case, no `.exe`, and one name for a browser. */
export function appKey(name: string): string {
	const bare = name
		.trim()
		.replace(/\.exe$/i, '')
		.toLowerCase()
	// A browser is one application whatever the host calls it: the process, or the name a person knows.
	const known = BROWSER_NAMES[bare]
	return known ? known.toLowerCase() : bare
}

/** An application as a person reads it: no `.exe`, a browser by its own name, and a lowercase process name starts with a capital. */
export function appLabel(name: string): string {
	if (name === WHOLE_SCREEN) return name
	const bare = name.trim().replace(/\.exe$/i, '')
	const known = BROWSER_NAMES[bare.toLowerCase()]
	if (known) return known
	return bare && bare === bare.toLowerCase()
		? `${bare.charAt(0).toUpperCase()}${bare.slice(1)}`
		: bare
}

/** What the grants and pictures stand for when the host cannot name an application (a bare screen). */
export const WHOLE_SCREEN = 'the screen'

/** Said on every card whose yes lets the screen be looked at. */
export const SCREEN_GOES_TO_PROVIDER =
	'Pictures and text of what it sees are sent to your model provider.'
/** Said on an ordinary card whose yes is also the conversation's yes to seeing the screen. */
export const SCREEN_CONSENT_NOTE = `Allowing this also lets Namzu look at your screen and list your windows for the rest of this conversation without asking again. ${SCREEN_GOES_TO_PROVIDER}`

function plain(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined
	const text = value
		// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
	return text && text.length <= max ? text : undefined
}

const edge = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_EDGE
		? value
		: undefined

const fraction = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : undefined

/** The picture a host announced, or `undefined` when it does not read or is too big. */
export function readComputerFrame(value: unknown): ComputerFrameView | undefined {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	const sessionId = plain(raw.sessionId, MAX_ID)
	const frameId = plain(raw.frameId, MAX_ID)
	const action = plain(raw.action, MAX_TEXT)
	const width = edge(raw.width)
	const height = edge(raw.height)
	if (!sessionId || !frameId || !action || !width || !height) return undefined
	if (raw.mimeType !== 'image/png' && raw.mimeType !== 'image/jpeg') return undefined
	if (
		typeof raw.data !== 'string' ||
		raw.data.length === 0 ||
		raw.data.length > MAX_COMPUTER_FRAME_CHARS ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(raw.data)
	)
		return undefined
	const toolCallId = plain(raw.toolUseId, MAX_ID)
	const app = plain(raw.app, 120)
	const point =
		typeof raw.point === 'object' && raw.point !== null
			? (() => {
					const p = raw.point as Record<string, unknown>
					const x = fraction(p.x)
					const y = fraction(p.y)
					return x !== undefined && y !== undefined ? { x, y } : undefined
				})()
			: undefined
	return {
		sessionId,
		...(toolCallId ? { toolCallId } : {}),
		frameId,
		action,
		...(app ? { app } : {}),
		mimeType: raw.mimeType,
		data: raw.data,
		width,
		height,
		...(point ? { point } : {}),
	}
}

/** The pictures after one more, the oldest dropped once there are more than {@link MAX_COMPUTER_FRAMES}. */
export function keepFrames(
	frames: readonly ComputerFrameView[],
	next: ComputerFrameView,
): ComputerFrameView[] {
	const kept = [
		...frames.filter((frame) => frame.toolCallId !== next.toolCallId || !next.toolCallId),
		next,
	]
	return kept.slice(-MAX_COMPUTER_FRAMES)
}

export const COMPUTER_BACKEND_NOTIFICATION = 'namzu/session/computer-backend'
export const COMPUTER_STEP_NOTIFICATION = 'namzu/session/computer-step'

/** A virtual move previews a target. A click or control reports delivery in global desktop points. */
export const COMPUTER_POINTER_NOTIFICATION = 'namzu/session/computer-pointer'
export const COMPUTER_ICON_PREVIEW = 'namzu/session/preview-app-icon'
const POINTER_KINDS = ['move', 'click', 'drag', 'scroll', 'control'] as const
export interface ComputerPointer {
	kind: (typeof POINTER_KINDS)[number]
	x: number
	y: number
}

export function readComputerPointer(value: unknown) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	const raw = value as Record<string, unknown>
	const sessionId = plain(raw.sessionId, MAX_ID)
	const kind = POINTER_KINDS.find((key) => key === raw.kind)
	const { x, y } = raw
	if (!sessionId || !kind || typeof x !== 'number' || typeof y !== 'number') return
	if (!Number.isFinite(x) || !Number.isFinite(y)) return
	return { sessionId, point: { kind, x, y } }
}

/** Steps kept per conversation for the "What I did" list; the oldest are let go first. */
export const MAX_COMPUTER_STEPS = 200

const STEP_VERDICTS = ['confirmed', 'sent', 'not_sent', 'failed', 'looked'] as const

/** One thing the agent did on the screen, in words. Typed text and field values never reach it. */
export interface ComputerStepView {
	sessionId: string
	/** ISO 8601. */
	at: string
	action: string
	verdict: (typeof STEP_VERDICTS)[number]
	app?: string
	window?: string
	control?: string
	role?: string
	note?: string
}

/** The step a host announced, or `undefined` when it does not read. */
export function readComputerStep(value: unknown): ComputerStepView | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	const sessionId = plain(raw.sessionId, MAX_ID)
	const at = plain(raw.at, 40)
	const action = plain(raw.action, MAX_TEXT)
	const verdict = STEP_VERDICTS.find((item) => item === raw.verdict)
	if (!sessionId || !at || !action || !verdict) return undefined
	const app = plain(raw.app, 120)
	const window = plain(raw.window, MAX_TEXT)
	const control = plain(raw.control, MAX_TEXT)
	const role = plain(raw.role, 60)
	const note = plain(raw.note, MAX_TEXT)
	return {
		sessionId,
		at,
		action,
		verdict,
		...(app ? { app } : {}),
		...(window ? { window } : {}),
		...(control ? { control } : {}),
		...(role ? { role } : {}),
		...(note ? { note } : {}),
	}
}

/** The steps after one more, the oldest dropped past {@link MAX_COMPUTER_STEPS}. */
export function keepSteps(
	steps: readonly ComputerStepView[],
	next: ComputerStepView,
): ComputerStepView[] {
	return [...steps, next].slice(-MAX_COMPUTER_STEPS)
}

/** The words of a verdict for the list. */
export function stepVerdictWords(verdict: ComputerStepView['verdict']): string {
	switch (verdict) {
		case 'confirmed':
			return 'done, checked'
		case 'sent':
			return 'sent'
		case 'not_sent':
			return 'not sent'
		case 'failed':
			return 'failed'
		case 'looked':
			return 'looked'
	}
}
export const ACTIVITY_NOTIFICATION = 'namzu/session/activity'

export interface ComputerBackendView {
	sessionId: string
	backend: string
	version?: string
	fallbackReason?: string
	capabilities: { windowInput: boolean; uiTree: boolean; regionCapture: boolean }
}

export function readComputerBackend(value: unknown): ComputerBackendView | undefined {
	if (!value || typeof value !== 'object') return undefined
	const raw = value as Record<string, unknown>
	const sessionId = plain(raw.sessionId, MAX_ID)
	const backend = plain(raw.backend, MAX_TEXT)
	const version = plain(raw.version, MAX_TEXT)
	const fallbackReason =
		typeof raw.fallbackReason === 'string'
			? plain(raw.fallbackReason.slice(0, 1000), 1000)
			: undefined
	if (!sessionId || !backend || !raw.capabilities || typeof raw.capabilities !== 'object')
		return undefined
	const { windowInput, uiTree, regionCapture } = raw.capabilities as Record<string, unknown>
	if (
		typeof windowInput !== 'boolean' ||
		typeof uiTree !== 'boolean' ||
		typeof regionCapture !== 'boolean'
	)
		return undefined
	return {
		sessionId,
		backend,
		...(version ? { version } : {}),
		...(fallbackReason ? { fallbackReason } : {}),
		capabilities: { windowInput, uiTree, regionCapture },
	}
}
