import { panelTools } from '@namzu/sdk'
import type { ControlMark } from './control-ink.js'
import { parseLiveMark } from './live-mark.js'
import type { DisplayPoint } from './live-screen-point.js'

/** A voice intent is data. The host decides what the current session permits. */
export type VoiceIntent =
	| { kind: 'reply'; text: string }
	| { kind: 'task'; task: string }
	| { kind: 'clarify'; question: string }

/** The live session can steer an existing run. Ordinary dictation cannot. */
export type LiveIntent =
	| Exclude<VoiceIntent, { kind: 'task' }>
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
	  }
	| { kind: 'stop' }
	| { kind: 'correct'; task: string }
	| { kind: 'point'; x: number; y: number }
	| { kind: 'mark'; mark: ControlMark | 'clear' }

/** The live peer already sees the screen. A description or a request for
 * better detail must never turn into a second, executable operator turn. */
function liveTask(text: unknown) {
	const intent = parseVoiceIntent(JSON.stringify({ kind: 'task', text }))
	if (intent?.kind !== 'task') return
	// English is the internal action format regardless of the spoken language.
	// "Use" alone can describe an observation. Require a separate action.
	const action = intent.task.replace(/\b(?:use|using)\b/giu, ' ')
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
		(message.kind === 'draft' || message.kind === 'prose')
	) {
		const { text, app, at } = message as Record<string, unknown>
		if (
			Object.keys(message).length !== 4 ||
			typeof app !== 'string' ||
			app.trim() !== app ||
			!/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app) ||
			typeof text !== 'string' ||
			text.length > 240 ||
			!text.trim() ||
			/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|[^\P{Zs} ]/u.test(text) ||
			(app.toLowerCase() === 'terminal' && /^[!\/#@?$>\x60-]/u.test(text.trimStart())) ||
			typeof at !== 'string' ||
			!/^\d{1,3},\d{1,3}$/u.test(at)
		)
			return
		const [x, y] = at.split(',').map(Number)
		return {
			kind: 'draft',
			app,
			text,
			at: { x, y },
			...(message.kind === 'prose' ? { prose: true as const } : {}),
		}
	}
	if (message && typeof message === 'object' && 'kind' in message && message.kind === 'sequence') {
		if (Object.keys(message).length !== 2 || !('steps' in message) || !Array.isArray(message.steps))
			return
		if (message.steps.length < 2 || message.steps.length > 6) return
		const labels = new Set<string>()
		const lines: string[] = []
		const points: DisplayPoint[] = []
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
			lines.push(next.task)
		}
		return { kind: 'task', task: lines.join('\n'), at: points[0], following: points.slice(1) }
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
	if (Object.keys(message).length !== 2 + Number(scoped) + Number(placed)) return
	const app = 'app' in message ? message.app : undefined
	if (
		scoped &&
		(typeof app !== 'string' ||
			app.trim() !== app ||
			!/^\p{L}[\p{L}\p{M}\p{N} ._+&-]{0,63}$/u.test(app))
	)
		return
	if (kind === 'stop') return text === '' ? { kind: 'stop' } : undefined
	if (kind === 'point') {
		if (typeof text !== 'string' || !/^\d{1,4},\d{1,4}$/u.test(text)) return
		const [x, y] = text.split(',').map(Number)
		if (x > 1000 || y > 1000) return
		return { kind, x, y }
	}
	if (kind === 'task') return liveTask(text)
	if (kind === 'correct') {
		const intent = liveTask(text)
		return intent?.kind === 'task' ? { kind: 'correct', task: intent.task } : undefined
	}
	if (kind !== 'select') return parseVoiceIntent(raw)
	// A list number is part of a visible label, never a key press or a row
	// index. Require a picture position before accepting a digit-led name.
	if (
		typeof text !== 'string' ||
		text.length > 96 ||
		text.trim() !== text ||
		!(
			/^\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]*$/u.test(text) ||
			(placed && /^\p{Nd}{1,4}(?:[.)]? \p{L}[\p{L}\p{M}\p{N} ,.&()_+’'\u002d…]*)?$/u.test(text))
		)
	)
		return
	const intent = parseVoiceIntent(
		JSON.stringify({
			kind: 'task',
			text: app ? `Click "${text}" in "${app}".` : `Click "${text}".`,
		}),
	)
	if (!placed) return intent
	if (
		intent?.kind !== 'task' ||
		!('at' in message) ||
		typeof message.at !== 'string' ||
		!/^\d{1,3},\d{1,3}$/u.test(message.at)
	)
		return
	const [x, y] = message.at.split(',').map(Number)
	return { ...intent, at: { x, y } }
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
