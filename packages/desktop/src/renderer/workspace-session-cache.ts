export interface WorkspaceSessionTicket {
	readonly sessionId: string
	readonly projectId: string
	readonly membership: number
	readonly connection: number
	readonly keys: number
}

/** Only fully admitted sessions in this pane may reuse their live renderer state. */
export class WorkspaceSessionCache<T> {
	private members = new Set<string>()
	private readonly memberships = new Map<string, number>()
	private readonly connections = new Map<string, number>()
	/** Saved keys change what every project answers, also one nothing has been admitted for. */
	private keys = 0
	private readonly admitted = new Map<string, { ticket: WorkspaceSessionTicket; value: T }>()
	private readonly mutations = new Map<
		string,
		{ count: number; settled: Promise<void>; resolve: () => void }
	>()

	synchronizeMembers(ids: readonly string[]): void {
		const next = new Set(ids)
		for (const id of this.members) if (!next.has(id)) this.forget(id)
		this.members = next
	}

	ticket(sessionId: string, projectId: string): WorkspaceSessionTicket {
		return {
			sessionId,
			projectId,
			membership: this.memberships.get(sessionId) ?? 0,
			connection: this.connections.get(projectId) ?? 0,
			keys: this.keys,
		}
	}

	/** Whether this pane still holds the conversation, as a tab or as one it has just made. */
	member(sessionId: string): boolean {
		return this.members.has(sessionId)
	}

	current(ticket: WorkspaceSessionTicket): boolean {
		return (
			this.members.has(ticket.sessionId) &&
			!this.mutations.has(ticket.sessionId) &&
			ticket.membership === (this.memberships.get(ticket.sessionId) ?? 0) &&
			ticket.connection === (this.connections.get(ticket.projectId) ?? 0) &&
			ticket.keys === this.keys
		)
	}

	remember(ticket: WorkspaceSessionTicket, value: T): boolean {
		if (!this.current(ticket)) return false
		this.admitted.set(ticket.sessionId, { ticket, value })
		return true
	}

	read(sessionId: string, projectId: string): T | undefined {
		const saved = this.admitted.get(sessionId)
		return saved?.ticket.projectId === projectId && this.current(saved.ticket)
			? saved.value
			: undefined
	}

	forget(sessionId: string): void {
		this.memberships.set(sessionId, (this.memberships.get(sessionId) ?? 0) + 1)
		this.admitted.delete(sessionId)
	}

	/** Choice changes retire old admission before and after their asynchronous ACK. */
	beginMutation(sessionId: string): () => void {
		this.forget(sessionId)
		let mutation = this.mutations.get(sessionId)
		if (!mutation) {
			let resolve!: () => void
			const settled = new Promise<void>((done) => {
				resolve = done
			})
			mutation = { count: 0, settled, resolve }
			this.mutations.set(sessionId, mutation)
		}
		mutation.count++
		const pending = mutation
		let finished = false
		return () => {
			if (finished) return
			finished = true
			this.forget(sessionId)
			if (--pending.count !== 0) return
			this.mutations.delete(sessionId)
			pending.resolve()
		}
	}

	mutating(sessionId: string): boolean {
		return this.mutations.has(sessionId)
	}

	async whenSettled(sessionId: string): Promise<void> {
		let mutation = this.mutations.get(sessionId)
		while (mutation) {
			await mutation.settled
			mutation = this.mutations.get(sessionId)
		}
	}

	invalidateAll(): void {
		this.keys++
		const projects = new Set([...this.admitted.values()].map((saved) => saved.ticket.projectId))
		for (const projectId of projects) this.invalidateProject(projectId)
	}

	invalidateProject(projectId: string): void {
		this.connections.set(projectId, (this.connections.get(projectId) ?? 0) + 1)
		for (const [id, saved] of this.admitted)
			if (saved.ticket.projectId === projectId) this.admitted.delete(id)
	}
}

/** How many times one opening reads before a change under it is reported instead of read again. */
export const OPENING_ATTEMPTS = 3

/** More events arrived while history was read than are kept, so this read cannot be completed. */
export class OpeningOverflowError extends Error {
	constructor() {
		super('This conversation changed while opening. Open it again for its latest history.')
	}
}

/**
 * Reads a conversation until one read is still current when it ends, and admits that one.
 *
 * What the pane was told during a read can make the read stale: the engine's first start says it
 * is ready before it answers, and a rename, a new key or a changed engine choice do the same. The
 * answers may be from before that, so none of them is kept and everything is asked for again. A
 * read that failed while it was stale is read again too; a failure of a current read is the
 * caller's. Nothing is returned, and nothing is said, when the conversation is no longer wanted.
 * A read starts over only after `drained` says the last one left nothing out.
 */
export async function admitOpening<T>(
	cache: WorkspaceSessionCache<T>,
	opening: {
		sessionId: string
		projectId: string
		wanted: () => boolean
		drained?: () => Promise<unknown>
	},
	read: (ticket: WorkspaceSessionTicket, attempt: number) => Promise<T | undefined>,
): Promise<T | undefined> {
	const { sessionId, projectId, wanted } = opening
	for (let attempt = 1; ; attempt++) {
		if (attempt > 1) await opening.drained?.()
		await cache.whenSettled(sessionId)
		if (!wanted() || (attempt > 1 && !cache.member(sessionId))) return undefined
		const ticket = cache.ticket(sessionId, projectId)
		const last = attempt === OPENING_ATTEMPTS
		let value: T | undefined
		try {
			value = await read(ticket, attempt)
		} catch (failure) {
			if (!wanted()) return undefined
			const overtaken = failure instanceof OpeningOverflowError || !cache.current(ticket)
			if (last || !overtaken) throw failure
			continue
		}
		if (value === undefined || !wanted()) return undefined
		if (cache.remember(ticket, value)) return value
		if (!cache.member(sessionId)) return undefined
		if (last) throw new Error('This conversation changed while it was opening. Try again.')
	}
}
