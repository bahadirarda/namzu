/**
 * The last messages of the conversation the person had in front, kept so the next start can show
 * them before the engine has answered. It is a picture, not a record: the engine's own history
 * replaces it as soon as it is read, and nothing that decides what a conversation holds may read it.
 */
export interface TranscriptSnapshot {
	v: 1
	sessionId: string
	projectId: string
	savedAt: number
	messages: { role: 'user' | 'assistant'; text: string }[]
}

export const TRANSCRIPT_SNAPSHOT_MESSAGES = 30
export const TRANSCRIPT_SNAPSHOT_MESSAGE_CHARS = 6_000

/** The snapshot a value holds, clamped; undefined when it is not one. */
export function readTranscriptSnapshot(value: unknown): TranscriptSnapshot | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const raw = value as Record<string, unknown>
	if (raw.v !== 1 || typeof raw.sessionId !== 'string' || typeof raw.projectId !== 'string')
		return undefined
	if (!raw.sessionId || raw.sessionId.length > 400 || raw.projectId.length > 400) return undefined
	if (
		typeof raw.savedAt !== 'number' ||
		!Number.isFinite(raw.savedAt) ||
		!Array.isArray(raw.messages)
	)
		return undefined
	const messages: TranscriptSnapshot['messages'] = []
	for (const item of raw.messages.slice(-TRANSCRIPT_SNAPSHOT_MESSAGES) as unknown[]) {
		if (!item || typeof item !== 'object') return undefined
		const { role, text } = item as Record<string, unknown>
		if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') return undefined
		messages.push({ role, text: text.slice(0, TRANSCRIPT_SNAPSHOT_MESSAGE_CHARS) })
	}
	return {
		v: 1,
		sessionId: raw.sessionId,
		projectId: raw.projectId,
		savedAt: raw.savedAt,
		messages,
	}
}
