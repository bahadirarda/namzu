import { randomUUID } from 'node:crypto'

/**
 * The live service keeps a memory of the work in its own tasks and history, and manages its own
 * context window. It restores from what this computer keeps of that memory: it is offered with every
 * session, the service sends the changes, and each is committed and acknowledged. Kept in memory
 * only, until the app quits, the voice history is cleared or the sign-in changes. Records are kept as
 * they came; only their ids and a task's state are read.
 */

/** How many days of history the service is told it may keep. */
const RETENTION_DAYS = 30
const SNAPSHOT_VERSION = 1
/** The most UTF-8 bytes of the snapshot that is offered. It travels in one engine request. */
const MAX_SNAPSHOT_BYTES = 1024 * 1024
/** The most of tasks and files that is kept, the service's own limit for them. */
const MAX_STATE_BYTES = 7 * 1024 * 1024
/** Older items go first: only the newest are ever offered back. */
const MAX_ITEM_BYTES = 2 * 1024 * 1024
/** One update, put together from its chunks. */
const MAX_UPDATE_BYTES = 8 * 1024 * 1024
const MAX_CHUNKS = 255
const MAX_CHUNK_BYTES = 32 * 1024
/** Updates whose answer is kept, so that a repeated one is answered the same way. */
const MAX_ANSWERS = 256

type Record_ = Readonly<Record<string, unknown>>

export interface MemoryOffer {
	readonly history: {
		readonly id: string
		readonly number: number
		readonly resume: boolean
		readonly retention_days: number
		readonly remaining_items: number
		readonly last_item_sequence?: number
	}
	readonly state_snapshot: {
		readonly version: number
		readonly revision: number
		readonly next_task_id: number
		readonly last_update_id?: string
		readonly tasks: readonly Record_[]
		readonly files: readonly Record_[]
		readonly items: readonly Record_[]
		readonly deferred_tasks: readonly never[]
		readonly deferred_files: readonly never[]
	}
}

export interface MemoryAnswer {
	readonly type: 'memory.updated'
	readonly event_id: string
	readonly update_id: string
	readonly outcome: 'committed' | 'rejected'
	readonly revision: number
	readonly reason?: 'revision_conflict' | 'storage_failure'
}

export interface MemoryReceived {
	/** What the service is to be told of this update; nothing while its chunks still come. */
	readonly answer?: MemoryAnswer
	/** A committed history item is of a later window of the service than any before it. */
	readonly window?: number
	/** What was committed now changed tasks. */
	readonly tasks?: true
	/** A task changed its state, or an active one is gone. */
	readonly moved?: true
}

interface Verdict {
	readonly outcome: MemoryAnswer['outcome']
	readonly reason?: MemoryAnswer['reason']
	readonly revision: number
}

interface Assembly {
	readonly updateId: string
	readonly count: number
	readonly parts: Buffer[]
	bytes: number
}

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

function taskId(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function name(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= 512
}

/** A list of the update, or nothing where one of its entries is not what the list holds. */
function list<T>(value: unknown, holds: (entry: unknown) => entry is T): T[] | undefined {
	if (value === undefined || value === null) return []
	return Array.isArray(value) && value.every(holds) ? value : undefined
}

const taskRecord = (value: unknown): value is Record<string, unknown> & { id: number } =>
	record(value) && taskId(value.id)
const namedRecord = (value: unknown): value is Record<string, unknown> & { id: string } =>
	record(value) && name(value.id)

/** A task the service has not marked done. */
function underWay(task: Record_): boolean {
	return task.state === 'active' || task.state === 'queued'
}

/** How many of the tasks an offer holds are under way. */
export function underWayCount(tasks: readonly Record_[]): number {
	return tasks.filter(underWay).length
}

const ITEM_ID = /^session(\d+)\/window(\d+)\/item(\d+)$/u

/** Where an item stands among the others, by its id. */
function itemPlace(id: string): readonly [number, number, number] {
	const match = ITEM_ID.exec(id)
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0]
}

function newestFirst(a: string, b: string): number {
	const left = itemPlace(a)
	const right = itemPlace(b)
	return right[0] - left[0] || right[1] - left[1] || right[2] - left[2]
}

export class TaskMemory {
	private id: string = randomUUID()
	private number = 1
	/** A session has accepted this history. */
	private confirmed = false
	private revision = 0
	private nextTaskId = 1
	private lastUpdateId?: string
	private readonly tasks = new Map<number, Record_>()
	private readonly files = new Map<string, Record_>()
	private readonly items = new Map<string, Record_>()
	/** Tasks that are not gone on with by themselves, each with when the service last took it up. */
	private readonly aside = new Map<number, unknown>()
	private readonly answered = new Map<string, Verdict>()
	private assembly?: Assembly
	/** The latest window of the service an item was committed from. */
	private window?: number
	/** How often everything was dropped. */
	private dropped = 0

	/** What a new session is offered. A task that was stopped, finished or dismissed here while the
	 * service still marks it as under way is left out, with its files: offered, it would read as one to
	 * go on with. The records of the other tasks under way go first, active before queued, then their
	 * files, then the other tasks, then the newest items; the oldest are left out. */
	offer(): MemoryOffer {
		let room =
			MAX_SNAPSHOT_BYTES -
			bytesOf({
				version: SNAPSHOT_VERSION,
				revision: this.revision,
				next_task_id: this.nextTaskId,
				last_update_id: this.lastUpdateId,
				tasks: [],
				files: [],
				items: [],
				deferred_tasks: [],
				deferred_files: [],
			})
		const take = (value: Record_) => {
			const size = bytesOf(value) + 1
			if (size > room) return false
			room -= size
			return true
		}
		const owned = new Map<number, [string, Record_][]>()
		const unowned: [string, Record_][] = []
		for (const entry of this.files) {
			const owner = entry[1].owner_task_id
			if (!taskId(owner)) {
				unowned.push(entry)
				continue
			}
			const list = owned.get(owner)
			if (list) list.push(entry)
			else owned.set(owner, [entry])
		}
		const tasks = new Map<number, Record_>()
		const files = new Map<string, Record_>()
		const carry = (id: number) => {
			const task = this.tasks.get(id) as Record_
			if (take(task)) tasks.set(id, task)
		}
		const carryFiles = (ids: readonly number[]) => {
			for (const id of ids)
				if (tasks.has(id))
					for (const [fileId, file] of owned.get(id) ?? []) if (take(file)) files.set(fileId, file)
		}
		const newest = [...this.tasks.keys()].sort((a, b) => b - a)
		const of = (state: string) =>
			newest.filter((id) => this.tasks.get(id)?.state === state && !this.aside.has(id))
		const live = [...of('active'), ...of('queued')]
		for (const id of live) carry(id)
		carryFiles(live)
		for (const id of newest) {
			if (underWay(this.tasks.get(id) as Record_)) continue
			carry(id)
			carryFiles([id])
		}
		for (const [fileId, file] of unowned) if (take(file)) files.set(fileId, file)
		const stored = [...this.items.keys()].sort(newestFirst)
		const items: Record_[] = []
		for (const id of stored) {
			const item = this.items.get(id) as Record_
			if (!take(item)) break
			items.push(item)
		}
		items.reverse()
		const last = stored[0] === undefined ? null : ITEM_ID.exec(stored[0])
		const sequence = last ? Number(last[3]) : Number.NaN
		return {
			history: {
				id: this.id,
				number: this.number,
				resume: this.confirmed,
				retention_days: RETENTION_DAYS,
				remaining_items: 0,
				...(Number.isSafeInteger(sequence) ? { last_item_sequence: sequence } : {}),
			},
			state_snapshot: {
				version: SNAPSHOT_VERSION,
				revision: this.revision,
				next_task_id: this.nextTaskId,
				...(this.lastUpdateId === undefined ? {} : { last_update_id: this.lastUpdateId }),
				tasks: [...tasks.keys()].sort((a, b) => a - b).map((id) => tasks.get(id) as Record_),
				files: [...files.keys()].sort().map((id) => files.get(id) as Record_),
				items,
				deferred_tasks: [],
				deferred_files: [],
			},
		}
	}

	/** Returns how to take back what is committed from here on, for a session that turns out not to
	 * have restored what it was offered. What the person stopped meanwhile stays stopped, and nothing
	 * that was dropped meanwhile comes back. */
	checkpoint(): () => void {
		const tasks = new Map(this.tasks)
		const files = new Map(this.files)
		const items = new Map(this.items)
		const aside = new Map(this.aside)
		const answered = new Map(this.answered)
		const { revision, nextTaskId, lastUpdateId, window, dropped } = this
		return () => {
			if (dropped !== this.dropped) return
			const back = <K, V>(to: Map<K, V>, from: Map<K, V>) => {
				to.clear()
				for (const [key, value] of from) to.set(key, value)
			}
			back(this.tasks, tasks)
			back(this.files, files)
			back(this.items, items)
			back(this.answered, answered)
			for (const [id, activated] of aside) if (!this.aside.has(id)) this.aside.set(id, activated)
			this.revision = revision
			this.nextTaskId = nextTaskId
			this.lastUpdateId = lastUpdateId
			this.window = window
			this.assembly = undefined
		}
	}

	/** Whether a `session.created` restored what was offered to it. The history is then one the service
	 * holds. */
	restored(offer: MemoryOffer, event: Record<string, unknown>): boolean {
		const history = event.history
		if (
			event.state_revision !== offer.state_snapshot.revision ||
			!record(history) ||
			history.id !== offer.history.id ||
			(history.number !== undefined && history.number !== offer.history.number)
		)
			return false
		if (offer.history.id === this.id) this.confirmed = true
		return true
	}

	/** The service could not go on with this history: the next session starts another one, which holds
	 * the same tasks. */
	fresh(): void {
		this.id = randomUUID()
		this.number++
		this.confirmed = false
		this.assembly = undefined
	}

	/** Everything it holds is dropped. The revision stays, so that a session that runs now can go on. */
	forget(): void {
		this.tasks.clear()
		this.files.clear()
		this.items.clear()
		this.aside.clear()
		this.dropped++
		this.fresh()
	}

	/** One `memory.update` event: a whole update, or one chunk of it. */
	receive(event: Record<string, unknown>): MemoryReceived {
		const { update, chunk } = event
		if (update !== undefined && chunk !== undefined) return {}
		if (chunk === undefined) {
			// A whole update while another one is in parts leaves that one unfinished.
			this.assembly = undefined
			return record(update) ? this.commit(update) : {}
		}
		if (!record(chunk)) return {}
		const { update_id: updateId, index, count, data } = chunk
		if (!name(updateId)) return {}
		const part = typeof data === 'string' ? Buffer.from(data, 'base64') : undefined
		if (index === 0) this.assembly = undefined
		const open = this.assembly
		if (
			!part ||
			!part.length ||
			part.length > MAX_CHUNK_BYTES ||
			typeof count !== 'number' ||
			!Number.isSafeInteger(count) ||
			count < 1 ||
			count > MAX_CHUNKS ||
			index !== (open?.parts.length ?? 0) ||
			(open && (open.updateId !== updateId || open.count !== count)) ||
			(open?.bytes ?? 0) + part.length > MAX_UPDATE_BYTES
		) {
			this.assembly = undefined
			return { answer: this.answer(updateId, this.rejected('storage_failure')) }
		}
		const assembly = open ?? { updateId, count, parts: [], bytes: 0 }
		assembly.parts.push(part)
		assembly.bytes += part.length
		this.assembly = assembly
		if (assembly.parts.length < count) return {}
		this.assembly = undefined
		let whole: unknown
		try {
			whole = JSON.parse(Buffer.concat(assembly.parts).toString('utf8'))
		} catch {
			whole = undefined
		}
		return record(whole) && whole.update_id === updateId
			? this.commit(whole)
			: { answer: this.answer(updateId, this.rejected('storage_failure')) }
	}

	private rejected(reason: NonNullable<MemoryAnswer['reason']>): Verdict {
		return { outcome: 'rejected', reason, revision: this.revision }
	}

	private answer(updateId: string, verdict: Verdict): MemoryAnswer {
		return {
			type: 'memory.updated',
			event_id: randomUUID(),
			update_id: updateId,
			outcome: verdict.outcome,
			revision: verdict.revision,
			...(verdict.reason ? { reason: verdict.reason } : {}),
		}
	}

	/** All of an update, or none of it. */
	private commit(update: Record<string, unknown>): MemoryReceived {
		const updateId = update.update_id
		if (!name(updateId)) return {}
		// The same update on the same revision: one that was rejected stays rejected, while one the
		// service makes anew on a later revision is read.
		const attempt = `${updateId}\n${String(update.base_revision)}`
		const before = this.answered.get(updateId) ?? this.answered.get(attempt)
		if (before) return { answer: this.answer(updateId, before) }
		const reject = (reason: NonNullable<MemoryAnswer['reason']>): MemoryReceived => {
			const verdict = this.rejected(reason)
			this.remember(attempt, verdict)
			return { answer: this.answer(updateId, verdict) }
		}
		if (update.base_revision !== this.revision) return reject('revision_conflict')
		const tasks = list(update.upsert_tasks, taskRecord)
		const files = list(update.upsert_files, namedRecord)
		const items = list(update.upsert_items, namedRecord)
		const goneTasks = list(update.delete_task_ids, taskId)
		const goneFiles = list(update.delete_file_ids, name)
		const goneItems = list(update.delete_item_ids, name)
		if (!tasks || !files || !items || !goneTasks || !goneFiles || !goneItems)
			return reject('storage_failure')
		const nextTasks = new Map(this.tasks)
		const nextFiles = new Map(this.files)
		const gone = new Set<unknown>(goneTasks)
		for (const id of goneTasks) nextTasks.delete(id)
		if (gone.size)
			for (const [fileId, file] of nextFiles)
				if (gone.has(file.owner_task_id)) nextFiles.delete(fileId)
		for (const id of goneFiles) nextFiles.delete(id)
		for (const task of tasks) nextTasks.set(task.id, task)
		for (const file of files) nextFiles.set(file.id, file)
		if (bytesOf([...nextTasks.values(), ...nextFiles.values()]) > MAX_STATE_BYTES)
			return reject('storage_failure')
		const moved =
			tasks.some((task) => this.tasks.get(task.id)?.state !== task.state) ||
			goneTasks.some((id) => {
				const task = this.tasks.get(id as number)
				return task !== undefined && underWay(task)
			})
		for (const task of tasks) this.takenUp(task)
		for (const id of goneTasks) this.aside.delete(id)
		this.tasks.clear()
		for (const [id, task] of nextTasks) this.tasks.set(id, task)
		this.files.clear()
		for (const [id, file] of nextFiles) this.files.set(id, file)
		for (const id of goneItems) this.items.delete(id)
		for (const item of items) this.items.set(item.id, item)
		this.trimItems()
		this.revision++
		this.lastUpdateId = updateId
		const allocated =
			typeof update.next_task_id === 'number' && Number.isSafeInteger(update.next_task_id)
				? update.next_task_id
				: 0
		this.nextTaskId = Math.max(this.nextTaskId, allocated, ...tasks.map((task) => task.id + 1))
		const verdict: Verdict = { outcome: 'committed', revision: this.revision }
		this.remember(updateId, verdict)
		let window: number | undefined
		for (const item of items) {
			const match = ITEM_ID.exec(item.id)
			const at = match ? Number(match[2]) : undefined
			if (at === undefined || (this.window !== undefined && at <= this.window)) continue
			// The first one seen only says where the history stands.
			if (this.window !== undefined) window = at
			this.window = at
		}
		return {
			answer: this.answer(updateId, verdict),
			...(window === undefined ? {} : { window }),
			...(tasks.length || goneTasks.length ? { tasks: true as const } : {}),
			...(moved ? { moved: true as const } : {}),
		}
	}

	private remember(key: string, verdict: Verdict): void {
		this.answered.set(key, verdict)
		if (this.answered.size > MAX_ANSWERS)
			this.answered.delete(this.answered.keys().next().value as string)
	}

	private trimItems(): void {
		let size = 0
		for (const id of [...this.items.keys()].sort(newestFirst)) {
			size += bytesOf(this.items.get(id))
			if (size > MAX_ITEM_BYTES) this.items.delete(id)
		}
	}

	/** A task the service takes up again is gone on with again. */
	private takenUp(task: Record_ & { id: number }): void {
		if (!this.aside.has(task.id) || !underWay(task)) return
		const known = this.tasks.get(task.id)
		if (!known || !underWay(known) || task.activated !== this.aside.get(task.id))
			this.aside.delete(task.id)
	}

	/** Whether the service's memory holds this task. */
	has(id: unknown): boolean {
		return taskId(id) && this.tasks.has(id)
	}

	/** The number of the latest task the service has made here. */
	get newestTask(): number {
		return this.nextTaskId - 1
	}

	/** How many tasks are under way and are to be gone on with. */
	get open(): number {
		let open = 0
		for (const [id, task] of this.tasks) if (underWay(task) && !this.aside.has(id)) open++
		return open
	}

	get itemCount(): number {
		return this.items.size
	}

	/** The service ended this task by a command of its own. Its record of that may never arrive, so the
	 * task is not gone on with unless the service takes it up again. */
	settle(id: unknown): void {
		if (!taskId(id)) return
		const task = this.tasks.get(id)
		if (task && underWay(task)) this.aside.set(id, task.activated)
	}

	/** What is under way now is no longer gone on with by itself: the person stopped it, or starts
	 * voice anew. Returns how many there were. */
	setAside(): number {
		const before = this.open
		for (const [id, task] of this.tasks) if (underWay(task)) this.aside.set(id, task.activated)
		return before
	}
}
