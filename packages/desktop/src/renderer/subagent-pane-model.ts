import type { ThreadState } from '../shared/projection.js'
import type { AgentTranscriptPage, ChatMessage, LiveAgentActivity } from '../shared/protocol.js'

/** 41200 reads as "41.2K"; below a thousand the number stands as it is. */
export function formatTokens(count: number): string {
	if (count < 1000) return String(Math.max(0, Math.round(count)))
	if (count < 1_000_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}K`
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

/** 11 seconds reads "11s"; a minute and more reads "1m 5s". Some work, however brief, never reads "0s". */
export function formatDuration(ms: number): string {
	const total = ms > 0 && ms < 1000 ? 1 : Math.max(0, Math.floor(ms / 1000))
	if (total < 60) return `${total}s`
	const minutes = Math.floor(total / 60)
	if (minutes < 60) return `${minutes}m ${total % 60}s`
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

export function footerText(stats: {
	toolCalls: number
	tokens: number
	durationMs: number
}): string {
	const calls = `${stats.toolCalls} tool ${stats.toolCalls === 1 ? 'call' : 'calls'}`
	return `${calls} · ${formatTokens(stats.tokens)} tokens · ${formatDuration(stats.durationMs)}`
}

export function chipText(count: number): string {
	return `${count} ${count === 1 ? 'subagent' : 'subagents'} working`
}

/** The agents still working, once each: the live rows carry the same child under two keys. */
export function workingAgents(live: ReadonlyMap<string, LiveAgentActivity> | undefined) {
	const seen = new Set<string>()
	const rows: LiveAgentActivity[] = []
	for (const row of live?.values() ?? []) {
		if (!row.running || !row.sessionId || seen.has(row.sessionId)) continue
		seen.add(row.sessionId)
		rows.push(row)
	}
	return rows
}

export type ComposerState = 'open' | 'hidden' | 'busy'

/**
 * Whether the person can write to this agent: only while it works. A finished agent has no input
 * (the conversation's own agent restarts it by writing to it, and the box returns then); one the
 * person stopped or one saved from an earlier launch is never written to.
 */
export function composerState(
	page: Pick<AgentTranscriptPage, 'running' | 'status' | 'stoppedBy' | 'replayed'> | undefined,
	options: { supported: boolean; sending?: boolean },
): ComposerState {
	if (!page || !options.supported || page.replayed || page.stoppedBy === 'user') return 'hidden'
	if (!page.running) return 'hidden'
	return options.sending ? 'busy' : 'open'
}

export function stoppedLabel(
	page: Pick<AgentTranscriptPage, 'stoppedBy' | 'status'>,
): string | undefined {
	return page.stoppedBy === 'user' || page.status === 'cancelled' ? 'Stopped' : undefined
}

export const linesHolding = (lines: readonly string[], text: string) =>
	lines.filter((line) => line.includes(text)).length

/** The engine cuts the rows of an agent's transcript to this many characters. */
const ROW_TEXT_MAX = 4_000

/** A message the person wrote in the panel, until the agent's transcript holds its row. */
export interface PaneSend {
	id: number
	/** Cut as the row will be. */
	text: string
	sentAt: number
	/** The rows already read at Enter: none of them can be this message. */
	known: ReadonlySet<string>
	/** The words the brief carried at Enter, `''` for none; absent while it had not been read. */
	carried?: string | undefined
	/** The whole transcript had been read at Enter, so a new row without a time is newer than it. */
	whole: boolean
	/** `queued` once the engine has taken it. */
	state: 'sending' | 'queued'
}

/** What a message being sent now remembers of what has been read so far. */
export function paneSend(
	id: number,
	text: string,
	pages: ReadonlyMap<number, AgentTranscriptPage>,
	sentAt: number,
): PaneSend {
	const known = new Set<string>()
	for (const page of pages.values())
		for (const message of page.messages) if (message.messageId) known.add(message.messageId)
	const last = pages.size > 0 ? pages.get(Math.max(...pages.keys())) : undefined
	return {
		id,
		// As the engine writes it in the row: trimmed, then cut.
		text: text.trim().slice(0, ROW_TEXT_MAX),
		sentAt,
		known,
		carried: pages.has(0) ? (pages.get(0)?.threadWords ?? '') : undefined,
		whole: pages.has(0) && last !== undefined && last.nextCursor === undefined,
		state: 'sending',
	}
}

/**
 * The messages whose row has not been read. Oldest first, each takes at most one row of the person's
 * that is new since its Enter, is exactly its words and is not another's, so an older page or a
 * longer line of someone else's clears nothing, and the same words sent twice need two rows. A
 * closed thread carries the words on in its new brief, where they have no row: that stands for one
 * message, and only when the brief is new since its Enter (other words than were read then, or a
 * conversation that began later), never for one an earlier brief merely happens to repeat.
 */
export function unresolvedSends(
	sends: readonly PaneSend[],
	rows: readonly ChatMessage[],
	brief?: Pick<AgentTranscriptPage, 'threadWords' | 'startedAt'>,
): PaneSend[] {
	// A conversation that carries on keeps its brief, so a later run of it says nothing new.
	const began = brief?.startedAt
	const inBrief = (send: PaneSend) =>
		send.text === brief?.threadWords &&
		((send.carried !== undefined && send.carried !== send.text) ||
			(began !== undefined && began >= send.sentAt))
	const taken = new Set<number>()
	const resolved = new Set<PaneSend>()
	let told = false
	// Those the brief cannot stand for choose their rows first.
	for (const send of [...sends].sort((a, b) => Number(inBrief(a)) - Number(inBrief(b)))) {
		const found = rows.findIndex(
			(row, index) =>
				!taken.has(index) &&
				row.role === 'user' &&
				!(row.messageId && send.known.has(row.messageId)) &&
				row.text === send.text &&
				(row.time ? row.time.at >= send.sentAt : send.whole),
		)
		if (found >= 0) taken.add(found)
		else if (!told && inBrief(send)) told = true
		else continue
		resolved.add(send)
	}
	return sends.filter((send) => !resolved.has(send))
}

/**
 * When a working agent's clock began: its present run, less what its earlier runs worked. Undefined
 * when the page does not say.
 */
export function workingSince(
	page: Pick<AgentTranscriptPage, 'startedAt' | 'runStartedAt' | 'activeBeforeMs'>,
): number | undefined {
	const began = page.runStartedAt ?? page.startedAt
	return began === undefined ? undefined : began - (page.activeBeforeMs ?? 0)
}

/** A page that reads the same as the one held keeps the held one's messages and work, so the transcript is not drawn again. */
export function steady(
	old: AgentTranscriptPage | undefined,
	page: AgentTranscriptPage,
): AgentTranscriptPage {
	if (
		!old ||
		JSON.stringify([old.messages, old.work]) !== JSON.stringify([page.messages, page.work])
	)
		return page
	return { ...page, messages: old.messages, work: old.work }
}

/**
 * A page that is still being written reads as a reply in progress: no failure, the working line on,
 * its clock from `startedAt` and none without it.
 */
export function asWorking(thread: ThreadState, startedAt?: number): ThreadState {
	const current = thread.turns[thread.turn]
	// A later page can hold no message that opened a turn: the clock still has its start.
	const turns =
		current || startedAt !== undefined
			? {
					...thread.turns,
					[thread.turn]: {
						...current,
						stopReason: undefined,
						reason: undefined,
						error: undefined,
						startedAt,
					},
				}
			: thread.turns
	return {
		...thread,
		running: true,
		turns,
		stopReason: undefined,
		reason: undefined,
		error: undefined,
	}
}
