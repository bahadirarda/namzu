import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { type ThreadRow, threadRows } from '../shared/project-threads.js'
import type { DesktopApi, LiveAgentActivity } from '../shared/protocol.js'

/** How often the threads of a project chat that is on screen are read again. */
const READ_EVERY_MS = 2000

export interface ThreadRowsSnapshot {
	/** The live rows of the project chat; absent until the first answer. */
	live?: readonly LiveAgentActivity[]
	/** What the last read failed with, when it failed. */
	failure?: unknown
}

interface Entry {
	snapshot: ThreadRowsSnapshot
	/** The held reading as text, so an unchanged answer redraws nothing. */
	held: string
	listeners: Set<() => void>
	timer?: ReturnType<typeof setTimeout>
	/** Moves when reading stops, so a late answer is dropped. */
	generation: number
}

const NONE: ThreadRowsSnapshot = {}

/**
 * One reading of a project chat's threads for everything that draws them: the Threads tab, the cards
 * under a request and the pane beside the chat. It reads while something is drawn and not otherwise.
 */
export class ThreadRowsStore {
	private readonly entries = new Map<string, Entry>()

	constructor(private readonly api: Pick<DesktopApi, 'listAgents'>) {}

	snapshot(sessionId: string): ThreadRowsSnapshot {
		return this.entries.get(sessionId)?.snapshot ?? NONE
	}

	subscribe(sessionId: string, listener: () => void): () => void {
		const entry = this.entry(sessionId)
		const first = entry.listeners.size === 0
		entry.listeners.add(listener)
		if (first) void this.poll(sessionId, entry, ++entry.generation)
		return () => {
			entry.listeners.delete(listener)
			if (entry.listeners.size > 0) return
			entry.generation++
			clearTimeout(entry.timer)
		}
	}

	/** Reads once now: after a press that changes a thread. */
	async refresh(sessionId: string): Promise<void> {
		const entry = this.entry(sessionId)
		await this.read(sessionId, entry, entry.generation)
	}

	private entry(sessionId: string): Entry {
		let entry = this.entries.get(sessionId)
		if (!entry) {
			entry = { snapshot: NONE, held: '', listeners: new Set(), generation: 0 }
			this.entries.set(sessionId, entry)
		}
		return entry
	}

	private async poll(sessionId: string, entry: Entry, generation: number): Promise<void> {
		await this.read(sessionId, entry, generation)
		if (entry.generation !== generation) return
		entry.timer = setTimeout(() => void this.poll(sessionId, entry, generation), READ_EVERY_MS)
	}

	private async read(sessionId: string, entry: Entry, generation: number): Promise<void> {
		let next: ThreadRowsSnapshot
		try {
			const result = await this.api.listAgents?.(sessionId)
			next = { live: result?.live ?? [] }
		} catch (failure) {
			// The rows already read stay: one failed read does not mean there are no threads.
			next = { live: entry.snapshot.live ?? [], failure }
		}
		if (entry.generation !== generation) return
		const held = `${JSON.stringify(next.live)}|${next.failure === undefined ? '' : String(next.failure)}`
		if (held === entry.held) return
		entry.held = held
		entry.snapshot = next
		for (const listener of [...entry.listeners]) listener()
	}
}

const stores = new WeakMap<object, ThreadRowsStore>()
export function threadRowsStore(api: Pick<DesktopApi, 'listAgents'>): ThreadRowsStore {
	let store = stores.get(api)
	if (!store) {
		store = new ThreadRowsStore(api)
		stores.set(api, store)
	}
	return store
}

export interface ThreadReading {
	rows: readonly ThreadRow[]
	/** False until the engine has answered once. */
	known: boolean
	failure?: unknown
	refresh: () => Promise<void>
}

/** The threads of one project chat, kept current while the caller is on screen. */
export function useThreadRows(
	api: Pick<DesktopApi, 'listAgents'>,
	sessionId: string,
): ThreadReading {
	const store = threadRowsStore(api)
	const subscribe = useCallback(
		(listener: () => void) => store.subscribe(sessionId, listener),
		[store, sessionId],
	)
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store.snapshot(sessionId),
		() => NONE,
	)
	const rows = useMemo(() => threadRows(snapshot.live ?? []), [snapshot.live])
	const refresh = useCallback(() => store.refresh(sessionId), [store, sessionId])
	return {
		rows,
		known: snapshot.live !== undefined,
		...(snapshot.failure !== undefined ? { failure: snapshot.failure } : {}),
		refresh,
	}
}

/**
 * The row of a thread by the name the thread tools use. A thread resumed after a restart works in a
 * new conversation, so the newest row of that name is the thread.
 */
export function threadNamed(rows: readonly ThreadRow[], name: string): ThreadRow | undefined {
	let found: ThreadRow | undefined
	for (const row of rows)
		if (row.name === name && (!found || (row.startedAt ?? 0) >= (found.startedAt ?? 0))) found = row
	return found
}
