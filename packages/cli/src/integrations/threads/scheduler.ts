import { THREAD_COPIES_KEPT, type ThreadCopy } from './copies.js'
import { clockText, isLimitFailure, limitResetAt } from './limits.js'
import { IN_ANOTHER_RUN, OWNER_REFRESH_MS, type ThreadOwner } from './owner.js'
import { pathsOverlap } from './paths.js'
import { HAD_FINISHED, PERSON_WRITES, WAS_CUT_OFF } from './person.js'

/**
 * Which threads run now, which wait, and for what. A thread waits for exactly three things and no
 * number of threads is ever a reason to wait:
 *
 * - its inputs: threads it named in `after` have not finished;
 * - its files: another thread that declared overlapping paths is working there and the folder is not a
 *   Git one (in a Git folder the later thread gets a worktree of its own and starts at once);
 * - the provider's limit: a rate or usage limit was hit, so everything waits and continues by itself
 *   when it lifts (or, when nobody can say when, with a Continue from the person).
 *
 * The scheduler keeps the records, persists them through a port, and asks the host to launch, wake,
 * interrupt and stop. It holds no clock, timer or file of its own, so every rule is testable alone.
 */

export type ThreadStatus =
	| 'queued'
	| 'running'
	| 'paused'
	| 'waiting-limit'
	| 'interrupted'
	| 'done'
	| 'failed'
	| 'stopped'

export interface ThreadUsage {
	readonly tokens: number
	readonly costUsd: number
	readonly turns: number
}

export interface ThreadEntry {
	readonly name: string
	readonly title: string
	readonly projectId: string
	readonly startedAt: number
	readonly prompt: string
	/** The model the Overview asked for; absent when the thread follows the project's helper setting. */
	model?: string
	effort?: string
	/** True when the thread follows the project's helper setting for its model and effort. */
	followsHelper: boolean
	/** The threads whose finish this one waits for. */
	readonly after: readonly string[]
	/** The paths this thread will change. */
	readonly paths: readonly string[]
	/** The thread works in a Git worktree of its own. */
	worktree: boolean
	/** What the project's helper setting was when this thread (which follows it) last started. */
	helperKey?: string | undefined
	/**
	 * The conversation the thread works in, once it started one: how a thread opened after the app
	 * was relaunched reads its own transcript. Absent on a record saved before this was kept.
	 */
	sessionId?: string
	/**
	 * For a record saved without `sessionId`: the latest its conversation can have begun, kept
	 * before `updatedAt` moves so the conversation can still be told apart from a later one.
	 */
	linkBy?: number
	/** The conversation that started the thread's saved one: only there can it be continued. */
	lead?: string
	/** The run of Namzu that has the thread in hand, while it works or waits to start. */
	owner?: ThreadOwner
	/** The Git worktrees this thread was given, oldest first; a thread that started over has several. */
	copies?: readonly ThreadCopy[]
	/** True once its conversation was started: a thread held before that goes back in line, not straight to work. */
	launched?: boolean
	status: ThreadStatus
	/** Why a queued thread waits: threads it waits for, and which kind of wait. */
	waitingOn: string[]
	waitReason?: 'inputs' | 'files' | 'limit' | 'overview' | undefined
	/** When a thread waiting for a limit continues by itself; absent when nobody knows. */
	resumeAt?: number | undefined
	/** What it said when a piece of work ended, or why it failed or stopped. */
	result?: string
	usage: ThreadUsage
	updatedAt: number
}

export type SchedulerDone<T = unknown> =
	| ({ readonly ok: true } & T)
	| {
			readonly ok: false
			readonly error: string
			/** Nothing was started and the thread is not failed: the same may work later. */
			readonly held?: true
	  }

export interface ThreadStorePort {
	load(): readonly ThreadEntry[]
	save(entries: readonly ThreadEntry[]): void
	/** Runs `step` while no other run can write the records, so what it reads stands until it saves. */
	exclusive?<T>(step: () => T): T
	/** A record just loaded was taken as it stands, so it is not this run's change to write. */
	seen?(entry: ThreadEntry): void
	/** Let go of the records that still name this run, changing nothing else in them. */
	release?(pid: number): void
}

export interface ThreadStart {
	readonly worktree: boolean
	/** The thread carries on: it keeps the conversation it had, when the host can continue it. */
	readonly resume: boolean
	/** What a thread that carries on is told. */
	readonly text?: string
	/** What it last reported, for a new conversation, which does not hold it. */
	readonly report?: string
	/** The thread begins again from its brief: its earlier conversation is not continued. */
	readonly afresh?: boolean
}

export interface SchedulerPorts {
	/** Start the thread's conversation, or go on in the one it had. */
	launch(entry: ThreadEntry, how: ThreadStart): Promise<SchedulerDone>
	/** True while the thread's conversation exists in this process. */
	isLive(name: string): boolean
	/** True while another live writer holds the thread's saved conversation. */
	heldElsewhere?(entry: ThreadEntry): Promise<boolean>
	/** Who this run is, written on the threads it takes in hand. */
	self?(): ThreadOwner
	/** True when the run named is another one that is still alive. */
	ownedElsewhere?(owner: ThreadOwner): boolean
	/**
	 * False while there is no conversation to start a thread under: the queue then stays as it is,
	 * so a thread can be paused or stopped before anything starts.
	 */
	canStart?(): boolean
	/** True while a turn of the thread is starting or going. */
	busy?(name: string): boolean
	/** Hand text to a live thread; it wakes if it was idle. */
	wake(name: string, text: string): Promise<SchedulerDone>
	/** Cut a working thread's turn short; the thread stays. False when there was no turn to cut. */
	interrupt(name: string): boolean
	/** End a thread's conversation for good. */
	stopLive(name: string, reason: string): boolean
	/** True when the project's folder is a Git checkout. */
	isGit(): Promise<boolean>
	now(): number
	setTimer(run: () => void, ms: number): unknown
	clearTimer(handle: unknown): void
	/** The provider's own reading of when its limit lifts (the host's usage feed), when it has one. */
	limitResetAt?(): number | undefined
	/** Whether a thread continues by itself after a limit lifts: the project's switch. */
	autoContinue?(): boolean
	/** A line for the person, shown in the Overview. */
	tell(text: string): void
	store: ThreadStorePort
	/**
	 * The project whose threads these are. The saved records can hold another client's threads, which
	 * this scheduler never loads, so it cannot change them. Absent: every record is its own.
	 */
	projectId?: string
	/** Something changed that a screen may want to redraw. */
	changed?(): void
}

const ACTIVE: ReadonlySet<ThreadStatus> = new Set([
	'queued',
	'running',
	'paused',
	'waiting-limit',
	'interrupted',
])
/** A thread that holds its files: it may still change them. */
const HOLDING: ReadonlySet<ThreadStatus> = new Set([
	'running',
	'paused',
	'waiting-limit',
	'interrupted',
])

export const isActive = (status: ThreadStatus): boolean => ACTIVE.has(status)

/** The states a run acts on by itself, so no other run may while it is alive. */
const IN_HAND: ReadonlySet<ThreadStatus> = new Set(['queued', 'running', 'waiting-limit'])

/**
 * How a teammate's task ended, as the scheduler reads it. A turn the app's closing cut short (the approval
 * it waited on is refused as the connection goes) settles as a completed task whose stop reason or status
 * says cancelled: that is no finished work, and it must not be recorded as done.
 */
export function turnEndState(
	taskState: string,
	result: { readonly stopReason?: string; readonly status?: string } | undefined,
): TurnEnd['state'] {
	if (taskState === 'completed') {
		if (result?.stopReason === 'cancelled' || result?.status === 'cancelled') return 'cancelled'
		// The task returned, and the turn it returned says it failed or stopped short of an answer.
		const unfinished =
			(result?.status !== undefined && result.status !== 'completed') ||
			(result?.stopReason !== undefined && result.stopReason !== 'end_turn')
		return unfinished ? 'failed' : 'completed'
	}
	return taskState === 'canceled' ? 'cancelled' : 'failed'
}

/** What a thread cut off by the app closing says it left: shown when its saved record is opened. */
export const CUT_OFF_RESULT = 'Stopped when Namzu closed. Resume carries on from where it was.'

export interface TurnEnd {
	readonly state: 'completed' | 'failed' | 'cancelled'
	readonly text?: string
	readonly tokens?: number
	readonly costUsd?: number
	/** The provider's own retry-after, when the failure carried one. */
	readonly retryAfterMs?: number
	/** The person (or the Overview) stopped the conversation itself, outside the scheduler: the thread ends as stopped. */
	readonly stopped?: boolean
}

export interface ThreadSubmission {
	readonly name: string
	readonly title: string
	readonly projectId: string
	readonly prompt: string
	readonly model?: string
	readonly effort?: string
	readonly followsHelper: boolean
	readonly after: readonly string[]
	readonly paths: readonly string[]
}

/** What `launch` answers while no Overview turn has run yet in this process: there is no conversation to start under. */
export const NEEDS_OVERVIEW = 'The project conversation has not been opened in this run yet.'

const RESUME_TEXT =
	'You were stopped before you finished: by a limit, a pause or a restart. Carry on from where you were. Look at what is already done in the files before you redo anything.'

const waitingWords = (names: readonly string[]): string =>
	names.length === 0 ? 'its inputs' : names.join(', ')

export class ThreadScheduler {
	/** Read after an await: the status may have changed while the host worked. */
	private failed(entry: ThreadEntry): boolean {
		return entry.status === 'failed'
	}

	private readonly entries = new Map<string, ThreadEntry>()
	private limitUntil: number | undefined
	private limitTimer: unknown
	private chain: Promise<unknown> = Promise.resolve()
	private closed = false
	private readonly told = new Set<string>()
	/** Turns this scheduler cut short on purpose, whose end must not read as the thread being interrupted. */
	private readonly expectedCancels = new Map<string, number>()

	constructor(private readonly ports: SchedulerPorts) {}

	// ─── records ─────────────────────────────────────────────────────────

	/**
	 * Read the saved records after a restart. A thread that was running or waiting for a limit has no
	 * conversation any more: it comes back as interrupted and waits for a Resume. Nothing restarts by
	 * itself. Threads that never started stay queued and start when their wait is over. A thread
	 * another live run has in hand is read as it is, and left to that run.
	 */
	reload(): readonly ThreadEntry[] {
		const restored: ThreadEntry[] = []
		const now = this.ports.now()
		for (const saved of this.savedEntries()) {
			// A limit the threads were waiting for still holds: nothing is started into it.
			if (
				saved.status === 'waiting-limit' ||
				(saved.status === 'queued' && saved.waitReason === 'limit')
			) {
				if (saved.resumeAt === undefined) this.limitUnknown = true
				else if (saved.resumeAt > now)
					this.limitUntil = Math.max(this.limitUntil ?? 0, saved.resumeAt)
			}
			const entry = this.adopted(saved)
			if (entry.status !== saved.status) restored.push(entry)
			this.entries.set(entry.name, entry)
		}
		if (restored.length > 0) this.persist()
		if (this.limitUntil !== undefined) this.limitUnknown = false
		this.armLimitTimer()
		return restored
	}

	private savedEntries(): readonly ThreadEntry[] {
		const { projectId } = this.ports
		return this.ports.store
			.load()
			.filter((saved) => projectId === undefined || saved.projectId === projectId)
	}

	/** A saved record as this run takes it: what nobody has any more is cut off, and says so. */
	private adopted(saved: ThreadEntry): ThreadEntry {
		const entry: ThreadEntry = { ...saved, waitingOn: [...saved.waitingOn] }
		if (this.foreign(entry)) return entry
		// The run that had it is gone.
		if (
			entry.owner !== undefined &&
			entry.owner.pid !== this.ports.self?.().pid &&
			this.ports.ownedElsewhere?.(entry.owner) === false
		)
			entry.owner = undefined
		if (entry.sessionId === undefined && entry.status !== 'queued') entry.linkBy ??= saved.updatedAt
		if (
			entry.status === 'running' ||
			entry.status === 'waiting-limit' ||
			(entry.status === 'queued' && entry.waitReason === 'overview')
		) {
			entry.status = 'interrupted'
			entry.resumeAt = undefined
			entry.waitReason = undefined
			entry.waitingOn = []
			entry.result = CUT_OFF_RESULT
			entry.updatedAt = this.ports.now()
		}
		return entry
	}

	/** Another live run has this thread in hand. */
	private foreign(entry: ThreadEntry): boolean {
		return (
			IN_HAND.has(entry.status) &&
			entry.owner !== undefined &&
			this.ports.ownedElsewhere?.(entry.owner) === true
		)
	}

	private claim(entry: ThreadEntry): void {
		const me = this.ports.self?.()
		if (me) entry.owner = me
	}

	/**
	 * Take from the saved records what other runs did since this one read them, the threads they
	 * started included: a name, a dependency or a file is theirs from then on. True when a thread
	 * changed state or appeared.
	 */
	private sync(): boolean {
		if (!this.ports.self) return false
		const me = this.ports.self().pid
		let saved: readonly ThreadEntry[]
		try {
			saved = this.savedEntries()
		} catch {
			return false
		}
		let changed = false
		for (const row of saved) {
			const held = this.entries.get(row.name)
			if (this.ports.isLive(row.name)) continue
			const theirs = held?.owner !== undefined && held.owner.pid !== me
			if (held && !theirs && row.updatedAt <= held.updatedAt) continue
			this.ports.store.seen?.(row)
			const entry = this.adopted(row)
			// A hold that ended is news too: a queued thread it covered may start now.
			changed ||= entry.status !== held?.status || (theirs && entry.owner === undefined)
			this.entries.set(entry.name, entry)
		}
		return changed
	}

	/**
	 * Called every little while: say again that this run has its threads, and notice what became of
	 * the ones another run has, so a thread that waits for one of those is not left waiting.
	 */
	tick(): Promise<void> {
		// Turned on again with threads already waiting: their timer is set now.
		const auto = this.autoContinues()
		if (auto !== this.lastAuto) {
			this.lastAuto = auto
			this.armLimitTimer()
		}
		if (!this.ports.self) return Promise.resolve()
		const me = this.ports.self()
		// After a sleep every hold looks old until its run has said it again.
		const slept = this.lastTick !== undefined && me.seenAt - this.lastTick > OWNER_REFRESH_MS
		this.lastTick = me.seenAt
		let said = false
		let others = false
		for (const entry of this.entries.values()) {
			if (!entry.owner) continue
			if (entry.owner.pid !== me.pid) others ||= IN_HAND.has(entry.status)
			else if (IN_HAND.has(entry.status) && me.seenAt - entry.owner.seenAt >= OWNER_REFRESH_MS) {
				entry.owner = me
				said = true
			}
		}
		if (said) this.persist()
		if (slept || !others || this.closed) return Promise.resolve()
		return this.serial(async () => {
			if (this.sync()) await this.pump()
		})
	}

	private lastTick: number | undefined
	private lastAuto: boolean | undefined

	/** Whether another live run has this thread, so nothing said about it here would reach it. */
	inAnotherRun(name: string): boolean {
		this.sync()
		const entry = this.entries.get(name)
		return entry !== undefined && this.foreign(entry)
	}

	get(name: string): ThreadEntry | undefined {
		return this.entries.get(name)
	}

	all(): readonly ThreadEntry[] {
		return [...this.entries.values()].sort((a, b) => a.startedAt - b.startedAt)
	}

	has(name: string): boolean {
		return this.entries.has(name)
	}

	/** Names in the saved records, which another Namzu in this folder may have added to. */
	savedNames(): ReadonlySet<string> {
		return new Set(this.ports.store.load().map((entry) => entry.name))
	}

	/**
	 * Another thread that may change, in the project folder itself, files this one would change there
	 * again. A Git folder is no exception: a thread that carries on stays in the folder it was in.
	 */
	private sharedHolder(entry: ThreadEntry): ThreadEntry | undefined {
		return entry.worktree ? undefined : this.holdersOf(entry)[0]
	}

	/** The other threads that may change, in the project folder itself, files this one would. */
	private holdersOf(entry: ThreadEntry): ThreadEntry[] {
		return this.all().filter(
			(other) =>
				other.name !== entry.name &&
				HOLDING.has(other.status) &&
				!other.worktree &&
				pathsOverlap(entry.paths, other.paths),
		)
	}

	/**
	 * A teammate's mail or task is about to start a turn of this thread: whether it may. A thread
	 * that was held, is waiting or ended badly starts nothing; a finished one may when no other thread
	 * has its files, and counts as working from here. `restore` takes that back when no turn started.
	 */
	admitWake(name: string): SchedulerDone<{ readonly restore: () => void }> {
		this.sync()
		const entry = this.entries.get(name)
		const same = { ok: true as const, restore: () => {} }
		if (!entry || entry.status === 'running') return same
		if (!this.mayWake(name)) return { ok: false as const, error: `Thread "${name}" is held.` }
		const before = entry.updatedAt
		entry.status = 'running'
		this.claim(entry)
		this.touch(entry)
		this.persist()
		return {
			ok: true as const,
			restore: () => {
				if (entry.status !== 'running') return
				entry.status = 'done'
				entry.updatedAt = before
				this.persist()
			},
		}
	}

	/** Whether {@link admitWake} would let a turn start. A name that is no thread is not held. */
	mayWake(name: string): boolean {
		const entry = this.entries.get(name)
		if (!entry || entry.status === 'running') return true
		return entry.status === 'done' && this.sharedHolder(entry) === undefined
	}

	/** Threads that are working or may be woken now; what the Threads tab calls running. */
	running(): number {
		let count = 0
		for (const entry of this.entries.values()) if (entry.status === 'running') count += 1
		return count
	}

	/** Cut a working thread's turn short and remember that its end was asked for. */
	private cut(name: string): boolean {
		if (!this.ports.interrupt(name)) return false
		this.expectedCancels.set(name, (this.expectedCancels.get(name) ?? 0) + 1)
		return true
	}

	private persist(): void {
		// Only a thread this run acts on by itself is held; the rest any run may stop or resume.
		const me = this.ports.self?.().pid
		for (const entry of this.entries.values())
			if (entry.owner !== undefined && entry.owner.pid === me && !IN_HAND.has(entry.status))
				entry.owner = undefined
		try {
			// Another run's threads are its own to write.
			this.ports.store.save(this.all().filter((entry) => !this.foreign(entry)))
		} catch {
			// A record that cannot be written must not stop the work; the next change tries again.
		}
		this.ports.changed?.()
	}

	private touch(entry: ThreadEntry): void {
		entry.updatedAt = this.ports.now()
	}

	// ─── submitting ──────────────────────────────────────────────────────

	/** Take a new thread: it starts at once unless it waits for inputs, files or a limit. */
	submit(input: ThreadSubmission): Promise<SchedulerDone<{ entry: ThreadEntry }>> {
		return this.serial(async () => {
			if (this.closed) return { ok: false as const, error: 'Threads are shut down.' }
			this.sync()
			if (this.entries.has(input.name))
				return { ok: false as const, error: `There is already a thread called "${input.name}".` }
			const after = [...new Set(input.after)]
			for (const dependency of after) {
				if (dependency === input.name)
					return { ok: false as const, error: 'A thread cannot wait for itself.' }
				const found = this.entries.get(dependency)
				if (!found)
					return {
						ok: false as const,
						error: `"${dependency}" is not a thread of this project, so this thread cannot wait for it. list_threads shows them.`,
					}
				if (found.status === 'failed' || found.status === 'stopped')
					return {
						ok: false as const,
						error: `"${dependency}" ${found.status === 'failed' ? 'failed' : 'was stopped'}, so a thread that waits for it could never start. Start it again first, or leave it out.`,
					}
			}
			const now = this.ports.now()
			const entry: ThreadEntry = {
				name: input.name,
				title: input.title,
				projectId: input.projectId,
				startedAt: now,
				prompt: input.prompt,
				...(input.model !== undefined ? { model: input.model } : {}),
				...(input.effort !== undefined ? { effort: input.effort } : {}),
				followsHelper: input.followsHelper,
				after,
				paths: input.paths,
				worktree: false,
				status: 'queued',
				waitingOn: [],
				usage: { tokens: 0, costUsd: 0, turns: 0 },
				updatedAt: now,
			}
			this.claim(entry)
			this.entries.set(entry.name, entry)
			this.persist()
			await this.pump()
			if (entry.status === 'failed')
				return { ok: false as const, error: entry.result ?? 'The thread could not be started.' }
			return { ok: true as const, entry }
		})
	}

	// ─── the pump ────────────────────────────────────────────────────────

	private serial<T>(run: () => Promise<T>): Promise<T> {
		const next = this.chain.then(run, run)
		this.chain = next.catch(() => undefined)
		return next
	}

	/** Start whatever can start. Called after every change; safe to call again. */
	private async pump(): Promise<void> {
		if (this.closed) return
		this.sync()
		const now = this.ports.now()
		if (this.limitUntil !== undefined && this.limitUntil <= now) this.limitUntil = undefined
		for (const entry of this.all()) {
			if (entry.status !== 'queued' || this.foreign(entry)) continue
			// It waits for an Overview turn to start under, not for anything the pump decides.
			if (entry.waitReason === 'overview') continue
			// An input that failed or was stopped can never finish: the thread ends with the reason.
			const dead = entry.after.find((name) => {
				const found = this.entries.get(name)
				return found === undefined || found.status === 'failed' || found.status === 'stopped'
			})
			if (dead !== undefined) {
				entry.status = 'stopped'
				entry.waitingOn = []
				entry.waitReason = undefined
				entry.result = `It never started: ${dead} did not finish, and this thread needed what it makes.`
				this.touch(entry)
				this.persist()
				continue
			}
			const waiting = entry.after.filter((name) => this.entries.get(name)?.status !== 'done')
			if (waiting.length > 0) {
				entry.waitingOn = waiting
				entry.waitReason = 'inputs'
				continue
			}
			// The same-files rule.
			const holders = this.holdersOf(entry)
			let worktree = false
			if (holders.length > 0) {
				if (await this.ports.isGit()) worktree = true
				else {
					this.waitForFiles(entry, holders)
					continue
				}
			}
			if (this.limitUntil !== undefined || this.limitOpen()) {
				entry.waitingOn = []
				entry.waitReason = 'limit'
				if (this.limitUntil !== undefined) entry.resumeAt = this.limitUntil
				continue
			}
			if (this.ports.canStart?.() === false) {
				entry.waitingOn = []
				entry.waitReason = undefined
				continue
			}
			if (!worktree && !entry.worktree) {
				const taken = this.takeFiles(entry)
				// Another run changed this thread meanwhile: what it saved stands.
				if (taken === 'changed') continue
				if (taken !== 'taken') {
					if (await this.ports.isGit()) worktree = true
					else {
						this.waitForFiles(entry, taken)
						continue
					}
				}
			}
			await this.launch(entry, { worktree, resume: false })
		}
		this.persist()
		this.armLimitTimer()
	}

	private waitForFiles(entry: ThreadEntry, holders: readonly ThreadEntry[]): void {
		entry.waitingOn = holders.map((holder) => holder.name)
		entry.waitReason = 'files'
	}

	/**
	 * Marks a queued thread as working in the project folder, unless a thread another run started
	 * meanwhile has its files: one step under the records' lock, so two runs cannot both have them.
	 */
	private takeFiles(entry: ThreadEntry): 'taken' | 'changed' | readonly ThreadEntry[] {
		const take = () => {
			this.sync()
			if (this.entries.get(entry.name) !== entry) return 'changed'
			const holders = this.holdersOf(entry)
			if (holders.length > 0) return holders
			entry.status = 'running'
			this.claim(entry)
			this.touch(entry)
			this.persist()
			return 'taken'
		}
		return this.ports.store.exclusive ? this.ports.store.exclusive(take) : take()
	}

	/** A limit with no known end is still a limit: nothing new starts until the person continues. */
	private limitUnknown = false
	private limitOpen(): boolean {
		return this.limitUnknown
	}

	private readonly awaitingOverview = new Map<string, Omit<ThreadStart, 'worktree'>>()

	/** An Overview turn is open now: threads that waited for one start. */
	overviewOpened(): Promise<void> {
		return this.serial(async () => {
			for (const [name, how] of [...this.awaitingOverview]) {
				const entry = this.entries.get(name)
				this.awaitingOverview.delete(name)
				if (entry?.status === 'queued' && entry.waitReason === 'overview') {
					const held = await this.launch(entry, { worktree: entry.worktree, ...how })
					if (held !== undefined) this.ports.tell(`“${entry.title}”: ${held}`)
				}
			}
			await this.pump()
		})
	}

	/** Returns why nothing was started, when that leaves the thread as able to carry on as before. */
	private async launch(entry: ThreadEntry, how: ThreadStart): Promise<string | undefined> {
		entry.worktree = entry.worktree || how.worktree
		entry.launched = true
		entry.status = 'running'
		entry.waitingOn = []
		entry.waitReason = undefined
		entry.resumeAt = undefined
		this.claim(entry)
		this.touch(entry)
		this.persist()
		let started: SchedulerDone
		try {
			started = await this.ports.launch(entry, { ...how, worktree: entry.worktree })
		} catch (error) {
			started = { ok: false, error: error instanceof Error ? error.message : String(error) }
		}
		if (!started.ok && started.error === NEEDS_OVERVIEW) {
			entry.status = 'queued'
			entry.waitReason = 'overview'
			entry.waitingOn = []
			const { worktree: _worktree, ...waiting } = how
			this.awaitingOverview.set(entry.name, waiting)
			this.touch(entry)
			this.persist()
		} else if (!started.ok && started.held) {
			entry.status = 'interrupted'
			this.touch(entry)
			this.persist()
			return started.error
		} else if (!started.ok) {
			entry.status = 'failed'
			entry.result = started.error
			this.touch(entry)
			this.persist()
		}
		return undefined
	}

	// ─── how a turn ended ────────────────────────────────────────────────

	/** A thread's turn ended. */
	settled(name: string, end: TurnEnd): Promise<void> {
		return this.serial(async () => {
			const entry = this.entries.get(name)
			if (!entry) return
			entry.usage = {
				tokens: entry.usage.tokens + Math.max(0, end.tokens ?? 0),
				costUsd: entry.usage.costUsd + Math.max(0, end.costUsd ?? 0),
				turns: entry.usage.turns + 1,
			}
			this.touch(entry)
			// A turn this scheduler cut short (pause, restart) ends as cancelled; that is not news.
			const expected = this.expectedCancels.get(name) ?? 0
			if (end.state === 'cancelled' && !end.stopped && expected > 0) {
				if (expected > 1) this.expectedCancels.set(name, expected - 1)
				else this.expectedCancels.delete(name)
				this.persist()
				await this.pump()
				return
			}
			// The turn ended some other way: no cancel is coming for the interrupt that raced it.
			this.expectedCancels.delete(name)
			if (end.stopped && ACTIVE.has(entry.status)) {
				entry.status = 'stopped'
				entry.waitingOn = []
				entry.waitReason = undefined
				entry.resumeAt = undefined
				entry.result = 'The thread was stopped.'
				this.persist()
				await this.pump()
				return
			}
			// A turn the person or the Overview ended on purpose keeps the state they chose.
			if (entry.status === 'paused' || entry.status === 'stopped') {
				this.persist()
				await this.pump()
				return
			}
			if (end.state === 'completed') {
				// Mail that waited for this turn may have started the next one already: not done yet.
				if (!this.ports.busy?.(name)) entry.status = 'done'
				if (end.text !== undefined) entry.result = end.text
			} else if (end.state === 'failed' && isLimitFailure(end.text)) {
				this.hitLimit(entry, end)
			} else if (end.state === 'failed') {
				entry.status = 'failed'
				entry.result = `It failed${end.text ? `: ${end.text}` : '.'}`
			} else {
				entry.status = 'interrupted'
				entry.result = CUT_OFF_RESULT
			}
			this.persist()
			await this.pump()
		})
	}

	private hitLimit(entry: ThreadEntry, end: TurnEnd): void {
		const now = this.ports.now()
		// A feed time that has passed is stale, not an answer: the failure's own words are tried next.
		const fed = this.ports.limitResetAt?.()
		const at = fed !== undefined && fed > now ? fed : limitResetAt(end.text, now, end.retryAfterMs)
		entry.status = 'waiting-limit'
		entry.waitReason = 'limit'
		entry.result = 'It stopped on the provider’s usage limit.'
		if (at !== undefined && at > now) {
			entry.resumeAt = at
			this.limitUntil = Math.max(this.limitUntil ?? 0, at)
			this.limitUnknown = false
		} else {
			entry.resumeAt = undefined
			this.limitUnknown = this.limitUntil === undefined
		}
		if (!this.told.has('limit')) {
			this.told.add('limit')
			this.ports.tell(this.limitSentence(entry))
		}
	}

	private limitSentence(entry: ThreadEntry): string {
		if (entry.resumeAt === undefined)
			return 'The provider’s limit was reached and no one can say when it lifts. Threads stopped on it wait for Continue.'
		return this.autoContinues()
			? `The provider’s limit was reached. Threads are waiting for it and continue by themselves at ${clockText(entry.resumeAt)}.`
			: `The provider’s limit was reached; it lifts at ${clockText(entry.resumeAt)}. Threads stopped on it wait for Continue.`
	}

	private autoContinues(): boolean {
		return this.ports.autoContinue?.() !== false
	}

	private armLimitTimer(): void {
		if (this.limitTimer !== undefined) {
			this.ports.clearTimer(this.limitTimer)
			this.limitTimer = undefined
		}
		if (this.closed || !this.autoContinues()) return
		let next: number | undefined
		for (const entry of this.entries.values())
			if (
				!this.foreign(entry) &&
				(entry.status === 'waiting-limit' ||
					(entry.status === 'queued' && entry.waitReason === 'limit')) &&
				entry.resumeAt !== undefined
			)
				next = next === undefined ? entry.resumeAt : Math.min(next, entry.resumeAt)
		if (next === undefined) return
		this.limitTimer = this.ports.setTimer(
			() => {
				this.limitTimer = undefined
				void this.limitLifted()
			},
			Math.max(0, next - this.ports.now()),
		)
	}

	/** The limit's time has come: everything that waited for it carries on. */
	private limitLifted(): Promise<void> {
		return this.serial(async () => {
			// The switch may have been turned off since the timer was set.
			if (this.closed || !this.autoContinues()) return
			this.limitUntil = undefined
			this.limitUnknown = false
			this.told.delete('limit')
			this.sync()
			const now = this.ports.now()
			let any = false
			for (const entry of this.all()) {
				if (
					this.foreign(entry) ||
					entry.status !== 'waiting-limit' ||
					entry.resumeAt === undefined ||
					entry.resumeAt > now
				)
					continue
				any = true
				await this.carryOn(entry, RESUME_TEXT)
			}
			if (any)
				this.ports.tell(
					'The provider’s limit lifted. The threads that waited for it are working again.',
				)
			await this.pump()
		})
	}

	// ─── what the person can do ──────────────────────────────────────────

	/**
	 * Why a thread is left as it is: another run of Namzu is working its conversation, so acting on
	 * this record would begin the work a second time, or call it stopped while it goes on there.
	 */
	private async workedElsewhere(entry: ThreadEntry): Promise<SchedulerDone | undefined> {
		if (this.foreign(entry))
			return {
				ok: false,
				held: true,
				error: `Thread "${entry.name}" belongs to another Namzu still open in this folder (process ${entry.owner?.pid}), so nothing was changed. Do this there, or close that one first.`,
			}
		if (this.ports.isLive(entry.name) || (this.expectedCancels.get(entry.name) ?? 0) > 0)
			return undefined
		if (!(await this.ports.heldElsewhere?.(entry))) return undefined
		return {
			ok: false,
			held: true,
			error: `Thread "${entry.name}" is being worked on by another run of Namzu, so nothing was changed. Do this there, or try again in a few minutes.`,
		}
	}

	private async carryOn(
		entry: ThreadEntry,
		text: string,
		how: { readonly afresh?: boolean } = {},
	): Promise<string | undefined> {
		const before = entry.status
		const report = !how.afresh && entry.status === 'done' ? entry.result?.trim() : undefined
		entry.status = 'running'
		entry.resumeAt = undefined
		entry.waitReason = undefined
		entry.waitingOn = []
		this.claim(entry)
		this.touch(entry)
		this.persist()
		if (this.ports.isLive(entry.name)) {
			const sent = await this.ports.wake(entry.name, text)
			if (!sent.ok) {
				entry.status = 'failed'
				entry.result = sent.error
				this.touch(entry)
			}
			return undefined
		}
		const held = await this.launch(entry, {
			worktree: entry.worktree,
			resume: true,
			text,
			...(report ? { report } : {}),
			...how,
		})
		// A finished thread is still finished, its report with it.
		if (held !== undefined && before === 'done') {
			entry.status = before
			this.persist()
		}
		return held
	}

	/**
	 * Give a thread more to do. A finished or interrupted one carries on with it; a paused one does not
	 * (the person held it); one that is stopped or failed takes nothing.
	 */
	message(name: string, text: string): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: `There is no thread called "${name}".` }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			if (entry.status === 'stopped' || entry.status === 'failed')
				return {
					ok: false as const,
					error: `Thread "${name}" ${entry.status === 'failed' ? 'failed' : 'was stopped'} and takes no more messages. Start a new thread instead.`,
				}
			if (entry.status === 'paused')
				return {
					ok: false as const,
					error: `Thread "${name}" is paused: the person held it. It takes messages after they resume it.`,
				}
			if (entry.status === 'queued')
				return {
					ok: false as const,
					error: `Thread "${name}" has not started yet, so there is nobody to message. Its brief is what it will read.`,
				}
			if (entry.status === 'waiting-limit')
				return {
					ok: false as const,
					error: `Thread "${name}" is waiting for the provider’s limit and takes messages once it continues.`,
				}
			if (entry.status === 'done') {
				const holder = this.sharedHolder(entry)
				if (holder)
					return {
						ok: false as const,
						error: `Thread "${holder.name}" is changing the same files now. Send this once it has finished.`,
					}
			}
			if (entry.status === 'running' || (entry.status === 'done' && this.ports.isLive(name))) {
				const sent = await this.ports.wake(name, text)
				if (!sent.ok) return sent
				if (entry.status === 'done') {
					entry.status = 'running'
					this.touch(entry)
					this.persist()
				}
				return { ok: true as const }
			}
			const held = await this.carryOn(entry, text)
			this.persist()
			if (held !== undefined) return { ok: false as const, error: held }
			return this.failed(entry)
				? { ok: false as const, error: entry.result ?? 'The message could not be delivered.' }
				: { ok: true as const }
		})
	}

	/**
	 * The person writes to a thread whose conversation is open: whether it may take the message. A
	 * finished, paused or interrupted one counts as working from here, before its turn starts, so
	 * that turn's end is read as the end of new work; `restore` takes that back when the message was
	 * not delivered.
	 */
	admitPerson(name: string): Promise<SchedulerDone<{ readonly restore: () => void }>> {
		return this.serial(async () => {
			// Another window may have given this thread's files to a later one.
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: 'This thread is no longer listed.' }
			const refusal = this.personRefusal(entry)
			if (refusal !== undefined) return { ok: false as const, error: refusal }
			if (entry.status === 'running') return { ok: true as const, restore: () => {} }
			const before = { status: entry.status, updatedAt: entry.updatedAt }
			entry.status = 'running'
			this.claim(entry)
			this.touch(entry)
			this.persist()
			return {
				ok: true as const,
				restore: () => {
					if (entry.status !== 'running') return
					entry.status = before.status
					entry.updatedAt = before.updatedAt
					this.persist()
				},
			}
		})
	}

	/**
	 * The person writes to a thread whose conversation is closed (a restart ended it, or its own
	 * copy of the folder is gone): the thread carries on with their words.
	 */
	personMessage(name: string, text: string): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: 'This thread is no longer listed.' }
			const refusal = this.personRefusal(entry)
			if (refusal !== undefined) return { ok: false as const, error: refusal }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			const stood = entry.status === 'done' ? HAD_FINISHED : WAS_CUT_OFF
			const words = `${stood}\n\n${PERSON_WRITES}${text}`
			const held = await this.carryOn(entry, words)
			this.persist()
			if (held !== undefined) return { ok: false as const, error: held }
			return this.failed(entry)
				? { ok: false as const, error: entry.result ?? 'The message could not be delivered.' }
				: { ok: true as const }
		})
	}

	/** Why the person's words cannot reach a thread now, in words for them; absent when they can. */
	private personRefusal(entry: ThreadEntry): string | undefined {
		if (entry.status === 'stopped' || entry.status === 'failed')
			return `This thread ${entry.status === 'failed' ? 'failed' : 'was stopped'} and takes no more messages. Ask the project conversation to start a new one.`
		if (entry.status === 'queued' || (entry.status === 'paused' && entry.launched !== true))
			return 'This thread has not started yet. You can write to it once it works.'
		if (entry.status === 'waiting-limit')
			return 'This thread is waiting for the provider’s limit. You can write to it once it carries on.'
		if (entry.status === 'paused' && (this.expectedCancels.get(entry.name) ?? 0) > 0)
			return 'This thread is still stopping. Try again in a moment.'
		if (entry.status === 'done') {
			// Its files may have been given to a later thread since it finished.
			const holder = this.sharedHolder(entry)
			if (holder)
				return `“${holder.title}” is changing the same files now. Send this once it has finished.`
		}
		return undefined
	}

	/** Continue a thread that was paused, interrupted or stopped on a limit. */
	resume(name: string): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: `There is no thread called "${name}".` }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			if (entry.status === 'queued' && entry.waitReason === 'limit') {
				this.limitUntil = undefined
				this.limitUnknown = false
				await this.pump()
				return { ok: true as const }
			}
			if (
				entry.status !== 'paused' &&
				entry.status !== 'interrupted' &&
				entry.status !== 'waiting-limit'
			)
				return {
					ok: false as const,
					error:
						entry.status === 'running'
							? `"${name}" is already working.`
							: `"${name}" is ${entry.status}, so there is nothing to resume.`,
				}
			// Held before it ever started: it goes back in line behind what it waits for, files and limit included.
			if (entry.status === 'paused' && entry.launched !== true) {
				entry.status = 'queued'
				entry.waitReason = undefined
				entry.waitingOn = []
				this.claim(entry)
				this.touch(entry)
				this.persist()
				await this.pump()
				return { ok: true as const }
			}
			if (entry.status === 'waiting-limit') {
				this.limitUntil = undefined
				this.limitUnknown = false
				this.told.delete('limit')
			}
			const held = await this.carryOn(entry, RESUME_TEXT)
			this.persist()
			await this.pump()
			if (held !== undefined) return { ok: false as const, error: held, held: true as const }
			return this.failed(entry)
				? { ok: false as const, error: entry.result ?? 'It could not be resumed.' }
				: { ok: true as const }
		})
	}

	/** Hold a thread: its turn is cut short and it does nothing until Resume. */
	pause(name: string): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: `There is no thread called "${name}".` }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			if (
				entry.status !== 'running' &&
				entry.status !== 'queued' &&
				entry.status !== 'waiting-limit'
			)
				return {
					ok: false as const,
					error: `"${name}" is ${entry.status}, so it cannot be paused.`,
				}
			const wasRunning = entry.status === 'running'
			entry.status = 'paused'
			entry.waitingOn = []
			entry.waitReason = undefined
			entry.resumeAt = undefined
			this.touch(entry)
			if (wasRunning) this.cut(name)
			this.persist()
			this.armLimitTimer()
			return { ok: true as const }
		})
	}

	/** Pause every thread that is working or waiting: the project's Pause. */
	pauseAll(): Promise<readonly string[]> {
		// Turns already going end now: the queue may be held by a slow start, and waiting behind it
		// would leave them working.
		const cut = new Set<string>()
		for (const entry of this.entries.values())
			if (entry.status === 'running' && this.cut(entry.name)) cut.add(entry.name)
		return this.serial(async () => {
			const paused: string[] = []
			this.sync()
			for (const entry of this.all()) {
				if (
					this.foreign(entry) ||
					(entry.status !== 'running' &&
						entry.status !== 'queued' &&
						entry.status !== 'waiting-limit')
				)
					continue
				const wasRunning = entry.status === 'running'
				entry.status = 'paused'
				entry.waitingOn = []
				entry.waitReason = undefined
				entry.resumeAt = undefined
				this.touch(entry)
				// Cut once more in case a turn began since; one cut is already counted.
				if (wasRunning) {
					if (cut.has(entry.name)) this.ports.interrupt(entry.name)
					else this.cut(entry.name)
				}
				paused.push(entry.name)
			}
			this.persist()
			this.armLimitTimer()
			return paused
		})
	}

	/** Start a thread over from its brief; what it already changed stays as it is. */
	restart(name: string): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: `There is no thread called "${name}".` }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			if (entry.status === 'queued')
				return { ok: false as const, error: `"${name}" has not started yet.` }
			// Only a thread still working or held has its files. One that ended, and one paused before
			// it ever started, may find another thread in them.
			const released = !HOLDING.has(entry.status) || (entry.status === 'paused' && !entry.launched)
			const holder = released ? this.sharedHolder(entry) : undefined
			if (holder)
				return {
					ok: false as const,
					error: `Thread "${holder.name}" is changing the same files now. Start "${name}" over once it has finished.`,
				}
			const text = `The person asked to start this over. Begin again from the brief below. What you already changed is still in the files: look at it, keep what is right, and finish the piece of work.\n\n${entry.prompt}`
			if (entry.status === 'running') this.cut(name)
			await this.carryOn(entry, text, { afresh: true })
			this.persist()
			return this.failed(entry)
				? { ok: false as const, error: entry.result ?? 'It could not be restarted.' }
				: { ok: true as const }
		})
	}

	/** Stop a thread for good. Anything that waits for it never starts. */
	stop(name: string, reason: string | undefined): Promise<SchedulerDone> {
		return this.serial(async () => {
			this.sync()
			const entry = this.entries.get(name)
			if (!entry) return { ok: false as const, error: `There is no thread called "${name}".` }
			const away = await this.workedElsewhere(entry)
			if (away) return away
			if (!ACTIVE.has(entry.status))
				return { ok: false as const, error: `Thread "${name}" has already ended.` }
			this.stopEntry(entry, reason ?? 'The thread was stopped.')
			this.persist()
			await this.pump()
			return { ok: true as const }
		})
	}

	private stopEntry(entry: ThreadEntry, reason: string): void {
		entry.status = 'stopped'
		entry.waitingOn = []
		entry.waitReason = undefined
		entry.resumeAt = undefined
		entry.result = reason
		this.touch(entry)
		if (this.ports.isLive(entry.name)) this.ports.stopLive(entry.name, reason)
	}

	/** Stop every thread that has not ended, and say so once. Used when the setting is turned off. */
	stopAll(reason: string, sentence: string): Promise<readonly string[]> {
		return this.serial(async () => {
			const stopped: string[] = []
			this.sync()
			for (const entry of this.all()) {
				if (!ACTIVE.has(entry.status) || this.foreign(entry)) continue
				this.stopEntry(entry, reason)
				stopped.push(entry.name)
			}
			if (stopped.length > 0) {
				this.persist()
				this.ports.tell(sentence)
			}
			this.armLimitTimer()
			return stopped
		})
	}

	/** Remember the conversation a thread works in, so its transcript can be read after a relaunch. */
	linked(name: string, sessionId: string, lead?: string): void {
		const entry = this.entries.get(name)
		if (!entry || (entry.sessionId === sessionId && (lead === undefined || entry.lead === lead)))
			return
		entry.sessionId = sessionId
		if (lead !== undefined) entry.lead = lead
		this.persist()
	}

	/** Remember a Git worktree the thread was given, so what it did there can be found later. */
	copied(name: string, copy: ThreadCopy): void {
		const entry = this.entries.get(name)
		if (!entry || entry.copies?.some((kept) => kept.path === copy.path)) return
		entry.copies = [...(entry.copies ?? []), copy].slice(-THREAD_COPIES_KEPT)
		this.persist()
	}

	/** Remember which helper setting a thread that follows it started under. */
	setHelperKey(name: string, key: string | undefined): void {
		const entry = this.entries.get(name)
		if (!entry) return
		entry.helperKey = key
		this.persist()
	}

	/** The project's auto-continue switch changed: re-read it for waiting threads. */
	autoContinueChanged(): void {
		this.armLimitTimer()
	}

	/** The wait of a queued or limited thread, in words a row can carry. */
	describe(entry: ThreadEntry): string | undefined {
		if (this.foreign(entry)) return IN_ANOTHER_RUN
		if (entry.status === 'queued') {
			if (entry.waitReason === 'files')
				return `Waiting for ${waitingWords(entry.waitingOn)}: the same files`
			if (entry.waitReason === 'overview')
				return 'Waiting for the project conversation to be opened'
			if (entry.waitReason === 'limit')
				return entry.resumeAt !== undefined && this.autoContinues()
					? `Waiting for the limit, continues at ${clockText(entry.resumeAt)}`
					: 'Stopped on a usage limit. Continue starts it'
			if (entry.waitReason === undefined && entry.waitingOn.length === 0) return 'Waiting to start'
			return `Waiting for ${waitingWords(entry.waitingOn)} to finish`
		}
		if (entry.status === 'waiting-limit')
			return entry.resumeAt !== undefined && this.autoContinues()
				? `Waiting for the limit, continues at ${clockText(entry.resumeAt)}`
				: 'Stopped on a usage limit. Continue carries on'
		if (entry.status === 'paused') return 'Paused. Resume carries on'
		if (entry.status === 'interrupted') return 'Stopped when Namzu closed. Resume carries on'
		return undefined
	}

	close(): void {
		this.closed = true
		if (this.limitTimer !== undefined) this.ports.clearTimer(this.limitTimer)
		this.limitTimer = undefined
		// Another run of Namzu need not wait for this one's hold to lapse. What is saved is
		// newer than what this run remembers, so only the hold is taken off it.
		const me = this.ports.self?.().pid
		if (me === undefined) return
		try {
			this.ports.store.release?.(me)
		} catch {
			// Left in the file, the hold lapses with this process.
		}
		for (const entry of this.entries.values())
			if (entry.owner?.pid === me) {
				entry.owner = undefined
				this.ports.store.seen?.(entry)
			}
	}
}
