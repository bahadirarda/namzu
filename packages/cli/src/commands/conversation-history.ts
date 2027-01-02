/**
 * The one reader of a saved conversation as the Desktop app shows it: who may read it, and what it
 * holds. The engine answers with it while it runs, and may tell the conversation on screen with it
 * before the rest of the engine is loaded, so nothing here may bring that in.
 */
import { createHash } from 'node:crypto'
import {
	type AcpTurnFailure,
	type AssistantTextPart,
	type Citation,
	EDIT_COMPACTION_STRATEGY,
	type HostedSearchSource,
	type MessageNotice,
	type SessionRecord,
	type ToolCallView,
	type ToolFacts,
	admitSearchSources,
	admitToolFacts,
	admitToolImageReferences,
	asSessionId,
	foldSessionMessages,
	isEntityId,
	readRewindMarks,
	selectAssistantText,
	toAcpTurnFailure,
	toolInputForDisplay,
	writtenContent,
} from '@namzu/sdk'
import { isOperatorShellMessage } from '../context/runtime-message.js'
import { readSessionStart } from '../integrations/sessions/conversation-facts.js'
import { type JobEnd, recordedJobEnds } from '../integrations/sessions/job-ends.js'
import {
	type CliSessionScope,
	conversationLogPath,
	displayTitleOf,
	loadConversationSnapshot,
	openConversationLog,
	openSessionScope,
	standingRecords,
	storedAssistantPhase,
	withdrawnTurns,
} from '../integrations/sessions/store.js'
import {
	historyUsage,
	lastStoredModelKey,
	lastTurnStatus,
	storedContext,
} from '../integrations/sessions/stored-context.js'
import {
	loadWholeConversation,
	withSpilledCopies,
} from '../integrations/sessions/whole-conversation.js'
import { resolveNamzuHome } from '../integrations/state/home.js'
import { isTrustedAtStateRoot } from '../integrations/trust/store.js'
import {
	type ConversationCheckout,
	readCheckoutRecord,
} from '../integrations/worktrees/conversation-checkout.js'
import { palConversationBinding } from '../pals/conversations.js'
import { palPublicAssistantText } from '../pals/public-transcript.js'
import { palAtWorkspace } from '../pals/store.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'
import { pausedWords } from './acp-auto-resume.js'
import { rewindRefusals } from './acp-replace.js'
import type { CliAcpRuntime } from './acp.js'
import { historyAttachmentRefs } from './desktop-attachment-read.js'
import { limitedWindow } from './desktop-context.js'
import { historyCitations } from './desktop-history-citations.js'
import { type SavedTurnOutcome, savedTurnOutcome } from './desktop-outcome-feed.js'
import { savedContextLimits } from './desktop-stored-context.js'
import { choiceBefore, firstRequestChoice } from './desktop-turn-choice.js'
import { readDesktopSavedCost } from './desktop-usage-feed.js'

export function text(params: Record<string, unknown>, key: string, max = 400): string {
	const value = params[key]
	if (typeof value !== 'string' || !value.trim() || value.length > max)
		throw new Error(`Invalid ${key}.`)
	return value
}

export function session(params: Record<string, unknown>): string {
	const value = text(params, 'sessionId')
	if (!isEntityId(value, 'session')) throw new Error('Invalid conversation id.')
	return value
}

/** First recorded public-message boundary, bound to the folded message identity. */
export function recordedMessageTimes(records: readonly SessionRecord[]) {
	const starts = new Map<string, { turnId: string; seq: number; at: number; ambiguous: boolean }>()
	const messages = new Map<
		string,
		{
			turnId: string
			role: 'user' | 'assistant'
			seq: number
			at: number
			ambiguous: boolean
		}
	>()
	for (const record of records) {
		if (record.type !== 'message_started' && record.type !== 'message') continue
		const at = Date.parse(record.ts)
		if (!Number.isFinite(at) || at < 0) continue
		if (record.type === 'message_started') {
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: record.turnId,
				seq: previous?.seq ?? record.seq,
				at: previous?.at ?? at,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.role === 'user' || record.role === 'assistant') {
			const previous = messages.get(record.messageId)
			messages.set(record.messageId, {
				turnId: record.turnId,
				role: record.role,
				seq: previous?.seq ?? record.seq,
				at: previous?.at ?? at,
				ambiguous: Boolean(previous),
			})
		}
	}
	return (messageId: string | undefined, role: 'user' | 'assistant') => {
		if (!historyId(messageId)) return undefined
		const message = messages.get(messageId)
		if (!message || message.ambiguous || message.role !== role) return undefined
		const start = starts.get(messageId)
		return {
			at:
				start && !start.ambiguous && start.turnId === message.turnId && start.seq <= message.seq
					? start.at
					: message.at,
			source: 'journal' as const,
		}
	}
}

/** Only a durable completion for this exact, unchanged Pal reply can hide it. */
function cancelledPalReplies(records: readonly SessionRecord[]): ReadonlyMap<string, string> {
	const messages = new Map<string, { turnId: string; seq: number; ambiguous: boolean }>()
	const completions = new Map<
		string,
		{ turnId: string; seq: number; stopReason: string; content?: string }
	>()
	const replacements = new Map<string, number>()
	for (const record of records) {
		if (record.type === 'message' && record.role === 'assistant') {
			const previous = messages.get(record.messageId)
			messages.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_completed') {
			completions.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				stopReason: record.stopReason,
				...(record.content === undefined ? {} : { content: record.content }),
			})
		} else if (record.type === 'message_replaced') {
			replacements.set(record.targetMessageId, record.seq)
		}
	}
	const cancelled = new Map<string, string>()
	for (const [id, completion] of completions) {
		const message = messages.get(id)
		if (
			completion.stopReason === 'cancelled' &&
			typeof completion.content === 'string' &&
			message &&
			!message.ambiguous &&
			message.turnId === completion.turnId &&
			message.seq < completion.seq &&
			(replacements.get(id) ?? 0) < completion.seq
		)
			cancelled.set(id, completion.content)
	}
	return cancelled
}

interface CancelledReply {
	messageId: string
	turnId: string
	startSeq: number
	seq: number
	content: string
	phase?: 'commentary' | 'final_answer'
	textParts?: AssistantTextPart[]
	/** The sources a whole reply carried, when its `message` was never recorded. */
	citations?: Citation[]
	time?: { at: number; source: 'journal' }
	/** The connection cut it, rather than the person stopping it. */
	cutOff?: true
	/** Its turn went on to write again, as after a message read during the reply. */
	wentOn?: true
}

/**
 * Ordinary conversations: the partial answer of a stopped or cut turn lives only on its
 * `message_completed` record (the SDK commits no `message` for it). Same guards as
 * `cancelledPalReplies`: one start in the same turn before the completion, no committed
 * message, no later replacement. A cut one completed as refused and its turn then paused,
 * or failed, saying what sending again would repeat. A whole reply is in the same place when
 * its turn was closed or its process ended before the `message` record: it was shown, so it
 * stands unless the turn completed. `turnOf`/`seqOf` locate committed rows by turn and seq.
 */
function unfinishedAssistantReplies(records: readonly SessionRecord[]) {
	const committed = new Map<string, { turnId: string; seq: number; ambiguous: boolean }>()
	const starts = new Map<string, { turnId: string; seq: number; ts: string; ambiguous: boolean }>()
	const completions = new Map<
		string,
		{
			turnId: string
			seq: number
			stopReason: string
			content?: string
			phase?: 'commentary' | 'final_answer'
			textParts?: AssistantTextPart[]
			citations?: readonly Citation[]
			ambiguous: boolean
		}
	>()
	const replacements = new Map<string, number>()
	const promptTurns = new Map<string, string>()
	/** The latest reply each turn began. */
	const lastStart = new Map<string, number>()
	// Per turn, the reply that just completed as refused; and those its turn showed were cut.
	const refused = new Map<string, string>()
	const cut = new Set<string>()
	const completedTurns = new Set<string>()
	for (const record of records) {
		if (record.type === 'turn_completed' && record.settlement.status === 'completed')
			completedTurns.add(record.turnId)
		if (record.type === 'turn_paused' || record.type === 'turn_failed') {
			const id = refused.get(record.turnId)
			if (id && record.providerError?.replayRisk) cut.add(id)
		} else if (record.type === 'message') {
			const previous = committed.get(record.messageId)
			committed.set(record.messageId, {
				turnId: previous?.turnId ?? record.turnId,
				seq: previous?.seq ?? record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
			if (record.turnId && record.content.role === 'user' && record.content.duringReply)
				lastStart.set(record.turnId, record.seq)
		} else if (record.type === 'turn_started') {
			promptTurns.set(record.userMessageId, record.turnId)
		} else if (record.type === 'message_started') {
			lastStart.set(record.turnId, record.seq)
			refused.delete(record.turnId)
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: previous?.turnId ?? record.turnId,
				seq: previous?.seq ?? record.seq,
				ts: previous?.ts ?? record.ts,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_completed') {
			if (record.stopReason === 'refusal') refused.set(record.turnId, record.messageId)
			const previous = completions.get(record.messageId)
			const phase = record.textParts?.at(-1)?.phase
			const textParts = storedTextParts({
				content: record.content ?? null,
				...(record.textParts ? { textParts: record.textParts } : {}),
			})
			completions.set(record.messageId, {
				turnId: record.turnId,
				seq: record.seq,
				stopReason: record.stopReason,
				...(record.content === undefined ? {} : { content: record.content }),
				...(phase === 'commentary' || phase === 'final_answer' ? { phase } : {}),
				...(textParts ? { textParts } : {}),
				...(record.citations ? { citations: record.citations } : {}),
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message_replaced') {
			replacements.set(record.targetMessageId, record.seq)
		}
	}
	const replies: CancelledReply[] = []
	for (const [id, completion] of completions) {
		const start = starts.get(id)
		// Shown, and its turn ended (or never did) before the message was recorded. A refused
		// one is not kept: its words were declined, or the request was sent again.
		const unrecorded = completion.stopReason !== 'refusal' && !completedTurns.has(completion.turnId)
		if (
			(completion.stopReason !== 'cancelled' && !cut.has(id) && !unrecorded) ||
			completion.ambiguous ||
			typeof completion.content !== 'string' ||
			!completion.content.trim() ||
			!historyId(id) ||
			committed.has(id) ||
			!start ||
			start.ambiguous ||
			start.turnId !== completion.turnId ||
			start.seq >= completion.seq ||
			(replacements.get(id) ?? 0) > completion.seq
		)
			continue
		const at = Date.parse(start.ts)
		const citations = historyCitations({
			role: 'assistant',
			content: completion.content,
			...(completion.citations ? { citations: [...completion.citations] } : {}),
		})
		replies.push({
			messageId: id,
			turnId: completion.turnId,
			startSeq: start.seq,
			seq: completion.seq,
			content: completion.content,
			...(completion.phase ? { phase: completion.phase } : {}),
			...(completion.textParts ? { textParts: completion.textParts } : {}),
			...(citations ? { citations } : {}),
			...(Number.isFinite(at) && at >= 0 ? { time: { at, source: 'journal' as const } } : {}),
			...(cut.has(id) ? { cutOff: true as const } : {}),
			...((lastStart.get(completion.turnId) ?? 0) > completion.seq
				? { wentOn: true as const }
				: {}),
		})
	}
	replies.sort((a, b) => a.seq - b.seq)
	const turnOf = (messageId: string | undefined) => {
		if (!messageId) return undefined
		const message = committed.get(messageId)
		return message && !message.ambiguous ? message.turnId : promptTurns.get(messageId)
	}
	const seqOf = (messageId: string | undefined) =>
		messageId ? committed.get(messageId)?.seq : undefined
	return { replies, turnOf, seqOf }
}

/**
 * The public text items of a saved reply that had several, when the stored text is the answer
 * selected from them: a reader then shows what was said as it was said, not the selection alone.
 */
export function storedTextParts(message: {
	content: string | null
	textParts?: readonly AssistantTextPart[]
}): AssistantTextPart[] | undefined {
	const parts = message.textParts
	if (!parts || parts.length < 2 || selectAssistantText(parts) !== message.content) return undefined
	return parts.map(({ id, text, phase }) => ({ id, text, ...(phase ? { phase } : {}) }))
}

// Additive display-only history wire. Keep this closed shape aligned with Desktop
// shared/history-work.ts; it carries no execution, permission or recovery authority.
export interface HistoryTurnView {
	turnId: string
	userMessageId: string
	repeated?: true
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'paused' | 'interrupted'
	reason?: string
	error?: string
	/** Why the provider stopped the turn, as the live event carried it. */
	failure?: AcpTurnFailure
	durationMs?: number
	startedAt?: number
	endedAt?: number
	/** The model thought before it answered: the text is not kept, but its work line is. */
	thought?: true
	/** What the turn changed and what checked it, from the kernel's record of it. */
	outcome?: SavedTurnOutcome | undefined
	/** Each time a model declined in this turn and what was done then, in order. */
	refusals?: { outcome: string; model: string; fallbackModel?: string }[]
	/** What the turn's first request was asked with. */
	model?: string
	effort?: string
}
export interface HistoryToolView {
	/** The whole content a write asked to put in its file. */
	written?: string
	/** Where the sources of a provider's own web search are. */
	sources?: HostedSearchSource[]
	/** How a background command's job ended, when that was written down. */
	jobEnd?: JobEnd
	outputClipped?: true
	turnId: string
	toolUseId: string
	name: string
	order: number
	status: 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'skipped'
	presentation?: ToolCallView
	facts?: ToolFacts
	/** What a command call was asked with: its line and what the model said it is for. */
	callFacts?: ToolFacts
	/** Stop ended the call while it ran. */
	stopped?: true
	/** What a failed search or skill load said, which is what its row opens to. */
	failureText?: string
	/** What a connected server's tool, or a tool that does not exist, was asked, with secrets hidden. */
	input?: Readonly<Record<string, unknown>>
	/** What a question call asked, when it left no record of the answers. */
	asked?: { question: string; header?: string }[]
	attachments?: Extract<SessionRecord, { type: 'tool_completed' }>['attachments']
	durationMs?: number
	detailUnavailable?: true
	hosted?: true
	startedAt?: number
	endedAt?: number
}
const OPENS_TO_ITS_FAILURE: ReadonlySet<string> = new Set(['grep', 'glob', 'skill'])
const historyReasons = new Set([
	'end_turn',
	'stop_condition',
	'cancelled',
	'token_budget',
	'cost_limit',
	'cost_unmeasurable',
	'timeout',
	'max_iterations',
	'plan_rejected',
	'step_refused',
	'structured_output_failed',
	'output_limit',
	'refused',
	'answer_rejected',
	'input_guardrail',
	'output_guardrail',
])
const historyCount = (value: unknown): value is number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const recordedAt = (record: SessionRecord): number | undefined => {
	const at = Date.parse(record.ts)
	return Number.isFinite(at) && at >= 0 ? at : undefined
}
const historyId = (value: unknown): value is string =>
	typeof value === 'string' &&
	value.length > 0 &&
	Buffer.byteLength(value) <= 512 &&
	[...value].every((char) => char.charCodeAt(0) >= 32)

/**
 * The calls that hold what the person answered or approved. They stay in the history however much
 * work came after them, so the record can be read again.
 */
const DECISION_TOOLS: ReadonlySet<string> = new Set(['ask_user_question', 'exit_plan_mode'])
/**
 * Calls that left something with the person that may still wait: a question beside the work, a
 * suggested task, a suggestion taken back. Older ones are kept as decisions are.
 */
const LEFT_WAITING_TOOLS: ReadonlySet<string> = new Set([
	'ask_user_question_async',
	'suggest_task',
	'dismiss_task',
])
const keptWhenOld = (name: string): boolean =>
	DECISION_TOOLS.has(name) || LEFT_WAITING_TOOLS.has(name)
const MAX_OLDER_DECISIONS = 50

/** What a question call asked, from its input in either of the shapes the tool accepts. */
function askedQuestions(input: unknown): { question: string; header?: string }[] | undefined {
	if (!input || typeof input !== 'object') return undefined
	const list = (input as { questions?: unknown }).questions
	const asked = (Array.isArray(list) ? list : [input]).slice(0, 8).flatMap((entry) => {
		const item = entry as { question?: unknown; header?: unknown } | null
		if (typeof item?.question !== 'string' || !item.question.trim()) return []
		return [
			{
				question: item.question.slice(0, 2000),
				...(typeof item.header === 'string' ? { header: item.header.slice(0, 120) } : {}),
			},
		]
	})
	return asked.length ? asked : undefined
}

interface HostedHistoryActivity {
	id: string
	status: 'running' | 'completed' | 'failed'
	query?: string
	url?: string
	results?: number
	sources?: HostedSearchSource[]
}

function hostedHistoryActivity(value: unknown): HostedHistoryActivity | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const data = value as Record<string, unknown>
	if (
		data.name !== 'web_search' ||
		!historyId(data.id) ||
		typeof data.status !== 'string' ||
		!['running', 'completed', 'failed'].includes(data.status) ||
		(data.query !== undefined &&
			(typeof data.query !== 'string' || Buffer.byteLength(data.query) > 4096)) ||
		(data.url !== undefined &&
			(typeof data.url !== 'string' || Buffer.byteLength(data.url) > 4096)) ||
		(data.results !== undefined && !historyCount(data.results))
	)
		return undefined
	const sources = admitSearchSources(data.sources)
	return {
		id: data.id,
		status: data.status as HostedHistoryActivity['status'],
		...(sources ? { sources } : {}),
		...(typeof data.query === 'string' ? { query: data.query } : {}),
		...(typeof data.url === 'string' ? { url: data.url } : {}),
		...(typeof data.results === 'number' ? { results: data.results } : {}),
	}
}

function hostedHistoryView(activity: HostedHistoryActivity): ToolCallView {
	const page = Boolean(activity.url && !activity.query)
	const title = page ? 'Web fetch' : 'Web search'
	const target = (page ? activity.url : activity.query)?.replace(/\s+/g, ' ').trim()
	return {
		kind: 'generic',
		label: `${title}${target ? `: ${target.slice(0, 200)}` : ''}${
			activity.status === 'failed'
				? ' failed'
				: !page && activity.results !== undefined
					? ` · ${activity.results} ${activity.results === 1 ? 'source' : 'sources'}`
					: ''
		}`,
		presentation: 'activity',
	}
}

/** A shell call's line and description, which the live row was headed with. */
function commandCallFacts(name: string, input: unknown): ToolFacts | undefined {
	if (name !== 'bash' && name !== 'powershell') return undefined
	if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
	const { command, description } = input as { command?: unknown; description?: unknown }
	// A longer line cannot be kept whole, and half a command must not be offered for copying.
	if (typeof command !== 'string' || command.length > 2000) return undefined
	const said = typeof description === 'string' ? description.replace(/\s+/gu, ' ').trim() : ''
	const facts = admitToolFacts({
		kind: 'command',
		command,
		...(said ? { description: said.slice(0, 500) } : {}),
	})
	return facts?.kind === 'command' && name === 'powershell'
		? { ...facts, shell: 'powershell' as const }
		: facts
}

// UTF-16 units: the kernel cuts at 4,000 code points, which can be twice that.
const DECLINED_NOTE_MAX = 4_000
/** A person's No is a closed object holding at most their note. */
function declinedShape(value: unknown): boolean {
	if (value === undefined) return true
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false
	const note = (value as Record<string, unknown>).note
	return note === undefined || (typeof note === 'string' && note.length <= DECLINED_NOTE_MAX * 2)
}
function declinedCopy(value: unknown): { note?: string } {
	const note = (value as { note?: unknown }).note
	return typeof note === 'string' && note ? { note } : {}
}

/** A recorded public view is distinct from raw arguments and selected tool output. */
function historyPresentation(value: unknown): ToolCallView | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
	const data = value as Record<string, unknown>
	const optional = (key: string) => data[key] === undefined || typeof data[key] === 'string'
	let view: ToolCallView
	if (
		data.kind === 'generic' &&
		typeof data.label === 'string' &&
		(data.presentation === undefined || data.presentation === 'activity') &&
		(data.activity === undefined || data.activity === 'exploration') &&
		(data.visibility === undefined || data.visibility === 'hidden') &&
		(data.outcome === undefined || data.outcome === 'cancelled') &&
		declinedShape(data.declined)
	) {
		view = {
			kind: 'generic',
			label: data.label,
			...(data.presentation === 'activity' ? { presentation: 'activity' } : {}),
			...(data.activity === 'exploration' ? { activity: 'exploration' } : {}),
			...(data.visibility === 'hidden' ? { visibility: 'hidden' } : {}),
			...(data.outcome === 'cancelled' ? { outcome: 'cancelled' } : {}),
			...(data.declined === undefined ? {} : { declined: declinedCopy(data.declined) }),
		}
	} else if (
		data.kind === 'diff' &&
		typeof data.before === 'string' &&
		typeof data.after === 'string' &&
		optional('path') &&
		optional('label')
	) {
		view = {
			kind: 'diff',
			before: data.before,
			after: data.after,
			...(typeof data.path === 'string' ? { path: data.path } : {}),
			...(typeof data.label === 'string' ? { label: data.label } : {}),
		}
	} else if (data.kind === 'terminal' && typeof data.output === 'string' && optional('command')) {
		view = {
			kind: 'terminal',
			output: data.output,
			...(typeof data.command === 'string' ? { command: data.command } : {}),
		}
	} else return undefined
	return Buffer.byteLength(JSON.stringify(view)) <= 32 * 1024 ? view : undefined
}

/** One history answer's bounds; the rows before it are asked for with `before`. */
const HISTORY_PAGE_ROWS = 200
const HISTORY_PAGE_CHARS = 200_000
const HISTORY_ROW_CHARS = 32_000

/**
 * One bounded page of the rows, the newest or the one that ends before `before`. No row is cut to
 * fit the page: what does not fit is on the page before it.
 */
function newestPage(
	shown: readonly Parameters<typeof historyRow>[0][],
	before?: number,
	/** Asked for by an edit: cut, the person's last message would be saved without its end. */
	fullLastPrompt = false,
): { page: ReturnType<typeof historyRow>[]; start: number } {
	const end = before === undefined ? shown.length : Math.min(before, shown.length)
	const page: ReturnType<typeof historyRow>[] = []
	let lastPrompt = -1
	if (fullLastPrompt)
		for (let index = shown.length - 1; index >= 0 && lastPrompt < 0; index--)
			if (shown[index]?.role === 'user' && !shown[index]?.hidden) lastPrompt = index
	let start = end
	let remaining = HISTORY_PAGE_CHARS
	while (start > 0 && end - start < HISTORY_PAGE_ROWS) {
		const whole = start - 1 === lastPrompt
		const row = historyRow(shown[start - 1] as (typeof shown)[number], whole)
		// The whole last prompt is taken while the page has any room, however long it is.
		if (row.size > remaining && start < end && !(whole && remaining > 0)) break
		remaining -= row.size
		page.unshift(row)
		start -= 1
	}
	if (start > 0) {
		// A turn split between two pages would lose its work on both.
		const first = page.findIndex((row) => row.starts)
		if (first > 0) {
			page.splice(0, first)
			start += first
		}
	}
	return { page, start }
}

/** One row as a page sends it, with what it costs of the page. */
function historyRow(
	message: {
		displayId?: string
		userOrdinal?: number
		messageId?: string
		hidden?: true
		starts?: true
		shortened?: true
		role: 'user' | 'assistant'
		content: string | null
		phase?: 'commentary' | 'final_answer'
		textParts?: AssistantTextPart[]
		time?: { at: number; source: 'journal' }
		stopReason?: 'cancelled'
		cutOff?: true
		attachmentRefs?: ReturnType<typeof historyAttachmentRefs>
		citations?: Citation[]
		command?: true
		pasted?: { start: number; end: number }[]
		notice?: MessageNotice
	},
	whole = false,
) {
	const content = typeof message.content === 'string' ? message.content : '[Media message]'
	const value = whole ? content : content.slice(0, HISTORY_ROW_CHARS)
	// The parts hold more than the selected answer and are sent only whole.
	const partsLength = message.textParts?.reduce((sum, part) => sum + part.text.length, 0) ?? 0
	const textParts = partsLength <= HISTORY_ROW_CHARS ? message.textParts : undefined
	const clipped = value.length < content.length || (message.textParts && !textParts)
	const messageId = message.messageId ?? message.displayId
	return {
		messageId: message.messageId,
		starts: message.starts,
		size: textParts ? partsLength : value.length,
		wire: {
			...(historyId(messageId) ? { messageId } : {}),
			role: message.role,
			text: value,
			...(clipped ? { clipped: true as const } : {}),
			...(whole ? { whole: true as const } : {}),
			...(message.shortened ? { shortened: true as const } : {}),
			...(message.hidden ? { hidden: true as const } : {}),
			...(message.userOrdinal !== undefined ? { userOrdinal: message.userOrdinal } : {}),
			...(message.phase ? { phase: message.phase } : {}),
			...(textParts ? { textParts } : {}),
			...(message.time ? { time: message.time } : {}),
			...(message.stopReason ? { stopReason: message.stopReason } : {}),
			...(message.cutOff ? { cutOff: true as const } : {}),
			...(message.attachmentRefs ? { attachmentRefs: message.attachmentRefs } : {}),
			...(message.citations ? { citations: message.citations } : {}),
			...(message.command ? { command: true as const } : {}),
			...(message.pasted ? { pasted: message.pasted } : {}),
			...(message.notice ? { notice: message.notice } : {}),
		},
	}
}

/**
 * Where the stored records say the conversation was shortened, each placed by how many of `rows`
 * stand before it. A fork's copied history and a rewrite that measured nothing are not shortenings.
 * For one page of a longer list, `page` gives the whole list and where the page starts.
 */
function historyShortenings(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string }[],
	page?: { all: readonly { messageId?: string }[]; start: number },
) {
	const passes = records.flatMap((record) =>
		record.type === 'compaction' && record.strategy !== 'fork' && record.tokensBefore > 0
			? [record]
			: [],
	)
	if (passes.length === 0) return []
	const orders = new Map<string, number>()
	for (const record of records)
		if (
			(record.type === 'message' || record.type === 'message_started') &&
			!orders.has(record.messageId)
		)
			orders.set(record.messageId, record.seq)
	const all = page?.all ?? rows
	const start = page?.start ?? 0
	const last = start + rows.length >= all.length
	const placed = passes.flatMap((record) => {
		const next = all.findIndex((row) => (orders.get(row.messageId ?? '') ?? 0) > record.seq)
		const index = (next < 0 ? all.length : next) - start
		if (index < 0 || index > rows.length || (index === rows.length && !last)) return []
		return [
			{
				index,
				order: record.seq,
				tokensBefore: record.tokensBefore,
				tokensAfter: record.tokensAfter,
			},
		]
	})
	// Several before everything that is shown say one thing: the newest stands for them.
	return placed.filter((item, at) => item.index > 0 || placed[at + 1]?.index !== 0).slice(-20)
}

/**
 * The rewinds the conversation stands on, each placed by how many of `rows` stand before it, the
 * way a shortening is: before the first row written after the last message the rewind kept.
 */
function historyRewinds(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string }[],
	page: { all: readonly { messageId?: string; role?: string }[]; start: number },
) {
	const marks = readRewindMarks(records)
	if (marks.length === 0) return []
	const orders = new Map<string, number>()
	for (const record of records)
		if (
			(record.type === 'message' || record.type === 'message_started') &&
			!orders.has(record.messageId)
		)
			orders.set(record.messageId, record.seq)
	const { all, start } = page
	const last = start + rows.length >= all.length
	return marks
		.flatMap((mark) => {
			const after = mark.afterMessageId === undefined ? undefined : orders.get(mark.afterMessageId)
			// Before the first row written since what the rewind took out: a shortening may have
			// left the model fewer messages than the person reads. A cut with no record to go by,
			// inside a copy, is counted instead.
			let users = 0
			const next = all.findIndex((row) => {
				const order = orders.get(row.messageId ?? '') ?? 0
				if (mark.cutSeq !== undefined) return order >= mark.cutSeq
				return after === undefined
					? row.role === 'user' && users++ === mark.userMessagesBefore
					: order > after
			})
			const index = (next < 0 ? all.length : next) - start
			if (index < 0 || index > rows.length || (index === rows.length && !last)) return []
			return [
				{
					index,
					rewindId: mark.rewindId,
					restoresSeq: mark.restoresSeq,
					undone: mark.undone,
					at: Date.parse(mark.at),
				},
			]
		})
		.slice(-100)
}

/** The rewinds part of a page's work, left out where there is none. */
function rewindWork(...args: Parameters<typeof historyRewinds>) {
	const rewinds = historyRewinds(...args)
	return rewinds.length ? { rewinds } : {}
}

export function historyWork(
	records: readonly SessionRecord[],
	rows: readonly { messageId?: string; role: 'user' | 'assistant' }[],
	page?: {
		all: readonly { messageId?: string; role?: string; hidden?: true }[]
		start: number
	},
	/** The rows hold every message, shortenings included, so nothing they took is missing. */
	whole = false,
	/** How this conversation's background jobs ended, by job. */
	jobEnds?: ReadonlyMap<string, JobEnd>,
) {
	const retainedIds = new Set(rows.flatMap((row) => (row.messageId ? [row.messageId] : [])))
	const owners = new Map<
		string,
		{ turnId: string; role: string; order: number; ambiguous: boolean }
	>()
	const starts = new Map<string, { turnId: string; order: number; ambiguous: boolean }>()
	const turns = new Map<string, HistoryTurnView>()
	const ambiguousTurns = new Set<string>()
	for (const record of records) {
		if (record.type === 'turn_started') {
			const origin =
				record.origin?.protocol === 'desktop' ? record.origin.externalTurnId : undefined
			const repeated = origin?.startsWith('retry:') ? origin.slice('retry:'.length) : undefined
			const userMessageId = repeated ?? record.userMessageId
			if (!retainedIds.has(userMessageId)) continue
			if (turns.has(record.turnId)) ambiguousTurns.add(record.turnId)
			turns.set(record.turnId, {
				turnId: record.turnId,
				userMessageId,
				...(repeated ? { repeated: true } : {}),
				order: record.seq,
				status: 'interrupted',
				reason: 'interrupted',
				...(recordedAt(record) === undefined ? {} : { startedAt: recordedAt(record) }),
			})
		} else if (record.type === 'message_started' && retainedIds.has(record.messageId)) {
			const previous = starts.get(record.messageId)
			starts.set(record.messageId, {
				turnId: record.turnId,
				order: previous?.order ?? record.seq,
				ambiguous: Boolean(previous && (previous.ambiguous || previous.turnId !== record.turnId)),
			})
		} else if (record.type === 'message' && retainedIds.has(record.messageId)) {
			const previous = owners.get(record.messageId)
			const start = starts.get(record.messageId)
			owners.set(record.messageId, {
				turnId: record.turnId,
				role: record.role,
				order:
					previous?.order ??
					(start && !start.ambiguous && start.turnId === record.turnId ? start.order : record.seq),
				ambiguous: Boolean(
					previous &&
						(previous.ambiguous ||
							previous.turnId !== record.turnId ||
							previous.role !== record.role),
				),
			})
		} else if ('turnId' in record && typeof record.turnId === 'string') {
			const turn = turns.get(record.turnId)
			if (!turn) continue
			if (record.type === 'turn_outcome_recorded') {
				// A body that does not read leaves the turn with no outcome, never a guess.
				turn.outcome = savedTurnOutcome(record.outcome)
			} else if (record.type === 'model_refusal') {
				turn.refusals = [
					...(turn.refusals ?? []).slice(-7),
					{
						outcome: record.outcome,
						model: record.model,
						...(record.fallbackModel === undefined ? {} : { fallbackModel: record.fallbackModel }),
					},
				]
			} else if (record.type === 'request_envelope') {
				const choice = firstRequestChoice(record)
				if (choice) Object.assign(turn, choice)
			} else if (record.type === 'reasoning_completed') {
				if (record.text?.trim()) turn.thought = true
			} else if (record.type === 'turn_paused') {
				turn.status = 'paused'
				turn.reason = 'paused'
				turn.failure = toAcpTurnFailure(record)
				const words = (
					record.failure?.message || (record.providerError ? record.reason : undefined)
				)
					?.trim()
					.slice(0, 3900)
				turn.error = words && pausedWords(words, record.providerError?.replayRisk)
			} else if (record.type === 'turn_resuming') {
				turn.status = 'interrupted'
				turn.reason = 'interrupted'
				turn.failure = undefined
				// A new attempt: a refusal in the one before says nothing about who answers this one.
				turn.refusals = undefined
			} else if (record.type === 'turn_failed') {
				// Only a turn that paused can be left behind by choice. One closed before it paused or
				// ended lost the process that ran it.
				const lost =
					turn.status === 'interrupted' &&
					(record.failure?.code === 'abandoned' || record.failure?.code === 'interrupted')
				turn.status = lost ? 'interrupted' : 'failed'
				if (lost) {
					turn.reason = 'interrupted'
				} else if (record.failure?.code === 'abandoned') {
					turn.reason = 'abandoned'
				} else {
					turn.reason = 'error'
					turn.error = (record.error?.trim() || record.failure?.message?.trim())?.slice(0, 4000)
					turn.failure = toAcpTurnFailure(record)
				}
				turn.durationMs = record.settlement.durationMs
				turn.endedAt = recordedAt(record)
			} else if (record.type === 'turn_completed') {
				turn.error = undefined
				turn.failure = undefined
				turn.status = record.settlement.status === 'cancelled' ? 'cancelled' : 'completed'
				turn.reason =
					record.settlement.status === 'cancelled'
						? 'cancelled'
						: record.stopReason && historyReasons.has(record.stopReason)
							? record.stopReason
							: undefined
				turn.durationMs = record.settlement.durationMs
				turn.endedAt = recordedAt(record)
			}
		}
	}
	const anchors = rows.flatMap((row, index) => {
		const owner = row.messageId && owners.get(row.messageId)
		return owner &&
			!owner.ambiguous &&
			owner.role === row.role &&
			historyId(row.messageId) &&
			historyId(owner.turnId)
			? [
					{
						index,
						messageId: row.messageId,
						turnId: owner.turnId,
						order: owner.order,
					},
				]
			: []
	})
	const selectedTurns = [...turns.values()]
		.filter((turn) => {
			const prompt = anchors.find(
				(anchor) => anchor.messageId === turn.userMessageId && rows[anchor.index]?.role === 'user',
			)
			const own = anchors.filter((anchor) => anchor.turnId === turn.turnId)
			// Compaction can retain/reorder old bodies. Ambiguous order supplies no work anchor.
			return (
				!ambiguousTurns.has(turn.turnId) &&
				prompt &&
				(turn.repeated
					? prompt.turnId !== turn.turnId &&
						prompt.order < turn.order &&
						own[0] &&
						prompt.index < own[0].index
					: prompt.turnId === turn.turnId && own[0] === prompt) &&
				own.every(
					(anchor, index) =>
						anchor.order > turn.order &&
						(index === 0 || anchor.order > (own[index - 1]?.order ?? Number.POSITIVE_INFINITY)),
				) &&
				own.every((anchor, index) => {
					const previous = own[index - 1]
					return (
						!previous ||
						rows.every(
							(row, rowIndex) =>
								rowIndex <= previous.index ||
								rowIndex >= anchor.index ||
								row.role !== 'user' ||
								anchors.some((other) => other.index === rowIndex && other.turnId === turn.turnId),
						)
					)
				}) &&
				own.every(
					(anchor, index) =>
						index === 0 ||
						!anchors.some(
							(other) =>
								other.index > (own[index - 1]?.index ?? Number.POSITIVE_INFINITY) &&
								other.index < anchor.index &&
								other.turnId !== turn.turnId,
						),
				)
			)
		})
		.slice(-200)
	const accepted = new Set(selectedTurns.map((turn) => turn.turnId))
	let partial = false
	// Select only a bounded set of latest identities before collecting their boundaries.
	const wanted = new Set<string>()
	const hostedWanted = new Set<string>()
	const olderDecisions = new Set<string>()
	// A shortening can take a turn's own message away while the log still holds what the person
	// decided in it. That receipt is kept by itself and sent beside the line for the shortening.
	const removedDecisions = new Set<string>()
	const shortenedTo = records.reduce(
		(last, record) =>
			!whole &&
			record.type === 'compaction' &&
			record.strategy !== 'fork' &&
			record.strategy !== EDIT_COMPACTION_STRATEGY
				? Math.max(last, record.replacesSeqRange[1])
				: last,
		0,
	)
	const withdrawn = withdrawnTurns(records)
	let full = false
	for (let index = records.length - 1; index >= 0; index--) {
		const record = records[index]
		if (!record) continue
		if (
			record.type === 'tool_completed' &&
			record.seq <= shortenedTo &&
			removedDecisions.size < MAX_OLDER_DECISIONS &&
			DECISION_TOOLS.has(record.toolName) &&
			(record.facts?.kind === 'questions' || record.facts?.kind === 'plan') &&
			historyId(record.toolUseId) &&
			!turns.has(record.turnId) &&
			!withdrawn.has(record.turnId)
		)
			removedDecisions.add(JSON.stringify([record.turnId, record.toolUseId]))
		if (typeof record.turnId !== 'string' || !accepted.has(record.turnId)) continue
		let key: string
		let selected: Set<string>
		if (record.type === 'tool_executing' || record.type === 'tool_completed') {
			if (!historyId(record.toolUseId)) {
				partial = true
				continue
			}
			key = JSON.stringify([record.turnId, record.toolUseId])
			selected = wanted
		} else if (record.type === 'hosted_tool') {
			const hosted = hostedHistoryActivity(record.tool)
			if (!hosted || !historyCount(record.iteration)) {
				partial = true
				continue
			}
			key = JSON.stringify([record.turnId, record.iteration, hosted.id])
			selected = hostedWanted
		} else continue
		if (selected.has(key) || olderDecisions.has(key)) continue
		if (!full && wanted.size + hostedWanted.size >= 100) {
			partial = true
			full = true
		}
		if (!full) selected.add(key)
		else if (
			record.type !== 'hosted_tool' &&
			olderDecisions.size < MAX_OLDER_DECISIONS &&
			keptWhenOld(record.toolName)
		)
			olderDecisions.add(key)
	}
	const calls = new Map<
		string,
		{
			firstOrder: number
			startedAt?: number
			name: string
			ambiguous: boolean
			input?: unknown
			latest: Extract<SessionRecord, { type: 'tool_executing' | 'tool_completed' }>
		}
	>()
	for (const record of records) {
		if (record.type !== 'tool_executing' && record.type !== 'tool_completed') continue
		const key = JSON.stringify([record.turnId, record.toolUseId])
		if (!wanted.has(key) && !olderDecisions.has(key) && !removedDecisions.has(key)) continue
		const previous = calls.get(key)
		calls.set(key, {
			firstOrder: previous?.firstOrder ?? record.seq,
			startedAt:
				previous?.startedAt ?? (record.type === 'tool_executing' ? recordedAt(record) : undefined),
			name: record.toolName,
			ambiguous: Boolean(previous && (previous.ambiguous || previous.name !== record.toolName)),
			input: record.type === 'tool_executing' ? record.input : previous?.input,
			latest: record,
		})
	}
	const childSpawns = new Map<string, Extract<SessionRecord, { type: 'child_session_spawned' }>>()
	const childEnds = new Map<string, Extract<SessionRecord, { type: 'child_session_ended' }>>()
	// The calls a Stop ended while they ran: the model's copy of their result says so.
	const stopped = new Set<string>()
	for (const record of records) {
		if (record.type === 'child_session_spawned')
			childSpawns.set(`${record.turnId}:${record.toolCallId}`, record)
		else if (record.type === 'child_session_ended') childEnds.set(record.childSessionId, record)
		else if (
			record.type === 'message' &&
			record.content.role === 'tool' &&
			record.content.outcome === 'interrupted'
		)
			stopped.add(JSON.stringify([record.turnId, record.content.toolCallId]))
	}
	// A replaced last message shortens nothing: the work of the turns before it stays shown.
	const compacted = whole
		? []
		: records.filter(
				(record): record is Extract<SessionRecord, { type: 'compaction' }> =>
					record.type === 'compaction' && record.strategy !== EDIT_COMPACTION_STRATEGY,
			)
	let presentationBytes = 0
	// What a connected server's tools were asked, given room after every row has its own.
	const inputs: { view: HistoryToolView; input: Readonly<Record<string, unknown>> }[] = []
	// And what writes asked to put in their files, after those.
	const writes: { view: HistoryToolView; written: string }[] = []
	const tools: HistoryToolView[] = []
	const decisions: HistoryToolView[] = []
	const receipts: HistoryToolView[] = []
	for (const [key, call] of [...calls].sort(([, a], [, b]) => a.firstOrder - b.firstOrder)) {
		const latest = call.latest
		const turn = turns.get(latest.turnId)
		const removed = removedDecisions.has(key)
		if (
			call.ambiguous ||
			!historyId(call.name) ||
			(!removed &&
				(!turn ||
					call.firstOrder <= turn.order ||
					// A decision whose turn is still shown is kept through a shortening.
					(!keptWhenOld(call.name) &&
						compacted.some((record) => call.firstOrder <= record.replacesSeqRange[1]))))
		) {
			partial = true
			continue
		}
		let status: HistoryToolView['status'] = 'interrupted'
		let presentation: ToolCallView | undefined
		// A call that finished without ever having a label saved (a tool with no readable field) is
		// still shown by its name: that is how the call was made, not a loss, so it does not mark the
		// snapshot partial, whether it succeeded or failed. Nor does a call the engine skipped, which
		// never has one. A failed call that carries facts and no label, or one that has no result at
		// all, with no label still does.
		let neverLabelled = false
		let facts: ToolFacts | undefined
		let durationMs: number | undefined
		let failureText: string | undefined
		// The person's No. The row says it in their words, never in the ones the model was told.
		let declined = false
		if (
			latest.type === 'tool_completed' &&
			typeof latest.isError === 'boolean' &&
			typeof latest.result === 'string'
		) {
			status = latest.skipped === true ? 'skipped' : latest.isError ? 'failed' : 'completed'
			// A truncated output blocks the result view only; the saved label never held output.
			if (latest.skipped !== undefined) neverLabelled = true
			else {
				const kept =
					latest.outputTruncated === true
						? latest.savedPresentation
						: (latest.presentation ?? latest.savedPresentation)
				presentation = historyPresentation(kept)
				declined = kept?.kind === 'generic' && kept.declined !== undefined
				neverLabelled =
					kept === undefined &&
					(status === 'completed' || (status === 'failed' && latest.facts === undefined))
			}
			if (presentation?.kind === 'generic' && presentation.outcome === 'cancelled') {
				if (latest.isError) status = 'cancelled'
				else presentation = undefined
			}
			// A declined call never ran: only a failed completion can carry the person's No.
			if (presentation?.kind === 'generic' && presentation.declined && !latest.isError)
				presentation = undefined
			if (presentation) {
				const size = Buffer.byteLength(JSON.stringify(presentation))
				if (presentationBytes + size > 128 * 1024) presentation = undefined
				else presentationBytes += size
			}
			if (historyCount(latest.durationMs)) durationMs = latest.durationMs
			// What the call did, as fields, so a restored row is headlined the way a
			// live one was. The streams' text is not kept.
			if (latest.skipped === undefined) facts = admitToolFacts(latest.facts)
			// A search or a skill load that failed without a reason of its own opens to what it said.
			// Declined or stopped, it did not fail: the text is what the model was told about that.
			if (
				status === 'failed' &&
				!declined &&
				!stopped.has(key) &&
				latest.facts === undefined &&
				latest.outputTruncated !== true &&
				OPENS_TO_ITS_FAILURE.has(call.name)
			) {
				const said = latest.result.slice(0, 4_000)
				const size = Buffer.byteLength(said)
				if (said.trim() && presentationBytes + size <= 128 * 1024) {
					failureText = said
					presentationBytes += size
				}
			}
		}
		if (
			(!facts || facts.kind === 'delegate') &&
			(call.name === 'Agent' || call.name === 'create_task')
		) {
			const child = childSpawns.get(`${latest.turnId}:${latest.toolUseId}`)
			if (child) {
				const status = childEnds.get(child.childSessionId)?.status
				facts = admitToolFacts({
					kind: 'delegate',
					childSessionId: child.childSessionId,
					description: facts?.description ?? child.description.slice(0, 240),
					childStatus: status === 'cancelled' ? 'canceled' : (status ?? facts?.childStatus),
					// An ending recorded since then is how it stands now.
					paused: status === undefined ? facts?.paused : undefined,
				})
			}
		}
		const input = toolInputForDisplay(call.name, call.input, {
			unknownTool: facts?.kind === 'failure' && facts.reason === 'unknown_tool',
		})
		const callFacts = status === 'skipped' ? undefined : commandCallFacts(call.name, call.input)
		// A refused command has its own words in the call: a record that kept no label for the
		// refusal has still lost nothing.
		const refusedCommand =
			callFacts !== undefined &&
			facts?.kind === 'failure' &&
			(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
		if (!presentation && !neverLabelled && !refusedCommand) partial = true
		const asked =
			call.name === 'ask_user_question' && facts?.kind !== 'questions'
				? askedQuestions(call.input)
				: undefined
		const jobEnd =
			facts?.kind === 'command' && facts.background && facts.jobId
				? jobEnds?.get(facts.jobId)
				: undefined
		const view: HistoryToolView = {
			...(jobEnd ? { jobEnd } : {}),
			turnId: latest.turnId,
			toolUseId: latest.toolUseId,
			name: call.name,
			order: call.firstOrder,
			status,
			...(presentation ? { presentation } : { detailUnavailable: true as const }),
			...(facts ? { facts } : {}),
			...(callFacts ? { callFacts } : {}),
			// A refused call, or one whose approval never came, did not run to be stopped.
			...(status === 'failed' &&
			stopped.has(key) &&
			!(
				facts?.kind === 'failure' &&
				(facts.reason === 'blocked' || facts.reason === 'needs_administrator')
			)
				? { stopped: true as const }
				: {}),
			...(failureText ? { failureText } : {}),
			...(asked ? { asked } : {}),
			...(latest.type === 'tool_completed' && !latest.skipped && latest.toolName !== 'computer_use'
				? { attachments: admitToolImageReferences(latest.attachments) }
				: {}),
			...(latest.type === 'tool_completed' &&
			(latest.toolName === 'bash' || latest.toolName === 'powershell') &&
			latest.outputTruncated
				? { outputClipped: true as const }
				: {}),
			...(durationMs === undefined ? {} : { durationMs }),
			...(call.startedAt === undefined ? {} : { startedAt: call.startedAt }),
			...(latest.type !== 'tool_completed' || recordedAt(latest) === undefined
				? {}
				: { endedAt: recordedAt(latest) }),
		}
		;(removed ? receipts : olderDecisions.has(key) ? decisions : tools).push(view)
		if (input) inputs.push({ view, input })
		const written = status === 'completed' ? writtenContent(call.name, call.input) : undefined
		if (written !== undefined) writes.push({ view, written })
	}
	// The same room as the presentations, so the arguments never cost a row its result.
	for (const { view, input } of inputs) {
		const size = Buffer.byteLength(JSON.stringify(input))
		if (presentationBytes + size > 128 * 1024) continue
		presentationBytes += size
		view.input = input
	}
	// Room of their own: a whole file never costs a row what it shows. The latest writes come first,
	// so it is the oldest of a long conversation that go without.
	let writtenBytes = 0
	for (const { view, written } of writes.reverse()) {
		const size = Buffer.byteLength(written)
		if (writtenBytes + size > 256 * 1024) continue
		writtenBytes += size
		view.written = written
	}
	const hostedCalls = new Map<
		string,
		{
			turnId: string
			firstOrder: number
			toolUseId: string
			activity: HostedHistoryActivity
			startedAt?: number
			endedAt?: number
			ambiguous: boolean
		}
	>()
	for (const record of records) {
		if (record.type !== 'hosted_tool' || !accepted.has(record.turnId)) continue
		const hosted = hostedHistoryActivity(record.tool)
		if (!hosted || !historyCount(record.iteration)) continue
		const key = JSON.stringify([record.turnId, record.iteration, hosted.id])
		if (!hostedWanted.has(key)) continue
		const previous = hostedCalls.get(key)
		hostedCalls.set(key, {
			turnId: record.turnId,
			firstOrder: previous?.firstOrder ?? record.seq,
			toolUseId: `provider-hosted-web-search:${record.iteration}:${hosted.id}`,
			activity: {
				...hosted,
				...(hosted.query === undefined && previous?.activity.query
					? { query: previous.activity.query }
					: {}),
				...(hosted.url === undefined && previous?.activity.url
					? { url: previous.activity.url }
					: {}),
			},
			startedAt:
				previous?.startedAt ?? (hosted.status === 'running' ? recordedAt(record) : undefined),
			endedAt: hosted.status === 'running' ? previous?.endedAt : recordedAt(record),
			ambiguous: Boolean(
				previous &&
					(previous.ambiguous || (previous.endedAt !== undefined && hosted.status === 'running')),
			),
		})
	}
	for (const call of hostedCalls.values()) {
		const turn = turns.get(call.turnId)
		if (
			call.ambiguous ||
			!turn ||
			call.firstOrder <= turn.order ||
			compacted.some((record) => call.firstOrder <= record.replacesSeqRange[1]) ||
			tools.some((tool) => tool.turnId === call.turnId && tool.toolUseId === call.toolUseId)
		) {
			partial = true
			continue
		}
		const activity = call.activity
		const status = activity.status === 'running' ? 'interrupted' : activity.status
		tools.push({
			turnId: call.turnId,
			toolUseId: call.toolUseId,
			name: activity.url && !activity.query ? 'Web fetch' : 'Web search',
			order: call.firstOrder,
			status,
			hosted: true,
			// A search cut off mid-way still says what it was looking for.
			presentation: hostedHistoryView(activity),
			...(status === 'completed' && activity.sources ? { sources: activity.sources } : {}),
			...(call.startedAt === undefined ? {} : { startedAt: call.startedAt }),
			...(call.endedAt === undefined ? {} : { endedAt: call.endedAt }),
		})
	}
	tools.sort((a, b) => a.order - b.order)
	// Each receipt goes with the first shortening after it.
	let after = 0
	const shortenings = historyShortenings(records, rows, page).map((item) => {
		const own = receipts.filter((receipt) => receipt.order > after && receipt.order < item.order)
		after = item.order
		return own.length ? { ...item, decisions: own } : item
	})
	const before = page?.start ? choiceBefore(records, page.all.slice(0, page.start)) : undefined
	return {
		v: 1 as const,
		partial,
		...(before ? { choiceBefore: before } : {}),
		messages: anchors.filter((anchor) => accepted.has(anchor.turnId)),
		turns: selectedTurns,
		tools,
		// A field of its own: an application that predates it refuses a longer `tools` list.
		...(decisions.length ? { decisions } : {}),
		...(shortenings.length ? { shortenings } : {}),
	}
}

export const sessionDirOf = (state: Pick<CliSessionScope, 'paths'>, id: string) =>
	state.paths.sessionDir({ sessionId: asSessionId(id) })

export const savedHarness = (engine: string | undefined) =>
	engine === 'codex' ? 'codex-cli' : engine === 'claude' ? 'claude-code' : undefined

export function createConversationHistory({
	cwd,
	publishedSessionCwd,
	autoCompactOf,
}: {
	/** The folder whose conversations are read, as `canonicalProjectPath` spells it. */
	cwd: string
	publishedSessionCwd?: (sessionId: string) => string | undefined
	/** What an open conversation's own engine says limits its window. */
	autoCompactOf?: CliAcpRuntime['autoCompactOf']
}) {
	const withReadScope = async <T>(run: (state: CliSessionScope) => Promise<T>): Promise<T> => {
		const root = resolveNamzuHome()
		if (!isTrustedAtStateRoot(cwd, root))
			throw new Error('Trust this folder before opening its conversations.')
		const scope = await openSessionScope(cwd, { stateRoot: root })
		if (!isTrustedAtStateRoot(cwd, scope.root))
			throw new Error('Trust this folder before opening its conversations.')
		return await run(scope)
	}
	const ownedSessionIn = async (params: Record<string, unknown>, state: CliSessionScope) => {
		const id = session(params)
		// Every request that names a conversation asks this: the log's first record answers it.
		const durable = await state.store.ownsSession(asSessionId(id), state.tenantId)
		const currentPal = palAtWorkspace(cwd, state.root)
		if (!durable) {
			// New ordinary ACP sessions have no journal until their first turn.
			// Only a published slot on this connection can authorize preparation;
			// a client-supplied UUID or another workspace is never sufficient.
			let publishedHere = false
			const publishedCwd = publishedSessionCwd?.(id)
			if (!currentPal && publishedCwd !== undefined) {
				try {
					publishedHere = canonicalProjectPath(publishedCwd) === cwd
				} catch {
					/* A missing or redirected workspace grants no transient ownership. */
				}
			}
			if (!publishedHere) throw new Error('This conversation does not belong to this project.')
		}
		if (currentPal) {
			const binding = await palConversationBinding(cwd, id, state)
			if (!binding || binding.pal.id !== currentPal.id)
				throw new Error('This conversation is not claimed by this Pal.')
		}
		return id
	}
	/** The conversation as rows, oldest first: all of them, before a page is cut from them. */
	const shownConversation = async (
		state: CliSessionScope,
		id: string,
		includeForkPositions: boolean,
		snapshot: Pick<Awaited<ReturnType<typeof loadConversationSnapshot>>, 'messages' | 'records'>,
		ownedPal: boolean,
	) => {
		// What the person saw, which after a shortening is more than the model holds.
		const whole = await loadWholeConversation(state, asSessionId(id), snapshot.records)
		const messages = whole?.messages ?? snapshot.messages
		// A fork or a rewind counts the messages the model still holds.
		const held = whole
			? new Map(
					snapshot.messages
						.filter((message) => message.role === 'user')
						.flatMap((message, ordinal) =>
							message.id ? [[message.id as string, ordinal] as const] : [],
						),
				)
			: undefined
		const cancelled = ownedPal ? cancelledPalReplies(snapshot.records) : undefined
		const messageTime = recordedMessageTimes(snapshot.records)
		let userOrdinal = -1
		// A turn the app or the engine opened with context of its own (the project chat's
		// opening, a report from a thread or a finished background command) has no message of
		// the person's. Its starter is kept as a hidden row so the turn's work has an anchor.
		const startedByMessage = new Set(
			snapshot.records.flatMap((record) =>
				record.type === 'turn_started' && record.userMessageId ? [record.userMessageId] : [],
			),
		)
		const shown = messages.flatMap<{
			displayId?: string
			userOrdinal?: number
			messageId?: string
			hidden?: true
			/** A turn begins here: a page of history starts at one of these where it can. */
			starts?: true
			/** The model no longer holds it, so it cannot be forked or rewound from. */
			shortened?: true
			role: 'user' | 'assistant'
			content: string | null
			phase?: 'commentary' | 'final_answer'
			textParts?: AssistantTextPart[]
			time?: { at: number; source: 'journal' }
			stopReason?: 'cancelled'
			cutOff?: true
			turnId?: string
			seq?: number
			attachmentRefs?: ReturnType<typeof historyAttachmentRefs>
			citations?: Citation[]
			command?: true
			pasted?: { start: number; end: number }[]
			notice?: MessageNotice
		}>((message) => {
			if (message.role === 'assistant') {
				if (!ownedPal) {
					// A tool-only assistant has no public message body or media.
					if (message.content === null && message.toolCalls?.length) return []
					// Words said before a tool ran are narration of the work, folded with it as they
					// were live; a message that stored no phase of its own is read that way.
					const phase =
						storedAssistantPhase(message) ??
						(message.toolCalls?.length && message.content?.trim() ? 'commentary' : undefined)
					const textParts = storedTextParts(message)
					return [
						{
							messageId: message.id,
							role: message.role,
							content: message.content,
							...(phase ? { phase } : {}),
							...(textParts ? { textParts } : {}),
							...(historyCitations(message) ? { citations: historyCitations(message) } : {}),
							...(messageTime(message.id, message.role)
								? { time: messageTime(message.id, message.role) }
								: {}),
						},
					]
				}
				if (message.id && cancelled?.get(message.id) === message.content) return []
				const content = palPublicAssistantText(message)
				return content === undefined
					? []
					: [
							{
								messageId: message.id,
								role: message.role,
								content,
								...(messageTime(message.id, message.role)
									? { time: messageTime(message.id, message.role) }
									: {}),
							},
						]
			}
			if (message.role === 'user') userOrdinal += 1
			if (
				!ownedPal &&
				message.role === 'user' &&
				message.id &&
				// A turn the app opened itself: an Overview's first, a report, or a goal's own.
				(message.source?.type === 'goal-round' ||
					(message.source?.type === 'runtime-context' &&
						(message.source.kind === 'turn-context' ||
							message.source.kind === 'task-completion'))) &&
				startedByMessage.has(message.id)
			)
				return [
					{
						messageId: message.id,
						role: message.role,
						content: '',
						hidden: true,
						starts: true,
					},
				]
			const attachmentRefs = ownedPal ? [] : historyAttachmentRefs(message)
			const position =
				!held || message.role !== 'user'
					? userOrdinal
					: message.id
						? held.get(whole?.aliases.get(message.id) ?? message.id)
						: undefined
			// The record of a command the person ran is theirs to read, like what they wrote.
			return message.role === 'user' &&
				(!message.source ||
					isOperatorShellMessage(message) ||
					(message.source.type === 'runtime-context' && message.source.kind === 'steering'))
				? [
						{
							// Fork seeds have no journal message ids. Use a stable display identity
							// for their prompt actions, while keeping journal anchors separate.
							messageId: message.id,
							...(!ownedPal && !message.id
								? {
										displayId: `summary:${userOrdinal}:${createHash('sha256').update(message.content).digest('hex')}`,
									}
								: {}),
							...(includeForkPositions && position !== undefined ? { userOrdinal: position } : {}),
							...(position === undefined ? { shortened: true as const } : {}),
							...(!message.source || isOperatorShellMessage(message)
								? { starts: true as const }
								: {}),
							...(attachmentRefs.length ? { attachmentRefs } : {}),
							// A message that only names things with `@` also carries text for the model.
							...(message.commandText && !message.commandText.startsWith('<mentioned-')
								? { command: true as const }
								: {}),
							...(message.pasted?.length
								? { pasted: message.pasted.map(({ start, end }) => ({ start, end })) }
								: {}),
							...(message.notice ? { notice: message.notice } : {}),
							role: message.role,
							content: message.content,
							...(messageTime(message.id, message.role)
								? { time: messageTime(message.id, message.role) }
								: {}),
						},
					]
				: []
		})
		if (!ownedPal) {
			// Display-only: a stopped or cut partial reply has no committed message to fold.
			const stopped = unfinishedAssistantReplies(snapshot.records)
			// A turn whose message went back to the person leaves nothing behind, partial reply included.
			const withdrawn = withdrawnTurns(snapshot.records)
			for (const reply of stopped.replies) {
				if (withdrawn.has(reply.turnId)) continue
				let at = -1
				// A stopped reply ends its turn. One the turn wrote on after, cut or ended
				// for a message, stands where it happened.
				if (!reply.cutOff && !reply.wentOn)
					for (let index = 0; index < shown.length; index++)
						if ((shown[index]?.turnId ?? stopped.turnOf(shown[index]?.messageId)) === reply.turnId)
							at = index
				if (at < 0)
					for (let index = 0; index < shown.length; index++) {
						const seq = shown[index]?.seq ?? stopped.seqOf(shown[index]?.messageId)
						if (seq !== undefined && seq < reply.startSeq) at = index
					}
				shown.splice(at + 1, 0, {
					messageId: reply.messageId,
					role: 'assistant',
					content: reply.content,
					...(reply.phase ? { phase: reply.phase } : {}),
					...(reply.textParts ? { textParts: reply.textParts } : {}),
					...(reply.citations ? { citations: reply.citations } : {}),
					...(reply.time ? { time: reply.time } : {}),
					...(reply.cutOff ? { cutOff: true as const } : { stopReason: 'cancelled' as const }),
					turnId: reply.turnId,
					seq: reply.startSeq,
				})
			}
		}
		return { shown, messages: snapshot.messages }
	}
	/**
	 * What limits a conversation's window when the figure comes from its log: the open engine's
	 * own answer where one holds it, else the saved settings.
	 */
	const storedLimits = (id: string, modelKey: string | undefined, modelWindow: number) =>
		autoCompactOf?.(id, modelWindow, modelKey) ?? {
			limits: savedContextLimits({ cwd, modelKey, modelWindow }),
			setting: undefined,
		}
	/** Answers `namzu/conversations/history`. */
	const history = async (params: Record<string, unknown>) => {
		return withReadScope(async (state) => {
			const id = await ownedSessionIn(params, state)
			const ownedPal = Boolean(palAtWorkspace(cwd, state.root))
			if (params.archived !== undefined && typeof params.archived !== 'boolean')
				throw new Error('Invalid archive flag.')
			const before = params.before
			if (
				before !== undefined &&
				(typeof before !== 'number' || !Number.isSafeInteger(before) || before < 0)
			)
				throw new Error('Invalid history position.')
			const snapshot = await loadConversationSnapshot(state, asSessionId(id), { kept: true })
			const verifyArchive = params.archived !== undefined
			if (verifyArchive && (ownedPal || params.archived !== snapshot.facts.archived))
				throw new Error('This conversation’s archive status changed. Search again.')
			const { shown, messages } = await shownConversation(
				state,
				id,
				!ownedPal && params.includeForkPositions === true,
				snapshot,
				ownedPal,
			)
			const { page, start } = newestPage(shown, before, params.fullLastPrompt === true)
			const retained = page.map((row) => ({
				messageId: row.messageId,
				role: row.wire.role,
			}))
			// Asked for when a message is gone back to: why one of these cannot be rewound to.
			const held = snapshot.messages.flatMap((message, at) => (message.role === 'user' ? [at] : []))
			const byId = new Map(
				held.flatMap((at) => {
					const id = snapshot.messages[at]?.id
					return id ? [[id as string, at] as const] : []
				}),
			)
			const refusalAt = rewindRefusals(snapshot.messages, snapshot.records)
			const rows = page.map((row) => {
				// The app reads its pages without positions; a saved message is found by its id.
				const position = row.wire.userOrdinal
				const at =
					position === undefined
						? row.wire.role === 'user' && !row.wire.shortened
							? byId.get(row.wire.messageId ?? '')
							: undefined
						: held[position]
				const refusal = at === undefined ? undefined : refusalAt(at)
				return refusal ? { ...row.wire, rewindRefusal: refusal } : row.wire
			})
			const partial = start > 0 || page.some((row) => row.wire.clipped)
			// What holds for the conversation now goes with its newest page only.
			const latest = before === undefined
			// What an undo or redo of a rewind left behind says nothing of the conversation now.
			const standing = standingRecords(snapshot.records)
			const stored = ownedPal || !latest ? null : storedContext(standing, messages)
			const cost = stored
				? await readDesktopSavedCost(
						state.paths.sessionLog({ sessionId: asSessionId(id) }),
						snapshot.records,
					).catch(() => undefined)
				: undefined
			const lastTurn = latest ? lastTurnStatus(standing) : undefined
			const started = latest
				? snapshot.records.find((record) => record.type === 'session_started')
				: undefined
			// The worktree the conversation works in, so an app that did not make it shows that
			// folder. An unreadable record is not told here; every open of the conversation says it.
			let worktree: ConversationCheckout | undefined
			if (latest && !ownedPal) {
				try {
					worktree = readCheckoutRecord(sessionDirOf(state, id))
				} catch {
					worktree = undefined
				}
			}
			return {
				...(worktree
					? {
							worktree: {
								label: worktree.label,
								path: worktree.path,
								branch: worktree.branch,
								...(worktree.baseBranch !== undefined ? { baseBranch: worktree.baseBranch } : {}),
							},
						}
					: {}),
				...(verifyArchive
					? {
							conversation: {
								title: displayTitleOf(snapshot.facts),
								updatedAt: snapshot.facts.updatedAt,
								harness: savedHarness(snapshot.facts.started.harness?.engineId),
							},
						}
					: {}),
				messages: rows,
				partial,
				// How many rows stand before these: 0 means the conversation starts here.
				start,
				...(!ownedPal
					? {
							work: {
								...historyWork(
									standing,
									retained,
									{ all: shown, start },
									standing.some(
										(record) =>
											(record.type === 'compaction' &&
												record.strategy !== 'fork' &&
												record.strategy !== EDIT_COMPACTION_STRATEGY) ||
											record.type === 'message_edited',
									),
									recordedJobEnds(snapshot.records, {
										paths: state.paths,
										sessionId: asSessionId(id),
									}),
								),
								...rewindWork(
									// A rewind inside a large copy is placed by what the copy holds.
									snapshot.records.some((record) => record.type === 'conversation_rewind')
										? await withSpilledCopies(state, asSessionId(id), snapshot.records)
										: snapshot.records,
									retained,
									{ all: shown, start },
								),
							},
						}
					: {}),
				// Display reads from the log: no engine is started to answer them.
				...(stored
					? {
							usage: {
								...historyUsage(stored),
								// The ring is measured against the window the conversation is summarised at.
								contextWindowTokens: limitedWindow(
									stored.windowTokens,
									storedLimits(
										id,
										lastStoredModelKey(snapshot.records, messages),
										stored.windowTokens,
									).limits.sizeTokens,
								),
								...cost,
							},
						}
					: {}),
				...(lastTurn ? { lastTurn } : {}),
				...(started?.type === 'session_started' ? { environment: { cwd: started.cwd } } : {}),
			}
		})
	}
	/**
	 * The newest page of a long conversation as `history` will show it, read from the end of its log:
	 * for an application that draws it while the whole log is read. Null where only the whole log tells
	 * all of that page, which is asked for all the same.
	 */
	const recent = (params: Record<string, unknown>) =>
		withReadScope(async (state) => {
			const sessionId = asSessionId(await ownedSessionIn(params, state))
			if (palAtWorkspace(cwd, state.root)) return null
			const file = conversationLogPath(state, sessionId)
			// A log of this folder that says it is another project's is not told from its end either.
			if ((await readSessionStart(file, sessionId))?.projectId !== state.projectId) return null
			const { readRecentRecords } = await import('../integrations/sessions/recent-records.js')
			const records = await readRecentRecords(file, sessionId)
			if (!records) return null
			const log = openConversationLog(state, sessionId)
			const messages = await foldSessionMessages(records, {
				readSpill: (ref) => log.readSpill(ref),
			})
			const { shown } = await shownConversation(
				state,
				sessionId,
				false,
				{ messages, records },
				false,
			)
			const { page, start } = newestPage(shown)
			// Less than `history` will show: what it adds above would move the words being read.
			if (start === 0) return null
			const retained = page.map((row) => ({
				messageId: row.messageId,
				role: row.wire.role,
			}))
			const ends = recordedJobEnds(records, { paths: state.paths, sessionId })
			return {
				messages: page.map((row) => row.wire),
				work: historyWork(standingRecords(records), retained, { all: shown, start }, false, ends),
			}
		})
	return {
		withReadScope,
		ownedSessionIn,
		shownConversation,
		storedLimits,
		history,
		recent,
	}
}
