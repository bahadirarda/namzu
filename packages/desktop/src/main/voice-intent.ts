import type { ControlMark } from './control-ink.js'
import { parseLiveMark } from './live-mark.js'
import type { DisplayPoint } from './live-screen-point.js'
import { namedRoute } from './live-screen-session.js'
import { repairJson, typedText } from './live-typing.js'
import { parseNativeCommand } from './screen-native-commands.js'

/** A voice intent is data. The host decides what the current session permits. */
export type VoiceIntent =
	| { kind: 'reply'; text: string }
	| { kind: 'task'; task: string }
	| { kind: 'clarify'; question: string }

/** The live session can steer an existing run. Ordinary dictation cannot. */
export type LiveIntent =
	| Exclude<VoiceIntent, { kind: 'task' }>
	| { kind: 'clearDraft'; app: string; at: DisplayPoint; capturedAt?: number }
	| {
			kind: 'draft'
			app: string
			text: string
			at: DisplayPoint
			capturedAt?: number
			prose?: true
	  }
	| {
			kind: 'task'
			task: string
			at?: DisplayPoint
			following?: readonly DisplayPoint[]
			capturedAt?: number
			/** The peer expects this request to have an effect that needs a person. */
			confirm?: true
	  }
	| { kind: 'stop' }
	/** Send the screen of this number large. It only looks: nothing on it is touched. */
	| { kind: 'screen'; number: number }
	| { kind: 'correct'; task: string; confirm?: true }
	| { kind: 'point'; x: number; y: number }
	| { kind: 'mark'; mark: ControlMark | 'clear' }

function appName(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.trim() === value &&
		/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(value)
	)
}

/** A position in the current picture. Only the separator permits ASCII spaces. */
function picturePoint(value: unknown): DisplayPoint | undefined {
	if (typeof value !== 'string') return
	const pair = /^(\d{1,3}) *, *(\d{1,3})$/u.exec(value)
	if (pair) return { x: Number(pair[1]), y: Number(pair[2]) }
}

/** Pointer and keyboard actions that come as their own commands, not inside a text command.
 * Only membership is recorded, never the value. */
const NATIVE_ACTION_KINDS = new Set([
	'click',
	'double_click',
	'drag',
	'hotkey',
	'key',
	'keypress',
	'move',
	'press',
	'right_click',
	'scroll',
	'type',
	'wait',
])

export type RejectedLiveIntent =
	| 'voiceIntentJson'
	| 'voiceIntentShape'
	| 'voiceIntentNative'
	| 'voiceIntentTask'
	| 'voiceIntentTarget'
	| 'voiceIntentDraft'
	| 'voiceIntentCoordinates'
	| 'voiceIntentAnswer'
	| 'voiceIntentSelection'
	| 'voiceIntentDrawing'

/** Only called after rejection. Never include peer-supplied keys, values or parse errors. */
export function rejectedLiveIntent(raw: string): RejectedLiveIntent {
	if (typeof raw !== 'string' || raw.length > 4096) return 'voiceIntentShape'
	let value: unknown
	try {
		value = JSON.parse(repairJson(raw))
	} catch {
		return 'voiceIntentJson'
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return 'voiceIntentShape'
	if (!('kind' in value))
		return 'type' in value && typeof value.type === 'string' && value.type.startsWith('computer.')
			? 'voiceIntentNative'
			: 'voiceIntentShape'
	switch (value.kind) {
		case 'task':
		case 'correct':
		case 'stop':
			return 'voiceIntentTask'
		case 'target':
			return 'voiceIntentTarget'
		case 'prose':
		case 'draft':
		case 'clearDraft':
			return 'at' in value && !picturePoint(value.at)
				? 'voiceIntentCoordinates'
				: 'voiceIntentDraft'
		case 'point':
			return 'voiceIntentCoordinates'
		case 'reply':
		case 'clarify':
			return 'voiceIntentAnswer'
		case 'select':
			return 'at' in value && !picturePoint(value.at)
				? 'voiceIntentCoordinates'
				: 'voiceIntentSelection'
		case 'sequence':
		case 'navigate':
			return 'voiceIntentSelection'
		case 'mark':
			return 'voiceIntentDrawing'
		default:
			return typeof value.kind === 'string' && NATIVE_ACTION_KINDS.has(value.kind.toLowerCase())
				? 'voiceIntentNative'
				: 'voiceIntentShape'
	}
}

/** The live peer decides what is a task. No verb or language is looked up
 * here, and its words are passed on as they are: a list of words refuses every request it does not
 * know, such as "Turn on Wi-Fi." */
function liveTask(text: unknown) {
	return parseVoiceIntent(JSON.stringify({ kind: 'task', text }))
}

/** One native command that the peer put into a text command, as the object it is. Named by `kind`, as the
 * intents are, it counts only when it is complete and correct as that native command. The host decides
 * whether it runs. */
export function nativeInText(
	raw: string,
): (Record<string, unknown> & { type: string }) | undefined {
	// Words to type may be longer than any other command; the event reader bounds them by their bytes.
	if (raw.length > 4096 && typedText(raw) === undefined) return
	let value: unknown
	try {
		value = JSON.parse(repairJson(raw))
	} catch {
		return
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	const { kind, ...rest } = value as Record<string, unknown>
	if (kind === undefined)
		return typeof rest.type === 'string' && rest.type.startsWith('computer.')
			? { ...rest, type: rest.type }
			: undefined
	if (typeof kind !== 'string' || 'type' in rest) return
	const command = { ...rest, type: `computer.${kind}` }
	const parsed = parseNativeCommand(command)
	return parsed && !('invalid' in parsed) ? command : undefined
}

export function parseLiveIntent(raw: string): LiveIntent | undefined {
	if (typeof raw !== 'string' || raw.length > 4096) return
	let message: unknown
	try {
		message = JSON.parse(repairJson(raw))
	} catch {
		return
	}
	if (message && typeof message === 'object' && 'kind' in message && message.kind === 'mark') {
		const mark = parseLiveMark(message)
		return mark ? { kind: 'mark', mark } : undefined
	}
	// Dictation is literal data. Never turn it into a prompt or a key sequence.
	if (
		message &&
		typeof message === 'object' &&
		'kind' in message &&
		(message.kind === 'draft' || message.kind === 'prose' || message.kind === 'clearDraft')
	) {
		const { text, app } = message as Record<string, unknown>
		const at = 'at' in message && picturePoint(message.at)
		if (!at || !appName(app)) return
		if (message.kind === 'clearDraft') {
			// An app label alone cannot prove this is an ordinary field. The host
			// must also verify the focused surface before offering a clear.
			if (
				Object.keys(message).length !== 3 ||
				/^(?:(?:com\.apple\.|Apple |Windows )?Terminal|iTerm2?|Ghostty|Warp|Alacritty|kitty|WezTerm)(?:\.app)?$/iu.test(
					app,
				)
			)
				return
			return { kind: 'clearDraft', app, at }
		}
		if (
			Object.keys(message).length !== 4 ||
			typeof text !== 'string' ||
			text.length > 240 ||
			!text.trim() ||
			/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|[^\P{Zs} ]/u.test(text) ||
			(app.toLowerCase() === 'terminal' && /^[!\/#@?$>\x60-]/u.test(text.trimStart()))
		)
			return
		return {
			kind: 'draft',
			app,
			text,
			at,
			...(message.kind === 'prose' ? { prose: true as const } : {}),
		}
	}
	if (message && typeof message === 'object' && 'kind' in message && message.kind === 'navigate') {
		const flag = 'confirm' in message ? message.confirm : false
		if (
			Object.keys(message).length !== 4 + Number('confirm' in message) ||
			typeof flag !== 'boolean' ||
			!('app' in message) ||
			!('start' in message) ||
			!('steps' in message)
		)
			return
		const task = namedRoute(message.start, message.app, message.steps)
		const route = task && parseVoiceIntent(JSON.stringify({ kind: 'task', text: task }))
		if (!route || route.kind !== 'task') return
		return { ...route, ...(flag ? { confirm: true as const } : {}) }
	}
	if (message && typeof message === 'object' && 'kind' in message && message.kind === 'sequence') {
		const flag = 'confirm' in message ? message.confirm : false
		if (
			Object.keys(message).length !== 2 + Number('confirm' in message) ||
			typeof flag !== 'boolean' ||
			!('steps' in message) ||
			!Array.isArray(message.steps)
		)
			return
		if (message.steps.length < 2 || message.steps.length > 6) return
		const labels = new Set<string>()
		const lines: string[] = []
		const points: DisplayPoint[] = []
		let confirm = flag
		for (const step of message.steps) {
			if (!step || typeof step !== 'object' || Array.isArray(step) || 'kind' in step) return
			const next = parseLiveIntent(JSON.stringify({ ...step, kind: 'select' }))
			if (next?.kind !== 'task' || !next.at) return
			if (typeof step.text !== 'string') return
			const label = step.text
				.normalize('NFC')
				.toLowerCase()
				.replace(/\u0307/gu, '')
			if (labels.has(label)) return
			labels.add(label)
			const { x, y } = next.at
			if (points.some((p) => p.x === x && p.y === y)) return
			points.push(next.at)
			confirm ||= next.confirm === true
			lines.push(next.task)
		}
		return {
			kind: 'task',
			task: lines.join('\n'),
			at: points[0],
			following: points.slice(1),
			...(confirm ? { confirm } : {}),
		}
	}
	if (
		!message ||
		typeof message !== 'object' ||
		Array.isArray(message) ||
		!('kind' in message) ||
		!('text' in message)
	)
		return
	const { kind, text } = message
	const scoped = kind === 'select' && 'app' in message
	const placed = kind === 'select' && 'at' in message
	const judged =
		(kind === 'select' || kind === 'task' || kind === 'correct') && 'confirm' in message
	if (Object.keys(message).length !== 2 + Number(scoped) + Number(placed) + Number(judged)) return
	const flag = 'confirm' in message ? message.confirm : undefined
	if (judged && typeof flag !== 'boolean') return
	const confirm = flag === true ? { confirm: true as const } : {}
	const app = 'app' in message ? message.app : undefined
	if (scoped && !appName(app)) return
	if (kind === 'stop') return text === '' ? { kind: 'stop' } : undefined
	if (kind === 'screen')
		return typeof text === 'string' && /^[1-9]$/u.test(text)
			? { kind, number: Number(text) }
			: undefined
	if (kind === 'point') {
		if (typeof text !== 'string' || !/^\d{1,4},\d{1,4}$/u.test(text)) return
		const [x, y] = text.split(',').map(Number)
		if (x > 1000 || y > 1000) return
		return { kind, x, y }
	}
	if (kind === 'task' || kind === 'correct') {
		const intent = liveTask(text)
		return intent?.kind === 'task' ? { kind, task: intent.task, ...confirm } : undefined
	}
	if (kind === 'reply' || kind === 'clarify') {
		if (typeof text !== 'string') return
		const words = text.replace(/^ +| +$/gu, '')
		// A link past the cut is refused all the same.
		if (ANSWER_LIMITS.test(words)) return
		return parseVoiceIntent(JSON.stringify({ kind, text: clipped(words) }))
	}
	if (kind !== 'select') return
	// A list number is part of a visible label, never a key press or a row
	// index. Require a picture position before accepting a digit-led name.
	// With a position the label only describes the spot, so any punctuation
	// that cannot leave the quotes is data: "Report.pdf", "Ada, Grace", "@team".
	if (
		typeof text !== 'string' ||
		text.length > 96 ||
		text.trim() !== text ||
		!(
			/^\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]*$/u.test(text) ||
			(placed &&
				(/^\p{Nd}{1,4}(?:[.)]? \p{L}[\p{L}\p{M}\p{N} ,.&()_+’'\u002d…]*)?$/u.test(text) ||
					/^(?!\p{N})(?=.*\p{L})[^"“”\p{C}\p{Zl}\p{Zp}]+$/u.test(text)))
		)
	)
		return
	const task = app ? `Click "${text}" in "${app}".` : `Click "${text}".`
	if (!placed) return { kind: 'task', task, ...confirm }
	const at = 'at' in message && picturePoint(message.at)
	if (!at) return
	return { kind: 'task', task, at, ...confirm }
}

/** What a reply or a question shown to the person never holds: a pictograph, or something written as a
 * link, with a scheme, `www.` or Markdown. A name with a dot in it, as of a file, is only a name. */
const ANSWER_LIMITS =
	/\p{Extended_Pictographic}|www\.|\b[a-z][a-z0-9+.-]*:\/\/|\[[^\]]+\]\([^)]*\)/iu

/** The most characters of a shown reply. */
const ANSWER_LENGTH = 139

/** A longer reply of a live session is shown cut off, not refused. */
function clipped(text: string): string {
	if (text.length <= ANSWER_LENGTH) return text
	let kept = ''
	for (const char of text) {
		if (kept.length + char.length >= ANSWER_LENGTH) break
		kept += char
	}
	return `${kept.trimEnd()}…`
}

/** Validate the syntax of an intent. A task can name a website or hold text to type in any language,
 * so only characters that nobody can see are refused in it. Two joiners that some scripts and emoji
 * need are not. The host decides what a task may do. */
export function parseVoiceIntent(raw: string): VoiceIntent | undefined {
	if (typeof raw !== 'string' || raw.length > 4096) return
	let value: unknown
	try {
		value = JSON.parse(raw)
	} catch {
		return
	}
	if (!value || typeof value !== 'object' || Array.isArray(value)) return
	const record = value as Record<string, unknown>
	if (
		Object.keys(record).length !== 2 ||
		!Object.hasOwn(record, 'kind') ||
		!Object.hasOwn(record, 'text')
	)
		return
	const { kind, text } = record
	if (typeof text !== 'string') return
	if (kind !== 'reply' && kind !== 'task' && kind !== 'clarify') return
	if (
		!text ||
		text !== text.trim() ||
		/[\p{Cc}\p{Cf}]/u.test(kind === 'task' ? text.replace(/[\u200c\u200d]/gu, '') : text) ||
		(kind !== 'task' && (text.length > ANSWER_LENGTH || ANSWER_LIMITS.test(text)))
	)
		return
	if (kind === 'reply') return { kind, text }
	if (kind === 'clarify') return { kind, question: text }
	return { kind, task: text }
}
