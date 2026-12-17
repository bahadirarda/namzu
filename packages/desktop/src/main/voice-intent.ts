import { panelTools } from '@namzu/sdk'
import type { DisplayPoint } from './live-screen-point.js'

/** A voice intent is data. The host decides what the current session permits. */
export type VoiceIntent =
	| { kind: 'reply'; text: string }
	| { kind: 'task'; task: string }
	| { kind: 'clarify'; question: string }

/** The live session can steer an existing run. Ordinary dictation cannot. */
export type LiveIntent =
	| Exclude<VoiceIntent, { kind: 'task' }>
	| { kind: 'task'; task: string; at?: DisplayPoint; capturedAt?: number }
	| { kind: 'stop' }
	| { kind: 'correct'; task: string }
	| { kind: 'point'; x: number; y: number }

export function parseLiveIntent(raw: string): LiveIntent | undefined {
	if (typeof raw !== 'string' || raw.length > 4096) return
	let message: unknown
	try {
		message = JSON.parse(raw)
	} catch {
		return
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
	if (kind === 'correct') {
		const intent = parseVoiceIntent(JSON.stringify({ kind: 'task', text }))
		return intent?.kind === 'task' ? { kind: 'correct', task: intent.task } : undefined
	}
	if (kind !== 'select') return parseVoiceIntent(raw)
	// A label is data, never a free-form instruction. Only the kernel may invoke it.
	if (
		typeof text !== 'string' ||
		text.length > 96 ||
		text.trim() !== text ||
		!/^\p{L}[\p{L}\p{M}\p{N} .&()_+’'\u002d…]*$/u.test(text)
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
			text,
		)
	)
		return
	if (kind === 'reply') return { kind, text }
	if (kind === 'clarify') return { kind, question: text }
	return panelTools(text).includes('computer_use') ? { kind, task: text } : undefined
}
