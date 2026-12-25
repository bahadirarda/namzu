/**
 * A reply that did not finish: the program closed, was killed or crashed before the reply ended, or
 * the service failed and the reply paused.
 *
 * Opening such a conversation says so in one line and offers to go on. Nothing runs by itself: the
 * reply may be old, and going on may run tools.
 *
 * A reply whose process is gone goes on as a new one that reads the whole conversation. Its last
 * saved step lacks what came after it (calls that were made, what the person added), and resuming
 * from there would take that out of the conversation for good.
 */

import {
	DiskSessionLog,
	DiskSessionTokenBudgetStore,
	type Message,
	type SessionId,
	type SessionRecord,
	SessionTokenBudget,
	type TurnId,
	abandonTurn,
	createToolMessage,
	isLeaseLive,
	parseTurnHolder,
	readSessionLease,
	turnHolder,
} from '@namzu/sdk'
import { type TurnGuards, ranMs, resolveTurnGuards } from '../config/turn-guards.js'
import { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import { type CliSessions, readConversationRecords } from '../integrations/sessions/store.js'
import { activeRunOf } from '../schedule/park.js'
import { conversationInUseSentence, minutesUntilFree } from './conversation-in-use.js'
import { primaryKeyLabel } from './keymap.js'

const UNFINISHED_REPLY_LINE =
	'The last reply did not finish. Press Enter, or type /resume, to go on from where it stopped.'
const UNSAVED_REPLY_LINE =
	'The last reply did not finish, and nothing of it was saved. Send a message to go on.'
const SCHEDULED_REPLY_LINE =
	'This reply belongs to a scheduled run, so it is left to its task. /schedule shows it.'
const SPENT_REPLY_LINE =
	'The last reply had used up its limits, so it was not continued. Send a message to start a new one.'
/** With something in the box, Enter is the box's: say what each way does. */
const lineBesideDraft = (): string =>
	`The last reply did not finish. Sending what is in the box starts a new reply. To go on with the last one first, set the box aside with ${primaryKeyLabel('chat:stash')}, then press Enter.`

/**
 * What the model is told, after the conversation as it was saved, when a reply whose process is
 * gone is continued. A call with no recorded result already reads as "outcome unknown" there.
 */
export const CUT_REPLY_CONTINUATION =
	'Your last reply was cut off before it finished: the program was closed or stopped. Continue it from where it stopped. A tool call with no known outcome may have run: check what it did before making it again, unless it only reads.'

export interface UnfinishedReply {
	readonly line: string
	/** The turn Enter continues; absent when there is nothing of it to go on with. */
	readonly turnId?: string
}

/**
 * What to say about an opened conversation whose last reply did not finish, or `undefined` when
 * there is nothing to say: the reply ended, something still runs it, or it waits for an answer or
 * for a scheduled run, which keep their own way on.
 */
export async function unfinishedReply(
	sessions: CliSessions,
	sessionId: SessionId,
	journal?: readonly SessionRecord[],
	holdsDraft?: boolean,
): Promise<UnfinishedReply | undefined> {
	const records =
		journal ?? (await readConversationRecords(sessions, sessionId, 'tolerant'))?.records
	const facts = records && conversationFactsOf(sessionId, records)
	const active = facts?.activeTurn
	if (!records || !facts || !active) return undefined
	if (facts.pendingDecisions(active.turnId).size > 0) return undefined
	if (active.paused) {
		// Only a pause the service caused: a tool waiting for the person is not a cut reply.
		const pause = facts.latestPause(active.turnId)
		if (!pause?.providerError || pause.handoff) return undefined
	}
	const lease = await leaseOf(sessions, sessionId)
	if (lease && isLeaseLive(lease, Date.now())) {
		// A holder for another tail is a short whole-conversation operation, not this reply.
		const holder = parseTurnHolder(lease.holder)
		if (!holder || holder.turnId === active.turnId) return undefined
	}
	if (activeRunOf(sessions.root, sessionId)) return undefined
	if (!records.some((record) => record.type === 'message' && record.turnId === active.turnId))
		return { line: UNSAVED_REPLY_LINE }
	return {
		line: holdsDraft ? lineBesideDraft() : UNFINISHED_REPLY_LINE,
		turnId: active.turnId,
	}
}

/**
 * The person's message the reply of `turnId` answers: the one its turn began with or, for a turn
 * that went on from a cut one, what was queued for it, else what the cut turn answered. One written
 * while a reply worked is not what was asked.
 */
export async function askedOf(
	sessions: Pick<CliSessions, 'paths'>,
	sessionId: SessionId,
	records: readonly SessionRecord[],
	turnId: string,
): Promise<Message | undefined> {
	const log = DiskSessionLog.at(sessions.paths, { sessionId })
	// A long message's record holds a preview; its words and pasted ranges are in the spill.
	// A spill that cannot be read leaves the preview: an older, replaced message may have lost it.
	const wholeOf = async (record: Extract<SessionRecord, { type: 'message' }>): Promise<Message> =>
		record.spill
			? await log
					.readSpill(record.spill)
					.then((body) => JSON.parse(body) as Message)
					.catch(() => record.content as Message)
			: (record.content as Message)
	let wanted = turnId
	for (;;) {
		let start: string | undefined
		let previous: string | undefined
		for (const record of records) {
			if (record.type !== 'turn_started') continue
			if (record.turnId === wanted) {
				start = record.userMessageId
				break
			}
			previous = record.turnId
		}
		let asked: Message | undefined
		let own = false
		let goesOn = false
		for (const record of records) {
			if (record.type !== 'message') continue
			const first = record.messageId === start
			if (record.role === 'user') {
				const message = (await wholeOf(record)) as Extract<Message, { role: 'user' }>
				if (message.source === undefined) {
					asked = message
					own ||= record.turnId === wanted
				} else if (first) {
					goesOn = message.source.type === 'runtime-context' && message.source.kind === 'reminder'
				}
			}
			if (first) break
		}
		// A turn that only carried the runtime's reminder answers what the cut one did.
		if (!goesOn || own || previous === undefined) return start ? asked : undefined
		wanted = previous
	}
}

/**
 * How the active turn goes on when the person asks for it: from its saved step, as a pause does; in
 * a new reply that reads the whole conversation; or not from here, with why.
 */
export type Continuation =
	| { readonly from: 'saved-step' | 'whole-conversation' | 'nothing-saved' }
	| { readonly from: 'nowhere'; readonly why: string }

export async function continuationOf(
	sessions: CliSessions,
	sessionId: SessionId,
	turn: { readonly turnId: string; readonly paused: boolean },
): Promise<Continuation> {
	// A run its scheduler is still on, waiting out a service or working, is the scheduler's: going on
	// with it from here would run it under this terminal's permissions, beside the scheduler. One
	// waiting for an answer is answered here, under its job's rules.
	const owner = activeRunOf(sessions.root, sessionId)
	if (owner?.run.status === 'running') return { from: 'nowhere', why: SCHEDULED_REPLY_LINE }
	const records = (await readConversationRecords(sessions, sessionId, 'tolerant'))?.records ?? []
	// A pause goes on from its saved step, unless what was said to the reply came after that step:
	// going on from there would take it out of the conversation.
	if (turn.paused && !saidSinceSavedStep(sessionId, records, turn.turnId))
		return { from: 'saved-step' }
	const minutes = minutesUntilFree(await leaseOf(sessions, sessionId), Date.now())
	if (minutes !== undefined) return { from: 'nowhere', why: conversationInUseSentence(minutes) }
	if (owner)
		return turn.paused ? { from: 'saved-step' } : { from: 'nowhere', why: SCHEDULED_REPLY_LINE }
	if (!records.some((record) => record.type === 'message' && record.turnId === turn.turnId))
		return { from: 'nothing-saved' }
	const spent = await ledgerSpend(sessions, sessionId, turn.turnId)
	if (limitsLeft(records, turn.turnId, spent) === 'spent')
		return { from: 'nowhere', why: SPENT_REPLY_LINE }
	return { from: 'whole-conversation' }
}

/**
 * Close the cut turn that is about to be continued, holding the writer lease, and only if it is
 * still the conversation's active turn. Returns what the new reply starts with: the results its
 * calls recorded that no message holds yet, what is left of its limits and how long it had
 * run. `undefined` when
 * something else has happened to the conversation meanwhile: nothing is written then.
 */
export async function closeCutReply(
	sessions: CliSessions,
	sessionId: SessionId,
	turnId: string,
): Promise<
	{ readonly results: Message[]; readonly limits?: TurnGuards; readonly ranMs: number } | undefined
> {
	const log = DiskSessionLog.at(sessions.paths, { sessionId })
	const lease = await log.claim({ holder: turnHolder(sessionId), ttlMs: 30_000 })
	if (!lease) return undefined
	try {
		const read = await readConversationRecords(sessions, sessionId, 'tolerant')
		if (read?.activeTurn?.turnId !== turnId) return undefined
		const limits = limitsLeft(
			read.records,
			turnId,
			await ledgerSpend(sessions, sessionId, turnId as TurnId),
		)
		if (limits === 'spent') return undefined
		// Read before the turn is closed: the record that closes it is written now,
		// and the time the program was closed is not time worked.
		const ran = ranMs(read.records, turnId)
		await abandonTurn(
			sessionId,
			turnId as TurnId,
			'This reply was cut off; it goes on in a new one.',
			{ log, lease },
		)
		return {
			results: recordedResults(read.records, turnId),
			...(limits ? { limits } : {}),
			ranMs: ran,
		}
	} finally {
		await log.release(lease).catch(() => undefined)
	}
}

/** The runtime messages that carry somebody else's words or news into a reply. */
const SAID_TO_THE_REPLY: ReadonlySet<string> = new Set([
	'steering',
	'person-message',
	'channel-message',
	'peer-message',
	'peer-notice',
	'host-observation',
	'task-completion',
	'job-exit',
])

/** Whether a message to the model was recorded after the step a provider pause would resume from. */
function saidSinceSavedStep(
	sessionId: SessionId,
	records: readonly SessionRecord[],
	turnId: string,
): boolean {
	const facts = conversationFactsOf(sessionId, records)
	const pause = facts?.latestPause(turnId)
	if (!pause?.providerError || pause.handoff || facts?.pendingDecisions(turnId).size) return false
	const saved = records.findIndex(
		(record) => record.type === 'checkpoint_written' && record.checkpointId === pause.checkpointId,
	)
	return (
		saved >= 0 &&
		records.slice(saved + 1).some((record) => {
			if (record.type !== 'message' || record.turnId !== turnId || record.role !== 'user')
				return false
			const { source } = record.content as Extract<Message, { role: 'user' }>
			// What the running reply writes itself (reminders, context entries, its own
			// nudges) and the project's instructions are written again by the run that
			// goes on. What a person said, and a notice delivered to the reply, count.
			if (source?.type === 'project-instructions') return false
			return source?.type !== 'runtime-context' || SAID_TO_THE_REPLY.has(source.kind)
		})
	)
}

/**
 * Results the last batch of calls recorded before the process ended, for which no message was
 * written yet: a batch's messages are written together, once all of its calls are done.
 */
function recordedResults(records: readonly SessionRecord[], turnId: string): Message[] {
	const open = new Map<string, { name: string; result?: { text: string; isError: boolean } }>()
	for (const record of records) {
		if (!('turnId' in record) || record.turnId !== turnId) continue
		if (record.type === 'message') {
			const content = record.content as Message
			if (content.role === 'tool') open.delete(content.toolCallId)
			if (content.role !== 'assistant' || !content.toolCalls?.length) continue
			open.clear()
			for (const call of content.toolCalls) open.set(call.id, { name: call.function.name })
			continue
		}
		const event = record as SessionRecord & {
			toolUseId?: string
			toolName?: string
			result?: unknown
			isError?: unknown
		}
		const call = event.toolUseId ? open.get(event.toolUseId) : undefined
		if (!call || call.name !== event.toolName) continue
		// A later start makes an earlier result old.
		if (record.type === 'tool_executing') call.result = undefined
		else if (record.type === 'tool_completed' && typeof event.result === 'string')
			call.result = { text: event.result, isError: event.isError === true }
	}
	return [...open].flatMap(([id, { result }]) =>
		result ? [createToolMessage(result.text, id, result.isError)] : [],
	)
}

/**
 * What is left of the limits a cut reply started with: what it used stays used, and only a new
 * message gets a whole allowance. A limit of 0 is no limit.
 */
function limitsLeft(
	records: readonly SessionRecord[],
	turnId: string,
	ledger?: { readonly tokens: number; readonly cost: number },
): TurnGuards | 'spent' | undefined {
	let stored: TurnGuards | undefined
	let calls = 0
	let tokens = 0
	let cost = 0
	for (const record of records) {
		if (!('turnId' in record) || record.turnId !== turnId) continue
		if (record.type === 'turn_started') {
			const { tokenBudget, maxIterations, timeoutMs, costLimitUsd, maxResponseTokens } =
				record.config
			stored = resolveTurnGuards({
				tokenBudget,
				maxIterations,
				timeoutMs,
				costLimitUsd,
				maxResponseTokens,
			})
		}
		if (record.type === 'message' && record.role === 'assistant') calls += 1
		if (record.type === 'token_usage_updated') {
			const {
				budget,
				usage,
				cost: spent,
			} = record as unknown as {
				budget?: { treeTokens: number; treeCost?: { totalCost: number } }
				usage: { totalTokens: number }
				cost: { totalCost: number }
			}
			tokens = budget?.treeTokens ?? usage.totalTokens
			cost = budget?.treeCost?.totalCost ?? spent.totalCost
		}
	}
	if (!stored) return undefined
	// The account holds what children spent after the last figure the reply recorded.
	tokens = Math.max(tokens, ledger?.tokens ?? 0)
	cost = Math.max(cost, ledger?.cost ?? 0)
	const ran = ranMs(records, turnId)
	const { tokenBudget, maxIterations, timeoutMs, costLimitUsd } = stored
	if (
		(tokenBudget > 0 && tokens >= tokenBudget) ||
		(maxIterations > 0 && calls >= maxIterations) ||
		(timeoutMs > 0 && ran >= timeoutMs) ||
		(costLimitUsd !== undefined && cost >= costLimitUsd)
	)
		return 'spent'
	return {
		...stored,
		tokenBudget: tokenBudget && tokenBudget - tokens,
		maxIterations: maxIterations && maxIterations - calls,
		timeoutMs: timeoutMs && timeoutMs - ran,
		...(costLimitUsd !== undefined ? { costLimitUsd: costLimitUsd - cost } : {}),
	}
}

/** What the turn's token account holds as spent by it and everything it delegated. */
async function ledgerSpend(
	sessions: CliSessions,
	sessionId: SessionId,
	turnId: string,
): Promise<{ tokens: number; cost: number } | undefined> {
	try {
		const saved = await new DiskSessionTokenBudgetStore({ paths: sessions.paths }).load({
			rootSessionId: sessionId,
			rootTurnId: turnId as TurnId,
		})
		if (!saved) return undefined
		const account = SessionTokenBudget.restore(saved, { save: async () => {} })
		return { tokens: account.treeTokens, cost: account.treeCost?.totalCost ?? 0 }
	} catch {
		// An account that cannot be read leaves the figures the reply recorded.
		return undefined
	}
}

function leaseOf(sessions: CliSessions, sessionId: SessionId) {
	return readSessionLease(sessions.paths.sessionDir({ sessionId })).catch(() => null)
}
