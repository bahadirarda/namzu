import { commandHead } from '../shared/composed-message.js'
import { resolveComposerSendOptions } from '../shared/composer-send-options.js'
import { outlivesTurn } from '../shared/projection.js'
import type {
	DesktopSendOptions,
	MessageNotice,
	PermissionView,
	TurnLedgerView,
	TurnPromptKind,
} from '../shared/protocol.js'
import type { ForkPrompt } from '../shared/protocol.js'
import type { AdmittedAttachment } from './attachments.js'

export interface PendingMessage {
	repeatFailed?: true
	/** Edited where the message stands: the message box is not its, also when it is refused. */
	inPlace?: true
	/** A turn the app starts for a workflow run that ended: no message of the person's is drawn for it. */
	wake?: true
	/** Sent by the pull request watch the person turned on: drawn as a message, but not written by them. */
	watched?: true
	/** The news the watch wrote `prompt` from. */
	notice?: MessageNotice
	createdAt: number
	id: string
	prompt: string
	files: OwnedAttachment[]
	/** A status read failed, so this text requires an explicit edit before replay. */
	uncertainLiveInput?: boolean
	/** Authored edits and explicit clears fence first-prompt recovery. */
	draftRevision: number
	options?: Omit<DesktopSendOptions, 'attachmentIds'>
	/** Pasted stretches of `prompt`, checked; sent only to an engine that sets them apart. */
	pasted?: { start: number; end: number }[]
	/** `prompt` was submitted to run one of the person's commands; it is never read into a running reply. */
	command?: true
	/** The person's last message, which this one takes the place of. */
	replaces?: string
	/** The message the person rewound to, which this one is sent from. */
	rewind?: ForkPrompt
	/** The model this message was written for, applied when it starts. */
	route?: MessageRoute
	/** Attached files a restart could not keep, by name. Such a message never starts as it is. */
	lost?: string[]
	/** It waited in the queue: if it then does not reach the engine, it goes back there. */
	waited?: boolean
	/** The conversation's first message, while the engine does not have it yet. */
	first?: boolean
	/** Asked of the engine, which has not yet shown that it holds it. */
	sent?: boolean
	/** About to be asked of the engine: the disk already says it may have arrived. */
	handing?: boolean
}

/** The model a waiting message starts on: Auto, or one picked by hand. */
export type MessageRoute =
	| { auto: true }
	| { auto?: false; provider: string; model?: string; label?: string }

/** Where the pasted stretches of a text stand after an edit; one no longer there as it was is dropped. */
function movedPastes(
	ranges: NonNullable<PendingMessage['pasted']>,
	from: string,
	to: string,
): NonNullable<PendingMessage['pasted']> {
	let floor = 0
	return ranges.flatMap(({ start, end }) => {
		const part = from.slice(start, end)
		const at = part ? to.indexOf(part, floor) : -1
		if (at < 0) return []
		floor = at + part.length
		return [{ start: at, end: floor }]
	})
}

/** It cannot be sent as it is; the person takes its words back instead. */
export function blocked(row: Pick<PendingMessage, 'uncertainLiveInput' | 'lost'>): boolean {
	return row.uncertainLiveInput === true || Boolean(row.lost?.length)
}

export interface LiveInputReceipt {
	createdAt: number
	id: string
	prompt: string
	/** Ranges of `prompt` that were pasted: sent with it, and kept if it has to wait after all. */
	pasted?: { start: number; end: number }[]
	scopeId: string
	status: 'pending' | 'delivered'
	unknown?: boolean
	predecessors: string[]
	options?: Omit<DesktopSendOptions, 'attachmentIds'>
	draftRevision: number
	/** The model chosen when it was written, for when it has to wait after all. */
	route?: MessageRoute
	/** The waiting row it was taken from, which comes back if the reply never received it. */
	row?: QueueRow
}

export interface OwnedAttachment extends AdmittedAttachment {
	ownerId: string
	draft: boolean
}

type Settlement = 'answer' | 'message' | 'stop' | 'engine'
type Lifecycle = Exclude<TurnLedgerView['phase'], 'waiting'>
type SettledPrompt = {
	promptId: string
	kind: TurnPromptKind
	state: 'settled'
	by: Settlement
}
interface SteerAttempt {
	client: object
	runtimeId: string
	executionRevision: number
	scopeId: string
	draftRevision: number
	prompt: string
}

type PendingPrompt = {
	request: PermissionView
	wireId: string | number
	kind: TurnPromptKind
	browserApp?: string
	/** A question the host itself asks, which can wait while no reply runs. */
	host?: true
	sending: number
}
type QueueRow = PendingMessage & { state: 'waiting' | 'parked' | 'unverified' }

/**
 * Whether a queued row starts by itself. A parked or unverified one runs only when the person runs
 * it, so it is not work in progress. A row with no state (a test's stand-in) counts.
 */
export function willRun(row: unknown): boolean {
	const state = (row as { state?: unknown } | undefined)?.state
	return state !== 'parked' && state !== 'unverified'
}

/** In-memory turn state. The operator supplies engine outcomes and retains the existing delivery policy. */
export class TurnLedger {
	private lifecycle: Lifecycle = 'idle'
	private lostRunUnsettled = false
	private stopAsked = false
	private admission?: symbol
	/** Set while "Send now" stops a reply: the message it starts next. That stop parks nothing. */
	private release?: { id?: string }
	private haltCount = 0
	private replyCount = 0
	/** The waiting message a window has open in an editor, and that window. */
	private edited?: { id: string; owner: string }
	/** Rows whose edit was dropped: only a press made after that may send them. */
	private readonly dropped = new Set<string>()
	/** The row "Send now" named while it was open in an editor: it goes first once that lets go. */
	private wanted?: string
	private steerAttempt?: SteerAttempt & { id: string }
	private readonly handingOff = new Set<string>()
	private readonly waiting: QueueRow[] = []
	private readonly receipts = new Map<string, LiveInputReceipt>()
	private readonly prompts = new Map<string, PendingPrompt>()

	constructor(private readonly changed: () => void = () => {}) {}

	get phase(): TurnLedgerView['phase'] {
		// A thread's question holds no reply.
		return this.lifecycle === 'running' &&
			[...this.prompts.values()].some((prompt) => !outlivesTurn(prompt.request))
			? 'waiting'
			: this.lifecycle
	}

	get running(): boolean {
		return this.lifecycle === 'running' || this.lifecycle === 'stopping'
	}

	/** A message being taken back keeps the next one out after its own reply has settled. */
	private withdrawal?: symbol

	get admitting(): symbol | undefined {
		return this.admission ?? this.withdrawal
	}

	/** The reply has ended and is still being closed. What is written now waits behind it. */
	get settling(): boolean {
		return this.lifecycle === 'settling' && !this.withdrawal
	}

	get sendNowRelease(): boolean {
		return this.release !== undefined
	}

	get releaseTarget(): string | undefined {
		return this.release?.id
	}

	/** How many replies this conversation has started: it tells the running one from the next. */
	get replies(): number {
		return this.replyCount
	}

	/** How often a stop was asked for. A step that waited compares it before it hands a message over. */
	get halts(): number {
		return this.haltCount
	}

	get takingIn(): ReadonlySet<string> {
		return this.handingOff
	}

	get queue(): readonly Readonly<QueueRow>[] {
		return this.waiting
	}

	get liveInputs(): ReadonlyMap<string, Readonly<LiveInputReceipt>> {
		return this.receipts
	}

	get permissions(): ReadonlyMap<string, Readonly<PendingPrompt>> {
		return this.prompts
	}

	holdAdmission(owner: symbol): void {
		this.admission = owner
	}

	holdWithdrawal(owner: symbol): void {
		this.withdrawal = owner
	}

	releaseWithdrawal(owner: symbol): void {
		if (this.withdrawal !== owner) return
		this.withdrawal = undefined
		this.changed()
	}

	releaseAdmission(owner: symbol): boolean {
		if (this.admission !== owner) return false
		this.admission = undefined
		if (this.lifecycle === 'settling') {
			this.lifecycle = 'idle'
			this.changed()
		}
		return true
	}

	/** True once the app asked the engine to stop this run (the person, the pill, the voice, a send-now). */
	get stopRequested(): boolean {
		return this.stopAsked
	}

	/** Written before the stop is sent, so an answer that overtakes the request still counts as asked. */
	noteStopRequest(): void {
		// A step still waiting to hand a message over, also one that has no reply yet, sees that a Stop
		// came in between.
		this.haltCount++
		if (this.running) this.stopAsked = true
		// The reply has ended and is still being closed, and the window still shows Stop: what waits
		// behind the reply stays waiting instead of starting.
		else if (this.lifecycle === 'settling') {
			this.stopAsked = true
			this.release = undefined
			this.markRows('parked')
			this.changed()
		}
	}

	submit(): boolean {
		if (this.running || this.lifecycle === 'settling') return false
		this.lifecycle = 'running'
		this.replyCount++
		this.stopAsked = false
		this.lostRunUnsettled = false
		this.changed()
		return true
	}

	endTurn(owner: symbol, reason?: string): boolean {
		// A lost engine can still have an outstanding request finally to release.
		if (!this.running && !this.lostRunUnsettled) return false
		this.lostRunUnsettled = false
		this.holdAdmission(owner)
		const stopped = this.lifecycle === 'stopping' || reason === 'cancelled'
		if (stopped && !this.release) this.markRows('parked')
		if (this.lifecycle !== 'lost') this.lifecycle = 'settling'
		this.closePrompts(stopped ? 'stop' : 'engine')
		this.changed()
		return true
	}

	/** Stop acknowledgement leaves the run busy until its existing settlement completes. */
	stop(): SettledPrompt[] {
		if (!this.running || (this.lifecycle === 'stopping' && !this.prompts.size)) return []
		this.stopAsked = true
		this.lifecycle = 'stopping'
		if (!this.release) this.markRows('parked')
		const settled = this.closePrompts('stop')
		this.changed()
		return settled
	}

	engineClosed(): SettledPrompt[] {
		if (this.lifecycle === 'lost') return []
		this.lostRunUnsettled = this.running
		this.lifecycle = 'lost'
		this.markRows('unverified')
		// Nobody is left to hear an answer, a thread's question included.
		const settled = this.closePrompts('engine', true)
		this.changed()
		return settled
	}

	restartLoaded(): boolean {
		if (this.lifecycle !== 'lost' || this.lostRunUnsettled || this.admission) return false
		this.lifecycle = 'idle'
		this.changed()
		return true
	}

	private markRows(state: 'parked' | 'unverified'): boolean {
		this.wanted = undefined
		let changed = false
		for (const row of this.waiting) {
			if (row.state === 'unverified' || row.state === state) continue
			row.state = state
			changed = true
		}
		return changed
	}

	setSendNowRelease(release: boolean, id?: string): void {
		this.release = release ? { ...(id === undefined ? {} : { id }) } : undefined
	}

	/** What waits stays until the person runs it: a reply ended without releasing it. */
	park(): void {
		if (this.markRows('parked')) this.changed()
	}

	/** A message that did not reach the engine, and has no place in the box, waits for the person. */
	holdBack(item: PendingMessage): void {
		if (this.waiting.some((row) => row.id === item.id)) return
		this.waiting.unshift({ ...item, state: item.uncertainLiveInput ? 'unverified' : 'parked' })
		this.changed()
	}

	/** The person releases the parked messages, under the mode and model chosen now. */
	resume(
		permissionMode: NonNullable<DesktopSendOptions['permissionMode']>,
		route?: MessageRoute,
	): void {
		let changed = false
		for (const row of this.waiting) {
			if (row.state === 'waiting' || blocked(row)) continue
			row.state = 'waiting'
			row.options = { ...resolveComposerSendOptions(row.options), permissionMode }
			if (route) row.route = route
			changed = true
		}
		if (changed) this.changed()
	}

	/** A stop of all computer use: nothing that waits starts from this turn, also once its reply has ended.
	 * The reply itself is stopped separately. */
	halt(): void {
		this.haltCount++
		this.release = undefined
		if (this.lifecycle !== 'idle') this.stopAsked = true
		this.park()
	}

	markTakingIn(rows: readonly Readonly<PendingMessage>[], taking: boolean): void {
		for (const { id } of rows) {
			if (taking) this.handingOff.add(id)
			else this.handingOff.delete(id)
		}
	}

	enqueue(item: PendingMessage): boolean {
		if (this.waiting.some((row) => row.id === item.id) || this.receipts.has(item.id)) return false
		const stopped = this.lifecycle === 'stopping' && !this.release
		this.waiting.push({ ...item, state: stopped ? 'parked' : 'waiting' })
		this.changed()
		return true
	}

	/** Messages kept from an earlier run of the app. All of them wait for the person. */
	restore(messages: readonly PendingMessage[]): void {
		for (const item of messages) {
			if (this.waiting.some((row) => row.id === item.id)) continue
			this.waiting.push({ ...item, state: item.uncertainLiveInput ? 'unverified' : 'parked' })
		}
	}

	editQueued(id: string, text: string, keepCommand = false): boolean {
		const row = this.waiting.find((item) => item.id === id)
		if (!row || blocked(row)) return false
		// A command was asked for by its name: rewritten text keeps it only when the editor saw that
		// name stay the person's own, and another name never inherits it.
		if (text !== row.prompt && (!keepCommand || commandHead(text) !== commandHead(row.prompt)))
			row.command = undefined
		if (row.pasted) row.pasted = movedPastes(row.pasted, row.prompt, text)
		// Rewritten, the words are the person's: they are not drawn as the watch's news.
		if (text !== row.prompt) {
			row.watched = undefined
			row.notice = undefined
		}
		row.prompt = text
		this.changed()
		return true
	}

	/** New words and pasted ranges for the waiting messages `rewrite` answers for. */
	rewriteQueued(
		rewrite: (
			row: Readonly<QueueRow>,
		) => { prompt: string; pasted?: { start: number; end: number }[] } | undefined,
	): void {
		let changed = false
		for (const row of this.waiting) {
			const next = rewrite(row)
			if (!next) continue
			row.prompt = next.prompt
			if (next.pasted) row.pasted = next.pasted
			changed = true
		}
		if (changed) this.changed()
	}

	/** What waits to replace `messageId` waits as a message of its own instead. */
	dropReplacement(messageId: string): void {
		let changed = false
		for (const row of this.waiting) {
			if (row.replaces !== messageId) continue
			row.replaces = undefined
			changed = true
		}
		if (changed) this.changed()
	}

	/**
	 * Puts a waiting message before another, or last with `null`: the order they are used in.
	 * False when either has left the queue or nothing would change.
	 */
	moveQueued(id: string, before: string | null): boolean {
		const from = this.waiting.findIndex((row) => row.id === id)
		if (from < 0 || before === id) return false
		if (before !== null && !this.waiting.some((row) => row.id === before)) return false
		if (this.waiting[from + 1]?.id === (before ?? undefined)) return false
		const [row] = this.waiting.splice(from, 1) as [QueueRow]
		const to =
			before === null ? this.waiting.length : this.waiting.findIndex((other) => other.id === before)
		this.waiting.splice(to, 0, row)
		this.changed()
		return true
	}

	removeQueued(index: number): PendingMessage | undefined {
		if (index < 0) return undefined
		const [row] = this.waiting.splice(index, 1)
		if (row) this.changed()
		return row
	}

	/**
	 * While a waiting message is being edited, nothing that waits starts by itself. True when another
	 * window still had an editor open, on words this one never saw: those wait for a new press.
	 */
	holdEdit(id: string, owner: string): boolean {
		const other = this.edited?.owner === owner ? undefined : this.edited?.id
		const dropped = other !== undefined && this.dropEdit(other)
		this.edited = { id, owner }
		return dropped
	}

	sendWhenReleased(id: string): void {
		this.wanted = id
	}

	takeWanted(): string | undefined {
		const id = this.wanted
		this.wanted = undefined
		return id
	}

	/** Ends the hold on `id`, or whatever `owner`'s window held; returns which message it was. */
	releaseEdit(owner: string, id?: string): string | undefined {
		if (this.edited?.owner !== owner || (id !== undefined && this.edited.id !== id))
			return undefined
		const held = this.edited.id
		this.edited = undefined
		return held
	}

	editing(id: string): boolean {
		return this.edited?.id === id
	}

	/** What was asked for earlier may not send this row: it is open in an editor, or that was dropped. */
	held(id: string): boolean {
		return this.edited?.id === id || this.dropped.has(id)
	}

	/** New words that were never saved: the message and what is behind it wait for a new press. */
	dropEdit(id: string): boolean {
		if (!this.waiting.some((row) => row.id === id)) return false
		this.dropped.add(id)
		this.wanted = undefined
		this.parkDropped()
		return true
	}

	/** Parks from the first dropped edit on; what is ahead of it goes on. */
	parkDropped(): void {
		const from = this.waiting.findIndex((row) => this.dropped.has(row.id))
		if (from < 0) return
		for (const row of this.waiting.slice(from)) if (row.state !== 'unverified') row.state = 'parked'
		this.changed()
	}

	/** A press on Send now or Resume: it may send what was held back before it was made. */
	pressed(id?: string): void {
		if (id === undefined) this.dropped.clear()
		else this.dropped.delete(id)
	}

	/**
	 * The message that starts next: the one named, or else the oldest that is not parked. One that
	 * cannot be sent as it is never starts. `departing` hears of it while it is still in the queue.
	 */
	takeNextQueued(id?: string, departing?: (row: QueueRow) => void): QueueRow | undefined {
		if (this.running || this.admission) return undefined
		// Its old words must not go while the person is rewriting them, also when it is named, nor
		// anything behind it first.
		const held = this.waiting.find((row) => row.id === this.edited?.id)
		if (held && (id === undefined || id === held.id)) return undefined
		if (id !== undefined && this.dropped.has(id)) return undefined
		const index = this.waiting.findIndex((row) =>
			id === undefined ? row.state === 'waiting' && !blocked(row) : row.id === id,
		)
		const found = this.waiting[index]
		if (!found || blocked(found)) return undefined
		departing?.(found)
		return this.removeQueued(index) as QueueRow | undefined
	}

	setQueuedPermissionMode(mode: NonNullable<DesktopSendOptions['permissionMode']>): void {
		if (!this.waiting.length) return
		for (const row of this.waiting)
			row.options = { ...resolveComposerSendOptions(row.options), permissionMode: mode }
		this.changed()
	}

	steerId(attempt: SteerAttempt, mintId: () => string): string {
		const previous = this.steerAttempt
		const id =
			previous &&
			previous.client === attempt.client &&
			previous.runtimeId === attempt.runtimeId &&
			previous.executionRevision === attempt.executionRevision &&
			previous.scopeId === attempt.scopeId &&
			previous.draftRevision === attempt.draftRevision &&
			previous.prompt === attempt.prompt
				? previous.id
				: mintId()
		this.steerAttempt = { ...attempt, id }
		return id
	}

	clearSteerAttempt(): void {
		this.steerAttempt = undefined
	}

	admitSteer(receipt: LiveInputReceipt, queuedId?: string): boolean {
		if (!this.running) return false
		const existing = this.receipts.get(receipt.id)
		if (existing && existing !== receipt) return false
		const index = queuedId === undefined ? -1 : this.waiting.findIndex((row) => row.id === queuedId)
		const queued = index < 0 ? undefined : this.waiting.splice(index, 1)[0]
		if (queued) {
			receipt.createdAt = queued.createdAt
			receipt.route = queued.route ?? receipt.route
			// Also those already handed over from ahead of it, so both come back in the order written.
			receipt.predecessors = [
				...[...this.receipts.values()].flatMap((other) =>
					other.row && !other.predecessors?.includes(queued.id) ? [other.row.id] : [],
				),
				...this.waiting.slice(0, index).map((row) => row.id),
			]
			receipt.row = queued
		}
		if (existing && !queued) return true
		this.receipts.set(receipt.id, receipt)
		this.changed()
		return true
	}

	confirmReceipt(receipt: Readonly<LiveInputReceipt>, status: LiveInputReceipt['status']): boolean {
		const held = this.receipts.get(receipt.id)
		if (!held || held !== receipt || (held.status === status && !held.unknown)) return false
		held.unknown = false
		held.status = status
		this.changed()
		return true
	}

	removeReceipt(id: string): void {
		if (this.receipts.delete(id)) this.changed()
	}

	clearReceipts(): void {
		if (!this.receipts.size) return
		this.receipts.clear()
		this.changed()
	}

	requeueSteer(
		receipt: Readonly<LiveInputReceipt>,
		uncertain: boolean,
		route?: MessageRoute,
	): boolean {
		if (this.receipts.get(receipt.id) !== receipt || receipt.status === 'delivered') return false
		const predecessors = new Set(receipt.predecessors)
		let insertAt = 0
		for (const [index, queued] of this.waiting.entries())
			if (predecessors.has(queued.id)) insertAt = index + 1
		this.receipts.delete(receipt.id)
		const written = receipt.route ?? route
		this.waiting.splice(insertAt, 0, {
			...(receipt.row ?? {
				id: receipt.id,
				createdAt: receipt.createdAt,
				prompt: receipt.prompt,
				files: [],
				draftRevision: receipt.draftRevision,
				options: receipt.options,
				...(receipt.pasted?.length ? { pasted: receipt.pasted } : {}),
			}),
			...(written ? { route: written } : {}),
			...(uncertain ? { uncertainLiveInput: true } : {}),
			state:
				uncertain || this.lifecycle === 'lost'
					? 'unverified'
					: this.lifecycle === 'stopping' && !this.release
						? 'parked'
						: receipt.row?.state === 'parked'
							? 'parked'
							: 'waiting',
		})
		this.changed()
		return true
	}

	openPrompt(
		request: PermissionView,
		wireId: string | number,
		browserApp?: string,
		host?: true,
	): boolean {
		if ((!this.running && !host && !outlivesTurn(request)) || this.prompts.has(request.id))
			return false
		const kind = request.question
			? 'question'
			: request.calls.some(({ name }) => name === 'exit_plan_mode' || name === 'ExitPlanMode')
				? 'plan'
				: request.appRequest || browserApp !== undefined
					? 'consent'
					: 'approval'
		this.prompts.set(request.id, {
			request,
			wireId,
			kind,
			browserApp,
			...(host ? { host } : {}),
			sending: 0,
		})
		this.changed()
		return true
	}

	/** Records an outstanding answer while the engine still owns the question. */
	beginAnswer(id: string): () => void {
		const prompt = this.prompts.get(id)
		if (!prompt) return () => {}
		prompt.sending++
		if (prompt.sending === 1) this.changed()
		return () => {
			if (this.prompts.get(id) !== prompt) return
			prompt.sending--
			if (prompt.sending === 0) this.changed()
		}
	}

	settlePrompt(id: string, by: Settlement): SettledPrompt | undefined {
		const prompt = this.prompts.get(id)
		if (!prompt) return undefined
		this.prompts.delete(id)
		this.changed()
		return { promptId: id, kind: prompt.kind, state: 'settled', by }
	}

	/** Closes the turn's cards. A thread's question stays, unless the engine that asked is gone. */
	private closePrompts(by: Settlement, engineGone = false): SettledPrompt[] {
		const settled: SettledPrompt[] = []
		for (const [promptId, { kind, request }] of this.prompts) {
			if (!engineGone && outlivesTurn(request)) continue
			settled.push({ promptId, kind, state: 'settled', by })
			this.prompts.delete(promptId)
		}
		return settled
	}

	snapshot(): TurnLedgerView {
		return {
			phase: this.phase,
			rows: [
				...this.waiting.map((row) => ({
					id: row.id,
					text: row.prompt,
					files: row.files.map(({ view: { preview: _preview, ...view } }) => view),
					options: row.options ? structuredClone(row.options) : undefined,
					createdAt: row.createdAt,
					delivery: 'queue' as const,
					state: row.state,
				})),
				...Array.from(this.receipts.values(), (receipt) => ({
					id: receipt.id,
					text: receipt.prompt,
					files: [],
					options: receipt.options ? structuredClone(receipt.options) : undefined,
					createdAt: receipt.createdAt,
					delivery: 'steer' as const,
					state:
						receipt.status === 'delivered'
							? ('delivered' as const)
							: this.lifecycle === 'lost'
								? ('unverified' as const)
								: ('delivering' as const),
				})),
			],
			prompts: Array.from(this.prompts, ([promptId, prompt]) => ({
				promptId,
				kind: prompt.kind,
				state: prompt.sending ? 'sending' : 'open',
			})),
		}
	}
}
