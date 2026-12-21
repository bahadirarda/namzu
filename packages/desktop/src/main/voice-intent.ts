import { panelTools } from '@namzu/sdk'
import type { ControlMark } from './control-ink.js'
import { parseLiveMark } from './live-mark.js'
import type { DisplayPoint } from './live-screen-point.js'
import { namedRoute } from './live-screen-session.js'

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

/** Pointer and keyboard actions the live session sends as their own commands, not inside a text command.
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
		value = JSON.parse(raw)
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

// The live peer may omit "app" or phrase a lookup as "Find the … in …".
// Canonicalize only a complete task, never a question or free-form answer.
// Keep the quoted query intact, including words that look like commands.
function liveLookup(text: unknown) {
	if (typeof text !== 'string' || text.length > 260) return
	const match =
		/^(?:Search for|Find(?: the)?|Look up) "([^"\p{C}\p{Zl}\p{Zp}]{1,160})" in (?:the )?([\p{L}\p{N}][\p{L}\p{M}\p{N} +&_-]{0,62}?)(?: app)?\.?$/iu.exec(
			text,
		)
	if (!match) return
	const [, query, app] = match
	if (!query || !app || query.trim() !== query || app.trim() !== app) return
	return `Search for "${query}" in the ${app} app.`
}

/** The live peer already sees the screen. A description or a request for
 * better detail must never turn into a second, executable operator turn. */
function liveTask(text: unknown) {
	const lookup = liveLookup(text)
	const intent = parseVoiceIntent(JSON.stringify({ kind: 'task', text: lookup ?? text }))
	if (intent?.kind !== 'task') return
	// English is the internal action format regardless of the spoken language.
	// "Use" alone can describe an observation. Require a separate action.
	const action = lookup ?? intent.task.replace(/\b(?:use|using)\b/giu, ' ')
	if (panelTools(action).includes('computer_task')) return intent
}

export function parseLiveIntent(raw: string): LiveIntent | undefined {
	if (typeof raw !== 'string' || raw.length > 4096) return
	let message: unknown
	try {
		message = JSON.parse(raw)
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
		return parseVoiceIntent(JSON.stringify({ kind, text: text.replace(/^ +| +$/gu, '') }))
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

// A quoted address being entered in a field is data. Keep the URL check for
// navigation, replies, links inside the quotes and all text outside the value.
function linkCheckText(kind: unknown, text: string): string {
	if (kind !== 'task' || !/^(?:type|enter|fill)\b/iu.test(text) || !/\bfields?\b/iu.test(text))
		return text
	return text.replace(
		/(?:^|\s)["“][a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9-]+\.)+[a-z]{2,}["”](?=\s|[.,;]|$)/giu,
		' ',
	)
}

/** Validate syntax and device scope before passing an intent to the host. */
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
		(kind !== 'task' && text.length >= 140) ||
		/[\p{Cc}\p{Cf}\p{Extended_Pictographic}]/u.test(text) ||
		/(?:https?:\/\/|www\.|\b[a-z][a-z0-9+.-]*:\/\/|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#]|\b)|\[[^\]]+\]\([^)]*\))/iu.test(
			linkCheckText(kind, text),
		)
	)
		return
	if (kind === 'reply') return { kind, text }
	if (kind === 'clarify') return { kind, question: text }
	return panelTools(text).includes('computer_use') ? { kind, task: text } : undefined
}
