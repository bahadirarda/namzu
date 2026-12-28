import type { CheckpointId, MessageId, TurnId } from '../../types/ids/index.js'
import type { Message } from '../../types/message/index.js'
import type {
	CompactionRecord,
	ConversationRewindRecord,
	MessageRecord,
	SessionRecord,
} from '../../types/session/records.js'
import type { SpillRef } from './spill.js'

/**
 * Folds over a session log's records: the conversation a model sees, and
 * which turn (if any) is active.
 *
 * ## The message fold (spec §4.5)
 *
 * The context is, in order:
 *
 * 1. the latest `compaction`'s summary;
 * 2. then the messages it kept (`keptMessageIds`, plus any `pinned`);
 * 3. then every message after its `replacesSeqRange`;
 * 4. with every `message_replaced` applied.
 *
 * A replacement changes a message's content in place and keeps its id and
 * position. It applies whenever its target is in the context, including a
 * target that a compaction keeps. So a guardrail's rewrite, a review's
 * override or a structured-output answer is what every reader of the fold
 * sees; the model's raw text stays in the log for audit only.
 *
 * `message_edited` is applied the same way as `message_replaced`: a compaction
 * pass's edit of one message, written under the message's own id.
 *
 * A `compaction` record that a `conversation_rewind` record names takes the
 * conversation back. The fold keeps what stood before it, so the undo or redo
 * that names it brings exactly those messages back, ids and all.
 *
 * Only `message`, `message_replaced`, `message_edited`, `conversation_rewind` and
 * `compaction` records move the fold. The live compaction events
 * (`compaction_completed` and the rest) are reports, not instructions.
 */

/**
 * `message` stamped with `id`, without mutating it: a message read back
 * from the log may be a live object another reader holds too (an in-memory
 * record's own `content`), and only a fresh copy is safe to hand to a
 * caller. `id` always wins over anything already on `message` — a stored
 * `content.id` is leftover from wherever that exact object came from
 * before it was recorded here (a different session's turn, replayed into
 * this one by a test fixture or an import), never this record's own name
 * for it. `undefined` clears it instead: a compaction summary member, or
 * anything else this log never gave a per-message id.
 */
export function withMessageId<M extends Message>(message: M, id: MessageId | undefined): M {
	if (message.id === id) return message
	if (id === undefined) {
		const { id: _dropped, ...rest } = message
		return rest as M
	}
	return { ...message, id }
}

/**
 * The key in an `abandoned` `turn_failed`'s `failure.details` that withdraws
 * the turn's messages from the fold. A detail, not a record field: a log that
 * carries it still validates for a reader that predates it, which then keeps
 * the messages, as it always did.
 */
export const MESSAGES_WITHDRAWN_DETAIL = 'messagesWithdrawn'

/** One message of the folded context. */
export interface FoldedMessage {
	/** Absent for a compaction summary message, which has no record of its own. */
	readonly messageId?: MessageId
	/** Seq of the record that put the message in the log (the compaction's, for a summary). */
	readonly seq: number
	readonly message: Message
	/** Set when the record's content is a preview and the full message is in a spill. */
	readonly spill?: SpillRef
	/** Set when a `message_replaced` changed this message. */
	readonly replacedAtSeq?: number
}

interface Slot {
	turnId?: TurnId
	messageId?: MessageId
	seq: number
	message: Message
	spill?: SpillRef
	replacedAtSeq?: number
}

/** One rewind of the conversation as it stands now, undone or not. */
export interface RewindMark {
	/** The rewind's name, the same through every undo and redo of it. */
	readonly rewindId: string
	/** Set after an undo: the messages the rewind took out are back. */
	readonly undone: boolean
	/** The `restoresSeq` the next undo or redo of this rewind names. */
	readonly restoresSeq: number
	/** When it was last rewound, undone or redone. */
	readonly at: string
	/** Seq of the first message the rewind took out; absent for one a fork copied. */
	readonly cutSeq?: number
	/** The turn and the message the rewind kept last; both absent when it kept nothing. */
	readonly afterTurnId?: TurnId
	readonly afterMessageId?: MessageId
	/** How many user messages the rewind kept. */
	readonly userMessagesBefore: number
}

interface RewindCut {
	readonly cutSeq?: number
	readonly afterTurnId?: TurnId
	readonly afterMessageId?: MessageId
	readonly userMessagesBefore: number
}

type RewindStanding = Pick<RewindMark, 'undone' | 'restoresSeq' | 'at'>

/** What the fold held at one point, so that an undo or redo can return to it. */
interface FoldState {
	readonly slots: readonly Slot[]
	readonly replacements: ReadonlyMap<string, { message: Message; seq: number; spill?: SpillRef }>
	readonly spilledSummary: SpilledSummary | undefined
	readonly marks: ReadonlyMap<string, RewindStanding>
}

/** A compaction whose summary was spilled; the fold resolves it on demand. */
export interface SpilledSummary {
	readonly seq: number
	readonly spill: SpillRef
}

/**
 * The message fold, applied one record at a time.
 *
 * Synchronous and pure: spilled bodies are left as references
 * ({@link FoldedMessage.spill}, {@link SessionMessageFold.spilledSummary});
 * {@link foldSessionMessages} resolves them.
 */
export class SessionMessageFold {
	#slots: Slot[] = []
	readonly #byId = new Map<string, Slot>()
	/**
	 * The latest replacement of every message id, whether or not its target
	 * was in the context when it was applied. Kept for good: a later record of
	 * the same message must not bring the replaced (raw) content back (§4.4).
	 */
	#replacements = new Map<string, { message: Message; seq: number; spill?: SpillRef }>()
	/** Those of them a `message_replaced` made: a rewrite that holds on every branch. */
	readonly #rewrites = new Map<string, { message: Message; seq: number; spill?: SpillRef }>()
	#spilledSummary: SpilledSummary | undefined
	/** A `conversation_rewind` whose `compaction` has not been applied yet. */
	#rewind: ConversationRewindRecord | undefined
	/** The state before each rewind, undo and redo, by the seq of its `compaction`. */
	readonly #beforeRewind = new Map<number, FoldState>()
	readonly #cuts = new Map<string, RewindCut>()
	/** The rewinds of the conversation as it stands, oldest first. */
	#marks = new Map<string, RewindStanding>()

	/** Seq of the last record applied. */
	#throughSeq = 0

	get throughSeq(): number {
		return this.#throughSeq
	}

	get spilledSummary(): SpilledSummary | undefined {
		return this.#spilledSummary
	}

	apply(record: SessionRecord): void {
		this.#throughSeq = record.seq
		switch (record.type) {
			case 'message':
				this.#message(record as MessageRecord)
				return
			case 'message_replaced':
			case 'message_edited': {
				const spill = (record as { spill?: SpillRef }).spill
				const replacement = {
					message: record.content,
					seq: record.seq,
					...(spill === undefined ? {} : { spill }),
				}
				this.#replacements.set(record.targetMessageId, replacement)
				if (record.type === 'message_replaced')
					this.#rewrites.set(record.targetMessageId, replacement)
				const slot = this.#byId.get(record.targetMessageId)
				if (slot === undefined) return
				slot.message = record.content
				slot.replacedAtSeq = record.seq
				// The target's own spill no longer applies; a replacement too large
				// for its record carries its own.
				slot.spill = spill
				return
			}
			case 'conversation_rewind':
				this.#rewind = record as ConversationRewindRecord
				return
			case 'compaction': {
				const compaction = record as CompactionRecord
				const rewind =
					this.#rewind?.compactionId === compaction.compactionId ? this.#rewind : undefined
				this.#rewind = undefined
				if (rewind) this.#rewound(compaction, rewind)
				else this.#compaction(compaction)
				return
			}
			case 'turn_failed': {
				const failure = record.failure
				if (failure?.code === 'abandoned' && failure.details?.[MESSAGES_WITHDRAWN_DETAIL] === true)
					this.#withdraw(record.turnId)
				return
			}
			default:
				return
		}
	}

	#message(record: MessageRecord): void {
		const replaced = this.#replacements.get(record.messageId)
		const existing = this.#byId.get(record.messageId)
		const slot: Slot = {
			turnId: record.turnId,
			messageId: record.messageId,
			seq: record.seq,
			message: replaced?.message ?? record.content,
			...(replaced !== undefined
				? replaced.spill === undefined
					? {}
					: { spill: replaced.spill }
				: record.spill === undefined
					? {}
					: { spill: record.spill }),
			...(replaced === undefined ? {} : { replacedAtSeq: replaced.seq }),
		}
		if (existing !== undefined) {
			// The same message recorded twice is one message; the later record
			// wins in place, except over a replacement, which outranks every
			// record of its target.
			existing.seq = slot.seq
			existing.message = slot.message
			existing.spill = slot.spill
			existing.replacedAtSeq = slot.replacedAtSeq
			return
		}
		this.#slots.push(slot)
		this.#byId.set(record.messageId, slot)
	}

	/** An abandoned turn handed back to the person: its messages leave the context. */
	#withdraw(turnId: TurnId): void {
		this.#slots = this.#slots.filter((slot) => slot.turnId !== turnId)
		for (const [id, slot] of this.#byId) if (slot.turnId === turnId) this.#byId.delete(id)
	}

	/** A rewind, or the undo or redo of one, as `conversation_rewind` says it. */
	#rewound(record: CompactionRecord, rewind: ConversationRewindRecord): void {
		const before: FoldState = {
			slots: this.#slots.map((slot) => ({ ...slot })),
			replacements: new Map(this.#replacements),
			spilledSummary: this.#spilledSummary,
			marks: new Map(this.#marks),
		}
		this.#beforeRewind.set(record.seq, before)
		const standing = this.#marks.get(rewind.rewindId)
		const restored =
			rewind.restoresSeq === undefined ? undefined : this.#beforeRewind.get(rewind.restoresSeq)
		if (restored) this.#restore(restored)
		// A log without the state an undo names reads the messages the record carries.
		else this.#compaction(record)
		if (rewind.restoresSeq === undefined) this.#cut(rewind.rewindId, before)
		this.#marks.set(rewind.rewindId, {
			undone: rewind.restoresSeq !== undefined && !standing?.undone,
			restoresSeq: record.seq,
			at: record.ts,
		})
	}

	/** Where a new rewind cut, and the earlier rewinds it takes out with their messages. */
	#cut(rewindId: string, before: FoldState): void {
		const turn = [...this.#slots].reverse().find((slot) => slot.turnId !== undefined)
		const message = [...this.#slots].reverse().find((slot) => slot.messageId !== undefined)
		// The person's own, as they are counted where the line is drawn: context is not.
		const theirs = ({ message }: Slot) =>
			message.role === 'user' &&
			(!message.source ||
				(message.source.type === 'runtime-context' && message.source.kind === 'steering'))
		const userMessagesBefore = this.#slots.filter(theirs).length
		// The message gone back to. One a fork copied has no id and so no place among the records.
		const first = before.slots.filter(theirs)[userMessagesBefore]
		this.#cuts.set(rewindId, {
			...(first?.messageId === undefined ? {} : { cutSeq: first.seq }),
			...(turn?.turnId === undefined ? {} : { afterTurnId: turn.turnId }),
			...(message?.messageId === undefined ? {} : { afterMessageId: message.messageId }),
			userMessagesBefore,
		})
		for (const id of this.#marks.keys()) {
			const earlier = this.#cuts.get(id)
			const after = earlier?.afterMessageId
			// Both cut inside a copy, whose messages have no ids: the deeper one removes the other.
			if (
				id !== rewindId &&
				earlier &&
				after === undefined &&
				message?.messageId === undefined &&
				userMessagesBefore < earlier.userMessagesBefore
			) {
				this.#marks.delete(id)
				continue
			}
			if (after === undefined || this.#byId.has(after)) continue
			// Only what this rewind removed: an anchor a summary holds is still in the past.
			if (before.slots.some((slot) => slot.messageId === after)) this.#marks.delete(id)
		}
	}

	#restore(state: FoldState): void {
		// What a shortening cut on the branch left behind is whole again on the one returned to.
		this.#replacements = new Map(state.replacements)
		this.#slots = state.slots.map((slot) => {
			const copy = { ...slot }
			// A rewrite outranks every record of its target, the earlier state's included.
			const rewrite = copy.messageId && this.#rewrites.get(copy.messageId)
			if (rewrite) {
				copy.message = rewrite.message
				copy.spill = rewrite.spill
				copy.replacedAtSeq = rewrite.seq
				this.#replacements.set(copy.messageId as string, rewrite)
			}
			return copy
		})
		this.#spilledSummary = state.spilledSummary
		this.#marks = new Map(state.marks)
		this.#index()
	}

	#index(): void {
		this.#byId.clear()
		for (const slot of this.#slots) {
			if (slot.messageId !== undefined) this.#byId.set(slot.messageId, slot)
		}
	}

	/** The rewinds of the conversation as it stands, oldest first. */
	rewinds(): RewindMark[] {
		return [...this.#marks].flatMap(([rewindId, standing]) => {
			const cut = this.#cuts.get(rewindId)
			return cut ? [{ rewindId, ...cut, ...standing }] : []
		})
	}

	#compaction(record: CompactionRecord): void {
		const [, toSeq] = record.replacesSeqRange
		const keep = new Set<string>([...record.keptMessageIds, ...(record.pinned ?? [])])
		const summary: Slot[] = Array.isArray(record.summary)
			? record.summary.map((message) => ({ seq: record.seq, message }))
			: []
		this.#spilledSummary = Array.isArray(record.summary)
			? undefined
			: { seq: record.seq, spill: record.summary }
		const kept = this.#slots.filter(
			(slot) => slot.messageId !== undefined && keep.has(slot.messageId),
		)
		const after = this.#slots.filter(
			(slot) =>
				slot.messageId !== undefined && slot.seq > toSeq && !keep.has(slot.messageId as string),
		)
		this.#slots = [...summary, ...kept, ...after]
		this.#index()
	}

	/** The folded context, oldest first. A spilled summary is not included; see {@link foldSessionMessages}. */
	entries(): FoldedMessage[] {
		return this.#slots.map((slot) => ({ ...slot }))
	}

	messages(): Message[] {
		return this.#slots.map((slot) => slot.message)
	}
}

export interface FoldSessionMessagesOptions {
	/** Fold only records with `seq <= throughSeq` (a checkpoint's context). */
	readonly throughSeq?: number
	/** Reads a spilled body. Required when the log holds a spill; the fold refuses without it. */
	readonly readSpill?: (ref: SpillRef) => Promise<string>
}

/** A spill the fold met with no way to read it. */
export class SpillUnavailableError extends Error {
	override readonly name = 'SpillUnavailableError'
}

function spillMissing(ref: SpillRef): never {
	throw new SpillUnavailableError(
		`The session log references spilled content at ${ref.path}, and no spill reader was given.`,
	)
}

/**
 * The conversation a session log holds: the fold of every record (or of the
 * records through `throughSeq`), spilled bodies read back and checked.
 */
export async function foldSessionMessages(
	records: Iterable<SessionRecord> | AsyncIterable<SessionRecord>,
	options: FoldSessionMessagesOptions = {},
): Promise<Message[]> {
	const fold = new SessionMessageFold()
	for await (const record of records) {
		if (options.throughSeq !== undefined && record.seq > options.throughSeq) break
		fold.apply(record)
	}
	const out: Message[] = []
	const spilled = fold.spilledSummary
	if (spilled !== undefined) {
		const text = await (options.readSpill ?? spillMissing)(spilled.spill)
		// A summary member carries no id of its own (`withMessageId`'s doc
		// comment) — same as the inline branch below. A synthesized summary
		// never had one, so this is invisible there; a fork's seeded summary
		// IS the source session's own already-id'd messages (see
		// `seedConversationHistory` in `@namzu/cli`), and without this, a
		// spilled (large) fork's first live turn would read its fold back
		// carrying a DIFFERENT session's ids and fail reconciliation as
		// foreign.
		for (const message of JSON.parse(text) as Message[]) out.push(withMessageId(message, undefined))
	}
	for (const entry of fold.entries()) {
		const message = entry.spill
			? (JSON.parse(await (options.readSpill ?? spillMissing)(entry.spill)) as Message)
			: entry.message
		out.push(withMessageId(message, entry.messageId))
	}
	return out
}

/** The rewinds a session log's conversation stands on, oldest first. */
export function readRewindMarks(records: Iterable<SessionRecord>): RewindMark[] {
	const fold = new SessionMessageFold()
	for (const record of records) fold.apply(record)
	return fold.rewinds()
}

// ─── turn state ───────────────────────────────────────────────────────────

/** The active turn as the log records it, before any lease is consulted. */
export interface ActiveTurnRecord {
	readonly turnId: TurnId
	/** Seq of its `turn_started`. */
	readonly startedSeq: number
	readonly startedAt: string
	/** Set while its last segment record is `turn_paused`. */
	readonly paused: boolean
	readonly pausedCheckpointId?: CheckpointId
	/**
	 * The `gen` of its latest `turn_started` or `turn_resuming`: the lease
	 * holding that is running it. A lease at a higher fence did not start it.
	 */
	readonly ownerGen: number
}

/** A record that the turn rules refuse at append time. */
export class TurnRuleError extends Error {
	override readonly name = 'TurnRuleError'
}

/**
 * Tracks the session's one active turn (spec §4.5), record by record.
 *
 * `apply` in strict mode throws {@link TurnRuleError} for a record the turn
 * rules forbid — the writer uses it to refuse an append before it is written.
 * A reader applies records tolerantly: what is in the log is what happened.
 */
export class SessionTurnState {
	#active: ActiveTurnRecord | undefined
	#lastTurnId: TurnId | undefined
	#started = false

	get active(): ActiveTurnRecord | undefined {
		return this.#active
	}

	/**
	 * An independent copy at the records applied so far. `apply` replaces the
	 * active turn's object rather than editing it, so the copy may share it.
	 */
	clone(): SessionTurnState {
		const copy = new SessionTurnState()
		copy.#active = this.#active
		copy.#lastTurnId = this.#lastTurnId
		copy.#started = this.#started
		return copy
	}

	/** The last turn that started, active or not. */
	get lastTurnId(): TurnId | undefined {
		return this.#lastTurnId
	}

	/** Whether `session_started` has been applied. */
	get started(): boolean {
		return this.#started
	}

	/** Throws {@link TurnRuleError} if `record` may not follow the records applied so far. */
	check(record: Pick<SessionRecord, 'type' | 'turnId'>): void {
		const active = this.#active
		const refuse = (message: string): never => {
			throw new TurnRuleError(message)
		}
		if (record.type === 'session_started') {
			if (this.#started) refuse('session_started is the first record of a log, and only the first')
			return
		}
		if (!this.#started) refuse('the first record of a log is session_started')
		if (record.type === 'turn_started') {
			if (active !== undefined) {
				refuse(`turn ${active.turnId} is still active; a session has one active turn at a time`)
			}
			return
		}
		if (record.turnId === undefined) return
		if (active === undefined) {
			refuse(`the record names turn ${record.turnId}, and no turn is active`)
		}
		const current = active as ActiveTurnRecord
		if (record.turnId !== current.turnId) {
			refuse(`the record names turn ${record.turnId}; the active turn is ${current.turnId}`)
		}
		if (record.type === 'turn_resuming' && !current.paused) {
			// Resuming an interrupted turn is allowed; the writer decides interrupted vs running.
			return
		}
		if (current.paused && record.type !== 'turn_resuming' && !CLOSES_OR_DECIDES.has(record.type)) {
			refuse(
				`turn ${current.turnId} is paused; only turn_resuming, a decision record or a terminal record may follow`,
			)
		}
		if (record.type === 'turn_paused' && current.paused) {
			refuse(`turn ${current.turnId} is already paused`)
		}
	}

	apply(record: SessionRecord, options: { readonly strict?: boolean } = {}): void {
		if (options.strict) this.check(record)
		switch (record.type) {
			case 'session_started':
				this.#started = true
				return
			case 'turn_started':
				this.#active = {
					turnId: record.turnId,
					startedSeq: record.seq,
					startedAt: record.ts,
					paused: false,
					ownerGen: record.gen,
				}
				this.#lastTurnId = record.turnId
				return
			case 'turn_paused':
				if (this.#active?.turnId === record.turnId) {
					this.#active = {
						...this.#active,
						paused: true,
						pausedCheckpointId: record.checkpointId,
					}
				}
				return
			case 'turn_resuming':
				if (this.#active?.turnId === record.turnId) {
					const { pausedCheckpointId: _dropped, ...rest } = this.#active
					this.#active = { ...rest, paused: false, ownerGen: record.gen }
				}
				return
			case 'turn_completed':
			case 'turn_failed':
				if (this.#active?.turnId === record.turnId) this.#active = undefined
				return
			default:
				return
		}
	}
}

/** Records that may follow a paused turn without resuming it. */
const CLOSES_OR_DECIDES: ReadonlySet<string> = new Set([
	'turn_completed',
	'turn_failed',
	'decision_requested',
	'decision_resolved',
	'decision_expired',
	'checkpoint_pruned',
	'audit',
	'log_repaired',
	'message_replaced',
	'message_edited',
	'session_updated',
])
