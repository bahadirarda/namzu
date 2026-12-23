/** One line of a kept Computer Use session: what was asked, answered or done, in words only. */
export type VoiceHistoryKind =
	/** The person's words as they were written down from speech. */
	| 'said'
	| 'typed'
	/** A task in the live voice model's own wording, not a quote of the person. */
	| 'task'
	| 'answer'
	| 'done'
	/** Input that went to the computer and whose effect nothing checked. */
	| 'sent'
	/** Something that was under way and may or may not have happened. */
	| 'unsure'

export interface VoiceHistoryEntry {
	/** ms since the epoch. */
	at: number
	kind: VoiceHistoryKind
	text: string
	/** How often the same thing followed itself, above one. */
	times?: number
}

/** `shared` is live voice with the screen, whose spoken words are not written down anywhere. */
export type VoiceHistoryMode = 'shared' | 'plan' | 'local'

export interface VoiceHistorySession {
	id: string
	at: number
	/** Absent for a stretch of typed work without voice. */
	voice?: VoiceHistoryMode
	entries: VoiceHistoryEntry[]
}

export interface VoiceHistoryView {
	/** Newest first. */
	sessions: VoiceHistorySession[]
	/** Whether a summary of recent sessions goes to the voice service when voice starts. */
	recall: boolean
}

/** What the history window may ask of the app, and nothing else. */
export interface VoiceHistoryApi {
	read(): Promise<VoiceHistoryView>
	clear(): Promise<void>
	settings(): void
	onChanged(listener: () => void): () => void
}

declare global {
	interface Window {
		readonly voiceHistory?: VoiceHistoryApi
	}
}
