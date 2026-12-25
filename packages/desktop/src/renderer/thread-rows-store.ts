import { useCallback, useMemo, useSyncExternalStore } from 'react'
import {
	type ThreadMarkChange,
	type ThreadMarks,
	type ThreadRow,
	threadRows,
} from '../shared/project-threads.js'
import type { DesktopApi, LiveAgentActivity } from '../shared/protocol.js'

/** How often the threads of a project chat that is on screen are read again. */
const READ_EVERY_MS = 2000

export interface ThreadRowsSnapshot {
	/** The live rows of the project chat; absent until the first answer. */
	live?: readonly LiveAgentActivity[]
	/** What the last read failed with, when it failed. */
	failure?: unknown
	/** The person's marks on the project's threads; absent where the application keeps none. */
	marks?: ThreadMarks
}

type ThreadsApi = Pick<DesktopApi, 'listAgents' | 'threadMarks' | 'markThread'>

interface Entry {
	snapshot: ThreadRowsSnapshot
	/** The held reading as text, so an unchanged answer redraws nothing. */
	held: string
	/** Who draws this reading, and how often each needs it. */
	listeners: Map<() => void, number>
	timer?: ReturnType<typeof setTimeout>
	/** Moves when reading stops, so a late answer is dropped. */
	generation: number
	/** The project this chat belongs to, under which its marks are kept. */
	projectId?: string
}

const NONE: ThreadRowsSnapshot = {}

/**
 * One reading of a project chat's threads for everything that draws them: the Threads tab, the cards
 * under a request and the pane beside the chat. It reads while something is drawn and not otherwise.
 */
export class ThreadRowsStore {
	private readonly entries = new Map<string, Entry>()

	constructor(private readonly api: ThreadsApi) {}

	snapshot(sessionId: string): ThreadRowsSnapshot {
		return this.entries.get(sessionId)?.snapshot ?? NONE
	}

	subscribe(
		sessionId: string,
		listener: () => void,
		projectId?: string,
		every = READ_EVERY_MS,
	): () => void {
		const entry = this.entry(sessionId)
		if (projectId) entry.projectId = projectId
		const quickest = Math.min(...entry.listeners.values())
		entry.listeners.set(listener, every)
		// The first reader starts the reading; a quicker one does not wait out a slower one's pause.
		if (every < quickest) {
			clearTimeout(entry.timer)
			void this.poll(sessionId, entry, ++entry.generation)
		}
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

	/** Writes a mark and shows it at once. */
	async mark(sessionId: string, name: string, change: ThreadMarkChange): Promise<void> {
		const entry = this.entry(sessionId)
		if (!entry.projectId) return
		const marks = await this.api.markThread?.(entry.projectId, name, change)
		if (marks) this.publish(entry, { ...entry.snapshot, marks })
	}

	private publish(entry: Entry, next: ThreadRowsSnapshot): void {
		const held = JSON.stringify([
			next.live,
			next.marks,
			next.failure === undefined ? null : String(next.failure),
		])
		if (held === entry.held) return
		entry.held = held
		entry.snapshot = next
		for (const listener of [...entry.listeners.keys()]) listener()
	}

	private entry(sessionId: string): Entry {
		let entry = this.entries.get(sessionId)
		if (!entry) {
			entry = { snapshot: NONE, held: '', listeners: new Map(), generation: 0 }
			this.entries.set(sessionId, entry)
		}
		return entry
	}

	private async poll(sessionId: string, entry: Entry, generation: number): Promise<void> {
		// Nothing of it is seen while the window is hidden.
		if (typeof document === 'undefined' || !document.hidden)
			await this.read(sessionId, entry, generation)
		if (entry.generation !== generation) return
		entry.timer = setTimeout(
			() => void this.poll(sessionId, entry, generation),
			Math.min(...entry.listeners.values()),
		)
	}

	private async read(sessionId: string, entry: Entry, generation: number): Promise<void> {
		let next: ThreadRowsSnapshot
		try {
			const result = await this.api.listAgents?.(sessionId)
			// A sleeping engine that was never read says nothing: what is known stays.
			const live = result?.asleep ? entry.snapshot.live : (result?.live ?? [])
			next = live ? { live } : {}
		} catch (failure) {
			// The rows already read stay: one failed read does not mean there are no threads.
			next = { live: entry.snapshot.live ?? [], failure }
		}
		// Marks are read with the rows, so a second window's mark shows here too.
		const marks = entry.projectId
			? await this.api.threadMarks?.(entry.projectId).catch(() => undefined)
			: undefined
		if (entry.generation !== generation) return
		const kept = marks ?? entry.snapshot.marks
		this.publish(entry, { ...next, ...(kept ? { marks: kept } : {}) })
	}
}

const stores = new WeakMap<object, ThreadRowsStore>()
export function threadRowsStore(api: ThreadsApi): ThreadRowsStore {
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
	marks?: ThreadMarks
	refresh: () => Promise<void>
	mark: (name: string, change: ThreadMarkChange) => Promise<void>
}

/** The threads of one project chat, kept current while the caller is on screen. */
export function useThreadRows(
	api: ThreadsApi,
	sessionId: string,
	projectId?: string,
): ThreadReading {
	const store = threadRowsStore(api)
	const subscribe = useCallback(
		(listener: () => void) => store.subscribe(sessionId, listener, projectId),
		[store, sessionId, projectId],
	)
	const snapshot = useSyncExternalStore(
		subscribe,
		() => store.snapshot(sessionId),
		() => NONE,
	)
	const rows = useMemo(() => threadRows(snapshot.live ?? []), [snapshot.live])
	const refresh = useCallback(() => store.refresh(sessionId), [store, sessionId])
	const mark = useCallback(
		(name: string, change: ThreadMarkChange) => store.mark(sessionId, name, change),
		[store, sessionId],
	)
	return {
		rows,
		known: snapshot.live !== undefined,
		...(snapshot.failure !== undefined ? { failure: snapshot.failure } : {}),
		...(snapshot.marks ? { marks: snapshot.marks } : {}),
		refresh,
		mark,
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
