import { panelTools } from '@namzu/sdk'

/** A voice intent is data. The host decides what the current session permits. */
export type VoiceIntent =
	| { kind: 'reply'; text: string }
	| { kind: 'task'; task: string }
	| { kind: 'clarify'; question: string }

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
