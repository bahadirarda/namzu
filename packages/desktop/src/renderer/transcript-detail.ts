import { useSyncExternalStore } from 'react'
import type { TranscriptDetail } from '../shared/settings-protocol.js'

/**
 * The chosen view level, one for the whole window: every transcript in it draws by the same choice,
 * and a change redraws the open ones at once.
 */
let current: TranscriptDetail = 'commands'
const listeners = new Set<() => void>()

export function setTranscriptDetail(next: TranscriptDetail): void {
	if (next === current) return
	current = next
	for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

const read = () => current

export function useTranscriptDetail(): TranscriptDetail {
	return useSyncExternalStore(subscribe, read, read)
}

const ORDER: readonly TranscriptDetail[] = ['answers', 'commands', 'everything']

/** The level the shortcut goes to from this one. */
export function nextTranscriptDetail(level: TranscriptDetail): TranscriptDetail {
	return ORDER[(ORDER.indexOf(level) + 1) % ORDER.length] ?? 'commands'
}
