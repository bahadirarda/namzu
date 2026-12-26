import { resolveNamzuHome } from '../../session/home.js'
import { type SessionIndex, openSessionIndex } from '../../store/session-index/index.js'
import {
	DiskSessionLog,
	type SessionLease,
	type SessionLog,
	turnHolder,
} from '../../store/session-log/index.js'
import { NamzuError } from '../../types/errors/index.js'
import type { SessionId, TurnId } from '../../types/ids/index.js'
import { type ToolMessage, createToolMessage } from '../../types/message/index.js'
import { TurnInProgressError } from '../../types/session/turn.js'
import { readToolExecutions } from './tool-executions.js'

/** How a session-level operation finds the session's log. */
export interface SessionLocatorOptions {
	/** Use this log directly. */
	readonly log?: SessionLog
	/** Otherwise resolve the log through this index. */
	readonly index?: SessionIndex
	/** Otherwise open the index under this home. Defaults to `resolveNamzuHome()`. */
	readonly home?: string
	/** A lease the caller already holds. Absent: the lease is claimed and released around the append. */
	readonly lease?: SessionLease
}

/** Options for {@link abandonTurn}. */
export interface AbandonTurnOptions extends SessionLocatorOptions {
	/**
	 * The caller gives the turn's messages back to the person, for instance by
	 * putting the prompt back in a message box to send again. The abandoned
	 * turn then contributes no message to the next turn's context, so the
	 * provider does not see that prompt twice. The records stay in the log.
	 * Absent (the default): the turn's messages stay in the context.
	 */
	readonly withdrawMessages?: boolean
}

/** Lease time-to-live for a lease a session-level operation claims for one append. */
const OPERATION_LEASE_TTL_MS = 30_000

/**
 * The log a session-level operation acts on: the one given, or the one the
 * index files the session under.
 */
export async function locateSessionLog(
	sessionId: SessionId,
	options: Omit<SessionLocatorOptions, 'lease'> = {},
): Promise<SessionLog> {
	if (options.log) {
		if (options.log.sessionId !== sessionId) {
			throw new NamzuError({
				code: 'invalid_config',
				message: `The log given belongs to session ${options.log.sessionId}, not ${sessionId}.`,
				details: { sessionId, logSessionId: options.log.sessionId },
			})
		}
		return options.log
	}
	const index =
		options.index ?? (await openSessionIndex({ home: options.home ?? resolveNamzuHome() }))
	try {
		const session = await index.getSession(sessionId)
		if (!session) {
			throw new NamzuError({
				code: 'not_found',
				message: `Session ${sessionId} is not in the session index.`,
				details: { sessionId },
			})
		}
		return new DiskSessionLog({
			sessionId,
			file: session.logPath,
			sessionDir: session.logPath.replace(/\.jsonl$/, ''),
		})
	} finally {
		if (!options.index) index.close()
	}
}

/**
 * Run `operation` under the session's writer lease: the caller's, or one
 * claimed for the operation and released after it. A session leased by a
 * live writer is refused rather than waited for.
 */
export async function withSessionLease<T>(
	log: SessionLog,
	lease: SessionLease | undefined,
	operation: (lease: SessionLease) => Promise<T>,
): Promise<T> {
	if (lease) return operation(lease)
	const claimed = await log.claim({
		holder: turnHolder(log.sessionId),
		ttlMs: OPERATION_LEASE_TTL_MS,
	})
	if (!claimed) {
		const active = await log.activeTurn()
		if (active?.state === 'running') {
			throw new TurnInProgressError({
				sessionId: log.sessionId,
				activeTurnId: active.turnId,
				state: active.state,
			})
		}
		throw new NamzuError({
			code: 'invalid_config',
			message: `Session ${log.sessionId} is leased by a live writer; pass its lease, or wait for it to finish.`,
			details: { sessionId: log.sessionId },
		})
	}
	try {
		return await operation(claimed)
	} finally {
		await log.release(claimed).catch(() => undefined)
	}
}

/**
 * Close a session's active turn without resuming it: appends
 * `turn_failed{ error.code: 'abandoned', reason }` and frees the session for
 * its next turn. The only other way out of a paused turn is `resumeSession`.
 *
 * A running turn is refused with `TurnInProgressError`: it is cancelled by
 * its own process, not abandoned from outside.
 */
export async function abandonTurn(
	sessionId: SessionId,
	turnId: TurnId,
	reason: string,
	options: AbandonTurnOptions = {},
): Promise<void> {
	const log = await locateSessionLog(sessionId, options)
	await withSessionLease(log, options.lease, (lease) =>
		log.abandonTurn(lease, turnId, reason, {
			...(options.withdrawMessages ? { withdrawMessages: true } : {}),
		}),
	)
}

/**
 * Close a turn a process left open, keeping what its last calls had already
 * answered. A batch's results enter the conversation together, after its last
 * call; a turn that stopped part-way has them only as execution records, and
 * closing it alone would leave the next turn to be told their outcome is
 * unknown. Calls with no recorded completion stay that way.
 */
export async function abandonTurnKeepingResults(
	log: SessionLog,
	turnId: TurnId,
	reason: string,
): Promise<void> {
	await withSessionLease(log, undefined, async (lease) => {
		// What cannot be read back stays unknown; the turn is closed all the same.
		const toolResults = await finishedResults(log, turnId).catch(() => [])
		await log.abandonTurn(lease, turnId, reason, { toolResults })
	})
}

/** The recorded results of the last batch's calls that the conversation does not hold yet. */
async function finishedResults(log: SessionLog, turnId: TurnId): Promise<ToolMessage[]> {
	const messages = await log.messages()
	// Only results that would follow their calls directly: with anything else
	// after them they would answer nothing.
	let at = messages.length - 1
	while (at >= 0 && messages[at]?.role === 'tool') at--
	const asked = messages[at]
	if (asked?.role !== 'assistant' || !asked.toolCalls?.length) return []
	const answered = new Set(
		messages.slice(at + 1).flatMap((m) => (m.role === 'tool' ? [m.toolCallId] : [])),
	)
	// Only a completion recorded in the latest step is this batch's: a provider
	// may use a call id again, and compaction may have dropped its earlier use.
	const latest = await completedInLatestStep(log, turnId)
	const open = asked.toolCalls.filter((call) => !answered.has(call.id) && latest.has(call.id))
	if (open.length === 0) return []
	const { complete, records } = await readToolExecutions(
		log,
		turnId,
		open.map((call) => call.id),
	)
	if (!complete) return []
	return open.flatMap((call) => {
		const done = records.get(call.id)
		return done?.status === 'completed' && done.toolName === call.function.name
			? [createToolMessage(done.result, call.id, done.isError)]
			: []
	})
}

async function completedInLatestStep(
	log: SessionLog,
	turnId: TurnId,
): Promise<ReadonlySet<string>> {
	const ids = new Set<string>()
	for await (const { record } of log.read({ mode: 'tolerant' })) {
		if (record.turnId !== turnId) continue
		if (record.type === 'iteration_started') ids.clear()
		else if (record.type === 'tool_completed') ids.add(record.toolUseId)
	}
	return ids
}
