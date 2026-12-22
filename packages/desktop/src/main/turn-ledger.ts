import { commandHead } from '../shared/composed-message.js'
import { resolveComposerSendOptions } from '../shared/composer-send-options.js'
import { outlivesTurn } from '../shared/projection.js'
import type {
	DesktopSendOptions,
	PermissionView,
	TurnLedgerView,
	TurnPromptKind,
} from '../shared/protocol.js'
import type { AdmittedAttachment } from './attachments.js'

export interface PendingMessage {
	repeatFailed?: true
	/** A turn the app starts for a workflow run that ended: no message of the person's is drawn for it. */
	wake?: true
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
}

export interface LiveInputReceipt {
	createdAt: number
	id: string
	prompt: string
	scopeId: string
	status: 'pending' | 'delivered'
	unknown?: boolean
	predecessors: string[]
	options?: Omit<DesktopSendOptions, 'attachmentIds'>
	draftRevision: number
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

/** In-memory turn state. The operator supplies engine outcomes and retains the existing delivery policy. */
export class TurnLedger {
	private lifecycle: Lifecycle = 'idle'
	private lostRunUnsettled = false
	private stopAsked = false
	private admission?: symbol
	private releaseQueue = false
	private haltCount = 0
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

	get admitting(): symbol | undefined {
		return this.admission
	}

	get sendNowRelease(): boolean {
		return this.releaseQueue
	}

	/** How often everything here was halted. A step that waited compares it before it starts anything. */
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
		if (this.running) this.stopAsked = true
	}

	submit(): boolean {
		if (this.running || this.lifecycle === 'settling') return false
		this.lifecycle = 'running'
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
		if (stopped) this.markRows('parked')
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
		this.markRows('parked')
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

	private markRows(state: 'parked' | 'unverified'): void {
		for (const row of this.waiting) {
			if (row.state !== 'unverified') row.state = state
		}
	}

	setSendNowRelease(release: boolean): void {
		this.releaseQueue = release
	}

	/** A stop of all computer use: nothing that waits starts from this turn, also once its reply has ended.
	 * The reply itself is stopped separately. */
	halt(): void {
		this.haltCount++
		this.releaseQueue = false
		if (this.lifecycle !== 'idle') this.stopAsked = true
	}

	markTakingIn(rows: readonly Readonly<PendingMessage>[], taking: boolean): void {
		for (const { id } of rows) {
			if (taking) this.handingOff.add(id)
			else this.handingOff.delete(id)
		}
	}

	enqueue(item: PendingMessage): boolean {
		if (this.waiting.some((row) => row.id === item.id) || this.receipts.has(item.id)) return false
		this.waiting.push({ ...item, state: this.lifecycle === 'stopping' ? 'parked' : 'waiting' })
		this.changed()
		return true
	}

	editQueued(id: string, text: string, keepCommand = false): boolean {
		const row = this.waiting.find((item) => item.id === id)
		if (!row || row.uncertainLiveInput) return false
		// A command was asked for by its name: rewritten text keeps it only when the editor saw that
		// name stay the person's own, and another name never inherits it.
		if (text !== row.prompt && (!keepCommand || commandHead(text) !== commandHead(row.prompt)))
			row.command = undefined
		// A paste stays marked only where its words did not move.
		row.pasted = row.pasted?.filter(
			(range) => text.slice(range.start, range.end) === row.prompt.slice(range.start, range.end),
		)
		row.prompt = text
		this.changed()
		return true
	}

	removeQueued(index: number): PendingMessage | undefined {
		if (index < 0) return undefined
		const [row] = this.waiting.splice(index, 1)
		if (row) this.changed()
		return row
	}

	takeNextQueued(): PendingMessage | undefined {
		if (this.running || this.admission || this.waiting[0]?.uncertainLiveInput) return undefined
		return this.removeQueued(0)
	}

	prioritizeQueued(index: number): void {
		if (index <= 0) return
		const [row] = this.waiting.splice(index, 1)
		if (!row) return
		this.waiting.unshift(row)
		this.changed()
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
		if (queued) receipt.createdAt = queued.createdAt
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

	requeueSteer(receipt: Readonly<LiveInputReceipt>, uncertain: boolean): boolean {
		if (this.receipts.get(receipt.id) !== receipt || receipt.status === 'delivered') return false
		const predecessors = new Set(receipt.predecessors)
		let insertAt = 0
		for (const [index, queued] of this.waiting.entries())
			if (predecessors.has(queued.id)) insertAt = index + 1
		this.receipts.delete(receipt.id)
		this.waiting.splice(insertAt, 0, {
			id: receipt.id,
			createdAt: receipt.createdAt,
			prompt: receipt.prompt,
			files: [],
			draftRevision: receipt.draftRevision,
			options: receipt.options,
			...(uncertain ? { uncertainLiveInput: true } : {}),
			state:
				uncertain || this.lifecycle === 'lost'
					? 'unverified'
					: this.lifecycle === 'stopping'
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
