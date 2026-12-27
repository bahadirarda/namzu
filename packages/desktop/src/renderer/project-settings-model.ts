import type { SavedMemory } from '../shared/memory-protocol.js'

/** A paste over the limit keeps its first part; the counter shows the limit was reached. */
export function cutToLimit(text: string, limit: number): string {
	return text.length <= limit ? text : text.slice(0, limit)
}

/**
 * Why a text too long to save is not saved; nothing while it fits. An editor of a file the person
 * may have written elsewhere keeps all of it and says this, rather than cutting it.
 */
export function tooLongText(length: number, limit: number): string | undefined {
	if (length <= limit) return undefined
	return `Too long to save here. Shorten it by ${(length - limit).toLocaleString('en-US')} characters, or edit the file by hand.`
}

/** "4 / 8,000". */
export function counterText(length: number, limit: number): string {
	return `${length.toLocaleString('en-US')} / ${limit.toLocaleString('en-US')}`
}

/** A project's model is saved as `provider/model`; a model id may hold slashes, a provider id does not. */
export function formatProjectModel(provider: string, model: string): string {
	return `${provider}/${model}`
}
export function parseProjectModel(
	value: string | undefined,
): { provider: string; model: string } | undefined {
	if (!value) return undefined
	const cut = value.indexOf('/')
	if (cut <= 0 || cut === value.length - 1) return undefined
	return { provider: value.slice(0, cut), model: value.slice(cut + 1) }
}

/** "Updated just now", "Updated 5 minutes ago", "Updated 3 days ago". */
export function updatedText(at: number, now: number): string {
	if (!at) return ''
	const seconds = Math.max(0, Math.round((now - at) / 1000))
	if (seconds < 60) return 'Updated just now'
	const minutes = Math.round(seconds / 60)
	if (minutes < 60) return `Updated ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
	const hours = Math.round(minutes / 60)
	if (hours < 24) return `Updated ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
	const days = Math.round(hours / 24)
	return `Updated ${days} ${days === 1 ? 'day' : 'days'} ago`
}

export interface ProjectMemoryRows {
	/** What every conversation reads: the index of the active memories. */
	index: { count: number; updatedAt: number }
	/** The memory files, newest first (the retired ones are not listed). */
	files: SavedMemory[]
}

export function projectMemoryRows(memories: readonly SavedMemory[]): ProjectMemoryRows {
	const files = memories
		.filter((item) => item.state !== 'retired')
		.sort((a, b) => b.updatedAt - a.updatedAt)
	const active = files.filter((item) => item.state === 'active')
	return {
		index: { count: active.length, updatedAt: active[0]?.updatedAt ?? 0 },
		files,
	}
}

/**
 * A save that is asked for again, with the same value, while it is under way is that one save:
 * leaving a field after Enter in it must not write twice.
 */
export function createSaveOnce() {
	let pending: { value: string; done: Promise<boolean> } | undefined
	return (value: string, save: () => Promise<boolean>): Promise<boolean> => {
		if (pending?.value === value) return pending.done
		const done = save().finally(() => {
			if (pending?.done === done) pending = undefined
		})
		pending = { value, done }
		return done
	}
}

/** Whether the "Tell Namzu what to change" box may send, and why it may not. */
export function memoryAssistState(input: {
	text: string
	paused: boolean
	archived: boolean
	busy: boolean
}): { canSend: boolean; reason?: string } {
	if (input.archived) return { canSend: false, reason: 'This project is archived.' }
	if (input.paused) return { canSend: false, reason: 'This project is paused.' }
	if (input.busy || input.text.trim().length === 0) return { canSend: false }
	return { canSend: true }
}
