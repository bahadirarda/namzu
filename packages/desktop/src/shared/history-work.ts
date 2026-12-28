import type { HostedSearchSource, ToolCallView, ToolFacts } from '@namzu/sdk'
import { connectorInput } from './connector-call.js'
import { QUESTION_TOOL } from './conversation-status.js'
import { type TurnOutcomeSummary, readOutcomeSummary } from './outcome-protocol.js'
import {
	type JobEnd,
	type ProjectedToolCall,
	type ThreadState,
	type ThreadUsage,
	type TimelineEntry,
	type TurnState,
	isDivider,
	restoreRows,
	withTextParts,
} from './projection.js'
import type { ChatMessage } from './protocol.js'
import { type AskedQuestion, publicAsked, publicFacts, publicSources } from './tool-facts.js'
import { type TurnChoice, readTurnChoice } from './turn-choice-protocol.js'
import { type TurnFailure, readTurnFailure } from './turn-failure.js'
import { type RefusalStep, type TurnRefusal, foldRefusal, readRefusalStep } from './turn-notices.js'

/** Public display metadata from the same owned, strict journal snapshot as its messages. */
export interface HistoryMessageAnchor {
	index: number
	messageId: string
	turnId: string
	order: number
}
export interface HistoryTurn {
	turnId: string
	userMessageId: string
	/** A fresh attempt anchored to an earlier user message. */
	repeated?: true
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'paused' | 'interrupted'
	/** A symbolic runtime classification, never provider/error/guardrail prose. */
	reason?: string
	/** Display text from the saved failure. */
	error?: string
	/** The saved failure's typed cause, when a model provider stopped the reply. */
	failure?: TurnFailure
	/** Recorded runtime duration; not the desktop host's admission clock. */
	durationMs?: number
	startedAt?: number
	endedAt?: number
	/** The model thought before it answered: its text is not kept, but the turn's work line is. */
	thought?: true
	/** What the turn changed and what checked it, from the kernel's record of it. */
	outcome?: TurnOutcomeSummary
	/** Each time a model declined in this turn and what was done then, in order. */
	refusals?: RefusalStep[]
	/** What the turn was asked with; an older engine sends neither. */
	model?: string
	effort?: string
}
export interface HistoryTool {
	outputClipped?: true
	turnId: string
	toolUseId: string
	name: string
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'skipped'
	presentation?: ToolCallView
	/** What the call did, as fields; a command's output text is not kept. */
	facts?: ToolFacts
	/** A shell call's line and description; an older engine sends none. */
	callFacts?: ToolFacts
	/** How a background command ended; an older engine does not say. */
	jobEnd?: JobEnd
	/** The whole content a write asked to put in its file; an older engine sends none. */
	written?: string
	/** Where the sources of a provider's own search are; an older history has none. */
	sources?: readonly HostedSearchSource[]
	/** Stop ended the call while it ran; an older engine does not say. */
	stopped?: true
	/** What a failed search or skill load said; an older engine sends none. */
	failureText?: string
	/** What a connected server's tool was asked; an older engine sends none. */
	input?: Readonly<Record<string, unknown>>
	/** What a question call asked, when it left no record of the answers. */
	asked?: AskedQuestion[]
	attachments?: ProjectedToolCall['attachments']
	durationMs?: number
	detailUnavailable?: true
	hosted?: true
	startedAt?: number
	endedAt?: number
}
/** One place the stored conversation was shortened; an older engine sends none. */
export interface HistoryShortening {
	/** How many of the sent messages stand before it. */
	index: number
	order: number
	tokensBefore: number
	tokensAfter: number
	/** Questions and plans it took out of view with their turns; only what the person decided. */
	decisions?: HistoryTool[]
}
/** One place the stored conversation was rewound; an engine that cannot rewind sends none. */
export interface HistoryRewind {
	/** How many of the sent messages stand before it. */
	index: number
	rewindId: string
	restoresSeq: number
	undone: boolean
	at: number
}
export interface HistoryWorkSnapshot {
	v: 1
	partial: boolean
	messages: HistoryMessageAnchor[]
	turns: HistoryTurn[]
	tools: HistoryTool[]
	/** Question and plan calls older than the ones in `tools`; an older engine sends none. */
	decisions?: HistoryTool[]
	shortenings?: HistoryShortening[]
	rewinds?: HistoryRewind[]
	/** What the person's last message before these rows was asked with. */
	choiceBefore?: TurnChoice
}

const reasons = new Set([
	'end_turn',
	'stop_condition',
	'cancelled',
	'paused',
	'interrupted',
	'error',
	'token_budget',
	'cost_limit',
	'cost_unmeasurable',
	'timeout',
	'max_iterations',
	'plan_rejected',
	'step_refused',
	'structured_output_failed',
	'refused',
	'answer_rejected',
	'input_guardrail',
	'output_guardrail',
])
const bytes = (value: string) => new TextEncoder().encode(value).byteLength
const id = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	bytes(value) <= 512 &&
	[...value].every((char) => char.charCodeAt(0) >= 32)
const count = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const journalTime = (value: unknown) =>
	count(value) && value <= 8_640_000_000_000_000
		? { at: value, source: 'journal' as const }
		: undefined
const record = (value: unknown): value is Record<string, unknown> =>
	Boolean(value && typeof value === 'object' && !Array.isArray(value))

const TASK_WRITES: ReadonlySet<string> = new Set(['task_create', 'task_update', 'todo_write'])

// UTF-16 units: the kernel cuts at 4,000 code points, which can be twice that.
const DECLINED_NOTE_MAX = 4_000
/** A person's No is a closed object holding at most their note. */
function declinedShape(value: unknown): boolean {
	if (value === undefined) return true
	if (!record(value)) return false
	return (
		value.note === undefined ||
		(typeof value.note === 'string' && value.note.length <= DECLINED_NOTE_MAX * 2)
	)
}
function declinedCopy(value: unknown): { note?: string } {
	const note = record(value) ? value.note : undefined
	return typeof note === 'string' && note ? { note } : {}
}

/**
 * The plain-words label for a tool whose name is known, so a saved row never reads "Used todo
 * write". Mirrors the SDK's saved-view name map (`engineSavedView`); both tests pin the same table.
 */
const knownActionLabels: ReadonlyArray<readonly [ReadonlySet<string>, string]> = [
	[
		new Set([
			'todowrite',
			'todo_write',
			'update_plan',
			'taskcreate',
			'taskupdate',
			'tasklist',
			'taskget',
		]),
		'Updated tasks',
	],
	[new Set(['task', 'agent', 'spawnagent', 'spawn_agent']), 'Ran agent'],
	[new Set(['wait', 'wait_agent', 'waitagent']), 'Waited for agent'],
	[
		new Set([
			'close_agent',
			'closeagent',
			'interrupt_agent',
			'interruptagent',
			'kill_agent',
			'killagent',
		]),
		'Stopped agent',
	],
]

export function knownActionLabel(name: string): string | undefined {
	const last =
		name
			.split(/[:.]|__/)
			.filter(Boolean)
			.pop() ?? name
	const key = last.toLowerCase()
	return knownActionLabels.find(([names]) => names.has(key))?.[1]
}

/** A saved row's words: the program tool is Namzu's own, so no engine's name map holds it. */
function savedActionLabel(name: string): string | undefined {
	return name === 'run_code' ? 'Ran code' : knownActionLabel(name)
}

/** `engine:Name`, `server.tool` and camelCase all read as plain words in a row. */
export function humanToolName(name: string): string {
	const last =
		name
			.split(/[:.]|__/)
			.filter(Boolean)
			.pop() ?? name
	return (
		last
			.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
			.replace(/[_-]+/g, ' ')
			.trim()
			.toLowerCase() || 'tool'
	)
}

/** Copy only this closed public view; a journal extension must not leak extra fields. */
function publicView(value: unknown): ToolCallView | undefined {
	if (!record(value)) return undefined
	const optional = (key: string) => value[key] === undefined || typeof value[key] === 'string'
	let view: ToolCallView
	if (
		value.kind === 'generic' &&
		typeof value.label === 'string' &&
		(value.presentation === undefined || value.presentation === 'activity') &&
		(value.activity === undefined || value.activity === 'exploration') &&
		(value.visibility === undefined || value.visibility === 'hidden') &&
		(value.outcome === undefined || value.outcome === 'cancelled') &&
		declinedShape(value.declined)
	) {
		view = {
			kind: 'generic',
			label: value.label,
			...(value.presentation === 'activity' ? { presentation: 'activity' } : {}),
			...(value.activity === 'exploration' ? { activity: 'exploration' } : {}),
			...(value.visibility === 'hidden' ? { visibility: 'hidden' } : {}),
			...(value.outcome === 'cancelled' ? { outcome: 'cancelled' } : {}),
			...(value.declined === undefined ? {} : { declined: declinedCopy(value.declined) }),
		}
	} else if (
		value.kind === 'diff' &&
		typeof value.before === 'string' &&
		typeof value.after === 'string' &&
		optional('path') &&
		optional('label')
	) {
		view = {
			kind: 'diff',
			before: value.before,
			after: value.after,
			...(typeof value.path === 'string' ? { path: value.path } : {}),
			...(typeof value.label === 'string' ? { label: value.label } : {}),
		}
	} else if (value.kind === 'terminal' && typeof value.output === 'string' && optional('command')) {
		view = {
			kind: 'terminal',
			output: value.output,
			...(typeof value.command === 'string' ? { command: value.command } : {}),
		}
	} else return undefined
	return bytes(JSON.stringify(view)) <= 32 * 1024 ? view : undefined
}

export const unfinishedReply = 'This reply could not finish.'

function readRewinds(value: unknown, rows: number): HistoryRewind[] {
	if (!Array.isArray(value) || value.length > 100) return []
	return value.filter(
		(item): item is HistoryRewind =>
			record(item) &&
			count(item.index) &&
			item.index <= rows &&
			typeof item.rewindId === 'string' &&
			item.rewindId.length > 0 &&
			count(item.restoresSeq) &&
			typeof item.undone === 'boolean' &&
			count(item.at),
	)
}

/** The shortenings that read; a damaged one is left out rather than put somewhere. */
function readShortenings(value: unknown, rows: number): HistoryShortening[] {
	if (!Array.isArray(value) || value.length > 100) return []
	return value
		.filter(
			(item): item is HistoryShortening =>
				record(item) &&
				count(item.index) &&
				item.index <= rows &&
				count(item.order) &&
				count(item.tokensBefore) &&
				count(item.tokensAfter),
		)
		.sort((a, b) => a.order - b.order)
}

/**
 * Restore display receipts only. Live projections win; no permission, retry,
 * reasoning body or execution authority is recovered from this snapshot.
 */
/** A saved job end as the row keeps it; anything else says nothing. */
function readJobEnd(value: unknown): { jobEnd?: JobEnd } {
	if (!record(value) || (value.status !== 'exited' && value.status !== 'killed')) return {}
	const { status, exitCode, exitNote, stopReason } = value
	return {
		jobEnd: {
			status,
			...(typeof exitCode === 'number' && Number.isSafeInteger(exitCode) ? { exitCode } : {}),
			...(typeof exitNote === 'string' && exitNote.length <= 512 ? { exitNote } : {}),
			...(stopReason === 'expired' || stopReason === 'too_much_output' || stopReason === 'stopped'
				? { stopReason }
				: {}),
		},
	}
}

export function restoreHistoryWork(
	thread: ThreadState,
	rows: ChatMessage[],
	work?: HistoryWorkSnapshot,
): ThreadState {
	if (thread.running) return thread
	// A stopped partial reply is the same completed, cancelled message the live projection keeps.
	const messages = rows.map((message): ChatMessage => {
		const { stopReason, ...rest } = message
		if (message.cutOff && message.role === 'assistant') return { ...rest, status: 'completed' }
		return stopReason === 'cancelled' && message.role === 'assistant'
			? { ...rest, status: 'completed', stopReason }
			: rest
	})
	// A hidden starter holds a place for its turn's work; it is neither shown nor kept as a message.
	const visible = messages.filter((message) => message.hidden !== true)
	// Placed by the rows as they were sent; a reply's text parts are spread out last.
	const restored = restoreRows(thread, visible)
	if (
		!work ||
		work.v !== 1 ||
		typeof work.partial !== 'boolean' ||
		!Array.isArray(work.messages) ||
		!Array.isArray(work.turns) ||
		!Array.isArray(work.tools) ||
		work.messages.length > 200 ||
		work.turns.length > 200 ||
		work.tools.length > 100
	)
		return withTextParts(restored)
	const turns = new Map<string, HistoryTurn>()
	for (const turn of work.turns) {
		if (
			!record(turn) ||
			!id(turn.turnId) ||
			!id(turn.userMessageId) ||
			(turn.repeated !== undefined && turn.repeated !== true) ||
			(turn.thought !== undefined && turn.thought !== true) ||
			!count(turn.order) ||
			!['completed', 'failed', 'cancelled', 'paused', 'interrupted'].includes(turn.status) ||
			turns.has(turn.turnId)
		)
			return withTextParts(restored)
		turns.set(turn.turnId, turn)
	}
	const anchors = new Map<number, HistoryMessageAnchor>()
	const messageIds = new Set<string>()
	for (const anchor of work.messages) {
		if (
			!record(anchor) ||
			!count(anchor.index) ||
			!messages[anchor.index] ||
			!count(anchor.order) ||
			!id(anchor.messageId) ||
			!id(anchor.turnId) ||
			!turns.has(anchor.turnId) ||
			anchors.has(anchor.index) ||
			messageIds.has(anchor.messageId)
		)
			return withTextParts(restored)
		anchors.set(anchor.index, anchor)
		messageIds.add(anchor.messageId)
	}
	for (const turn of turns.values()) {
		const prompt = [...anchors.values()].find((anchor) => anchor.messageId === turn.userMessageId)
		const own = [...anchors.values()]
			.filter((anchor) => anchor.turnId === turn.turnId)
			.sort((a, b) => a.index - b.index)
		if (
			!prompt ||
			messages[prompt.index]?.role !== 'user' ||
			(turn.repeated
				? prompt.turnId === turn.turnId ||
					prompt.order >= turn.order ||
					!own[0] ||
					prompt.index >= own[0].index
				: prompt.turnId !== turn.turnId || own[0] !== prompt) ||
			own.some(
				(anchor, index) =>
					anchor.order <= turn.order ||
					(index > 0 && anchor.order <= (own[index - 1]?.order ?? Number.POSITIVE_INFINITY)),
			)
		)
			return withTextParts(restored)
		if (
			own.some(
				(anchor, index) =>
					index > 0 &&
					[...anchors.values()].some(
						(other) =>
							other.index > (own[index - 1]?.index ?? Number.POSITIVE_INFINITY) &&
							other.index < anchor.index &&
							other.turnId !== turn.turnId,
					),
			)
		)
			return withTextParts(restored)
		if (
			own.some((anchor, index) => {
				const previous = own[index - 1]
				return (
					previous &&
					messages.some(
						(message, rowIndex) =>
							rowIndex > previous.index &&
							rowIndex < anchor.index &&
							message.role === 'user' &&
							anchors.get(rowIndex)?.turnId !== turn.turnId,
					)
				)
			})
		)
			return withTextParts(restored)
	}
	let nextTurn = 0
	let currentTurn = 0
	const numbered = new Map<string, number>()
	const shownAt = new Map<number, number>()
	for (const [index, message] of messages.entries())
		if (message.hidden !== true) shownAt.set(index, shownAt.size)
	const wakeTurns = new Set<string>()
	const timeline: (TimelineEntry | undefined)[] = messages.map((message, index) => {
		const anchor = anchors.get(index)
		if (anchor) {
			let turn = numbered.get(anchor.turnId)
			if (turn === undefined) {
				turn = ++nextTurn
				numbered.set(anchor.turnId, turn)
			}
			currentTurn = turn
			if (message.hidden === true) wakeTurns.add(anchor.turnId)
		} else if (message.role === 'user') currentTurn = ++nextTurn
		const shown = shownAt.get(index)
		return shown === undefined ? undefined : { kind: 'message', index: shown, turn: currentTurn }
	})
	const toolEntries = new Map<number, TimelineEntry[]>()
	const orders = new Map<string, number>()
	const tools: ThreadState['tools'] = {}
	let viewBytes = 0
	// Counted apart, so the arguments of a call never cost another row its result.
	let inputBytes = 0
	// And the changed rows of its edits, so a large change never costs another row its view.
	let changeBytes = 0
	const asked: NonNullable<ThreadState['asked']> = {}
	// And the files its writes can give back whole. The latest come first, so it is the oldest of a
	// long conversation that go without.
	const writable = new Set<HistoryTool>()
	let writtenBytes = 0
	for (const tool of work.tools
		.filter((tool) => record(tool) && typeof tool.written === 'string' && count(tool.order))
		.sort((a, b) => b.order - a.order)) {
		const size = bytes(tool.written as string)
		if (writtenBytes + size > 256 * 1024) continue
		writtenBytes += size
		writable.add(tool)
	}
	/** Whether a saved call has the shape of one. */
	const readable = (tool: HistoryTool) =>
		record(tool) &&
		id(tool.turnId) &&
		id(tool.toolUseId) &&
		id(tool.name) &&
		Boolean(tool.name.trim()) &&
		bytes(tool.name) <= 512 &&
		count(tool.order) &&
		['completed', 'failed', 'cancelled', 'interrupted', 'skipped'].includes(tool.status) &&
		(tool.hosted === undefined || tool.hosted === true)
	/** One saved call as the row a live one would have been, kept under `key`. */
	const keep = (tool: HistoryTool, key: string) => {
		// A provider's own search keeps what it asked even when it was cut off: that is its row.
		let view =
			tool.status === 'skipped' || (tool.status === 'interrupted' && !tool.hosted)
				? undefined
				: publicView(tool.presentation)
		if (view?.kind === 'generic' && view.outcome === 'cancelled' && tool.status !== 'cancelled')
			view = undefined
		if (tool.status === 'cancelled' && !(view?.kind === 'generic' && view.outcome === 'cancelled'))
			view = undefined
		if (view?.kind === 'generic' && view.declined && tool.status !== 'failed') view = undefined
		if (view) {
			const size = bytes(JSON.stringify(view))
			if (viewBytes + size > 128 * 1024) view = undefined
			else viewBytes += size
		}
		const unsaved = !view
		// A skill load saved before labels were kept still says what it was asked for.
		const skill =
			tool.name === 'skill' && record(tool.input) && typeof tool.input.name === 'string'
				? tool.input.name
				: undefined
		let facts = tool.status === 'skipped' ? undefined : publicFacts(tool.facts)
		if (facts?.kind === 'edit' || facts?.kind === 'write') {
			const size = bytes(
				JSON.stringify([facts.hunks ?? [], facts.kind === 'edit' ? (facts.cell ?? null) : null]),
			)
			if (changeBytes + size > 512 * 1024) {
				const { hunks: _, ...rest } = facts
				facts = rest.kind === 'edit' ? { ...rest, cell: undefined } : rest
			} else changeBytes += size
		}
		if (facts?.kind === 'memory') {
			const size = bytes(facts.note)
			if (changeBytes + size > 512 * 1024) facts = undefined
			else changeBytes += size
		}
		// What a connected server's tool, or a tool that does not exist, was asked.
		let input =
			(facts?.kind === 'failure' && facts.reason === 'unknown_tool') || tool.name === 'skill'
				? record(tool.input)
					? tool.input
					: undefined
				: connectorInput(tool.name, tool.input)
		if (input) {
			const size = bytes(JSON.stringify(input))
			if (size > 64 * 1024 || inputBytes + size > 128 * 1024) input = undefined
			else inputBytes += size
		}
		const written = writable.has(tool) ? tool.written : undefined
		if (!view)
			view = {
				kind: 'generic',
				label: skill
					? `Read skill ${skill}`
					: tool.hosted && (tool.name === 'Web search' || tool.name === 'Web fetch')
						? tool.name
						: // The saved words are past ones: only a finished call may read them.
							((tool.status === 'completed' ? savedActionLabel(tool.name) : undefined) ??
							`${tool.status === 'skipped' ? 'Skipped' : tool.status === 'completed' ? 'Used' : 'Using'} ${humanToolName(tool.name)}`),
				presentation: 'activity',
				...(tool.status === 'cancelled' ? { outcome: 'cancelled' } : {}),
			}
		const call = tool.status === 'skipped' ? undefined : publicFacts(tool.callFacts)
		// Saved output is kept when no result fields are: the call's fields would replace it. A
		// command Stop ended keeps them beside its output, so it is headed as it was.
		const savedOutput = view.kind === 'terminal' && Boolean(view.output.trim())
		const refused =
			facts?.kind === 'failure' &&
			(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
		// A failed search or skill load: its saved words name it, and what it said is what opens.
		let failed: { said: string; named: ToolCallView } | undefined
		if (
			tool.status === 'failed' &&
			typeof tool.failureText === 'string' &&
			tool.failureText.length <= 4_000 &&
			tool.failureText.trim() &&
			view.kind === 'generic' &&
			!view.declined &&
			(!unsaved || skill)
		) {
			failed = { said: tool.failureText, named: view }
			view = { kind: 'terminal', output: failed.said }
		}
		const callView: ToolCallView | undefined = failed
			? failed.named
			: call?.kind === 'command' &&
					call.command &&
					(facts || !savedOutput || (tool.stopped === true && tool.status === 'failed'))
				? {
						kind: 'generic',
						label: call.command.split('\n')[0] ?? '',
						facts: call,
					}
				: // A refused call's saved words are what it was about: its row is named from them.
					refused && !unsaved && view.kind === 'generic'
					? view
					: undefined
		const questions = publicAsked(tool.asked)
		if (questions) asked[key] = questions
		// A question's or a plan's row is named from its tool and its fields, not from a saved label.
		const named = tool.name === QUESTION_TOOL || tool.name === 'exit_plan_mode'
		tools[key] = {
			kind: 'tool_call',
			toolCallId: tool.toolUseId,
			// A task write keeps its name: its receipt is empty on purpose, and the name is what folds
			// it into the plan.
			title:
				!named && !TASK_WRITES.has(tool.name) && view.kind === 'generic' && !view.label.trim()
					? 'Saved action'
					: tool.name,
			...(tool.status === 'skipped' ? { historicalStatus: 'skipped' as const } : {}),
			status:
				tool.status === 'interrupted'
					? 'pending'
					: tool.status === 'failed' || tool.status === 'cancelled'
						? 'failed'
						: 'completed',
			view,
			...(callView ? { callView } : {}),
			...(facts ? { facts } : {}),
			...(facts?.kind === 'command' && facts.background ? readJobEnd(tool.jobEnd) : {}),
			...(input ? { input } : {}),
			...(written === undefined ? {} : { written }),
			...(tool.hosted && tool.status === 'completed' && publicSources(tool.sources)
				? { sources: publicSources(tool.sources) }
				: {}),
			// Stop ended it while it ran: the row reads as it did live, not as a failure.
			...(tool.stopped === true && tool.status === 'failed'
				? { stoppedWhileRunning: true as const }
				: {}),
			...(facts?.kind === 'command' || (callView && !facts && !savedOutput && !failed)
				? { outputNotKept: true as const }
				: {}),
			...(Array.isArray(tool.attachments) && tool.attachments.length
				? { attachments: tool.attachments.slice(0, 4) }
				: {}),
			...(tool.outputClipped === true ? { outputClipped: true as const } : {}),
			...(unsaved ? { detailUnavailable: true as const } : {}),
			...(count(tool.durationMs) ? { durationMs: tool.durationMs } : {}),
			...(journalTime(tool.startedAt) ? { startedTime: journalTime(tool.startedAt) } : {}),
			...(journalTime(tool.endedAt) ? { endedTime: journalTime(tool.endedAt) } : {}),
		}
	}
	const decisions =
		Array.isArray(work.decisions) && work.decisions.length <= 50 ? work.decisions : []
	for (const tool of [...decisions, ...work.tools]
		.filter((tool) => record(tool) && count(tool.order))
		.sort((a, b) => a.order - b.order)) {
		if (!readable(tool)) continue
		const turn = numbered.get(tool.turnId)
		const savedTurn = turns.get(tool.turnId)
		if (turn === undefined || !savedTurn || tool.order <= savedTurn.order) continue
		const key = `${turn}:${tool.toolUseId}`
		if (tools[key]) return withTextParts(restored)
		keep(tool, key)
		const own = [...anchors.values()]
			.filter((anchor) => anchor.turnId === tool.turnId)
			.sort((a, b) => a.index - b.index)
		const later = own.find((anchor) => anchor.order > tool.order)
		const position = later?.index ?? Math.max(...own.map((anchor) => anchor.index)) + 1
		const entries = toolEntries.get(position) ?? []
		entries.push({ kind: 'tool', id: key, turn })
		orders.set(key, tool.order)
		toolEntries.set(position, entries)
	}
	// A turn that thought keeps its work line after a relaunch: a thought with no text stands where
	// the turn's first row is, so the line it had live is drawn for it too.
	const reasoning: ThreadState['reasoning'] = {}
	for (const [turnId, turn] of numbered) {
		const saved = turns.get(turnId)
		if (!saved?.thought) continue
		const own = [...anchors.values()]
			.filter((anchor) => anchor.turnId === turnId)
			.sort((a, b) => a.index - b.index)
		const first = own[0]
		if (!first) continue
		const key = `${turn}:thought`
		reasoning[key] = { text: '', status: 'completed', turn, kept: true }
		const entries = toolEntries.get(first.index + 1) ?? []
		entries.unshift({ kind: 'reasoning', id: key, turn })
		toolEntries.set(first.index + 1, entries)
	}
	for (const saved of readShortenings(work.shortenings, messages.length)) {
		const entries = toolEntries.get(saved.index) ?? []
		const after = entries.findIndex(
			(entry) => entry.kind === 'tool' && (orders.get(entry.id) ?? 0) > saved.order,
		)
		// What the person decided before this, where the turn it was asked in is no longer shown. It
		// stands above the line as a turn of its own, numbered below every turn a message can open.
		// Where the line falls inside a turn that is still shown, it and what it kept stay in that
		// turn: a turn of their own there would be drawn below the whole of it.
		const around = timeline[saved.index - 1]?.turn
		const inside = around !== undefined && around === timeline[saved.index]?.turn
		const turn = -(saved.order + 1)
		const kept: TimelineEntry[] = (
			Array.isArray(saved.decisions) ? saved.decisions.slice(0, 50) : []
		).flatMap((tool): TimelineEntry[] => {
			if (!readable(tool) || (tool.name !== QUESTION_TOOL && tool.name !== 'exit_plan_mode'))
				return []
			// A provider may reuse a call id in another turn: the turn it was made in is part of
			// the receipt's name.
			const key = `${turn}:${tool.turnId}:${tool.toolUseId}`
			if (tools[key]) return []
			keep(tool, key)
			return [{ kind: 'tool', id: key, turn: inside ? around : turn }]
		})
		entries.splice(after < 0 ? entries.length : after, 0, ...kept, {
			kind: 'shortened',
			id: `saved:${saved.order}`,
			turn: 0,
			tokensBefore: saved.tokensBefore,
			tokensAfter: saved.tokensAfter,
		})
		toolEntries.set(saved.index, entries)
	}
	for (const saved of readRewinds(work.rewinds, messages.length)) {
		const entries = toolEntries.get(saved.index) ?? []
		entries.push({
			kind: 'rewind',
			id: `rewound:${saved.rewindId}`,
			turn: 0,
			state: saved.undone ? 'forward' : 'back',
			rewindId: saved.rewindId,
			restoresSeq: saved.restoresSeq,
			at: saved.at,
		})
		toolEntries.set(saved.index, entries)
	}
	const ordered: TimelineEntry[] = []
	for (let index = 0; index <= timeline.length; index++) {
		ordered.push(...(toolEntries.get(index) ?? []))
		const entry = timeline[index]
		if (entry) ordered.push(entry)
	}
	// A line belongs to the turn it follows, or to the first one when nothing is before it.
	for (const [index, entry] of ordered.entries())
		if (isDivider(entry))
			entry.turn =
				ordered[index - 1]?.turn ?? ordered.find((other) => !isDivider(other))?.turn ?? currentTurn
	const turnStates: Record<number, TurnState> = {}
	for (const [turnId, turn] of numbered) {
		const saved = turns.get(turnId)
		if (!saved) continue
		const reason =
			saved.status === 'failed'
				? saved.reason === 'abandoned'
					? 'abandoned'
					: 'error'
				: saved.status === 'cancelled'
					? 'cancelled'
					: saved.status === 'paused'
						? 'paused'
						: saved.status === 'interrupted'
							? 'interrupted'
							: saved.reason && reasons.has(saved.reason)
								? saved.reason
								: undefined
		let refusal: TurnRefusal | undefined
		for (const value of Array.isArray(saved.refusals) ? saved.refusals : []) {
			const step = readRefusalStep(value)
			if (step) refusal = foldRefusal(refusal, step)
		}
		const outcome = readOutcomeSummary(saved.outcome)
		const choice = readTurnChoice(saved)
		const error =
			(saved.status === 'failed' || saved.status === 'paused') && typeof saved.error === 'string'
				? saved.error.slice(0, 4000).trim()
				: undefined
		const failure =
			saved.status === 'failed' || saved.status === 'paused'
				? readTurnFailure(saved.failure)
				: undefined
		turnStates[turn] = {
			turnId,
			...(reason ? { stopReason: reason, reason } : {}),
			...(error || saved.status === 'failed' ? { error: error || unfinishedReply } : {}),
			...(failure ? { failure } : {}),
			...(outcome ? { outcome } : {}),
			...(refusal ? { refusal } : {}),
			...(choice ? { choice } : {}),
			...(wakeTurns.has(turnId) ? { wake: true as const } : {}),
			...(count(saved.durationMs) ? { recordedDurationMs: saved.durationMs } : {}),
			...(journalTime(saved.startedAt) ? { startedTime: journalTime(saved.startedAt) } : {}),
			...(journalTime(saved.endedAt) ? { endedTime: journalTime(saved.endedAt) } : {}),
		}
	}
	const last = turnStates[currentTurn]
	return withTextParts({
		...restored,
		timeline: ordered,
		turn: currentTurn,
		turns: turnStates,
		reasoning,
		tools,
		...(Object.keys(asked).length ? { asked } : {}),
		permissions: [],
		stopReason: last?.stopReason,
		reason: last?.reason,
		error: last?.reason === 'abandoned' ? undefined : last?.error,
		partial: restored.partial,
		historyWorkPartial: work.partial,
		choiceBefore: readTurnChoice(work.choiceBefore),
	})
}

/**
 * The figure the engine host read back from the conversation's log when it was reopened: what
 * the context ring shows until the next reply brings a live count. A bad shape is no figure.
 */
export function readStoredUsage(value: unknown): ThreadUsage | undefined {
	if (!record(value)) return undefined
	const { contextTokens, contextWindowTokens, measuredBy, sizeOutOfDate, cost, costDescription } =
		value
	if (
		typeof contextTokens !== 'number' ||
		typeof contextWindowTokens !== 'number' ||
		!Number.isFinite(contextTokens) ||
		!Number.isFinite(contextWindowTokens) ||
		contextTokens < 0 ||
		contextWindowTokens <= 0
	)
		return undefined
	return {
		contextTokens,
		contextWindowTokens,
		...(measuredBy === 'provider' || measuredBy === 'estimate' ? { measuredBy } : {}),
		...(sizeOutOfDate === true ? { sizeOutOfDate: true } : {}),
		...(typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? { cost } : {}),
		...(typeof costDescription === 'string' && costDescription.length <= 200
			? { costDescription }
			: {}),
	}
}

/** Seeds the ring from a stored figure; a count the engine already reported this run is kept. */
export function seedStoredUsage(thread: ThreadState, stored: unknown): ThreadState {
	if (thread.usage) return thread
	const usage = readStoredUsage(stored)
	return usage ? { ...thread, usage } : thread
}
