import type { ThreadState } from '../shared/projection.js'
import type { AgentTranscriptPage, LiveAgentActivity } from '../shared/protocol.js'
import { isDelegateTool } from './tool-transcript-presentation.js'
import type { TranscriptTurn } from './transcript-layout.js'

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
 * Where a finished subagent's result came back to the conversation: the first reply line the
 * conversation wrote after the agent ended gets a "Report from subagent" row above it. Keyed by
 * the message's index; an agent still working, or one whose end this conversation has not seen
 * (a saved record), has no row.
 */
export function reportRowsBefore(
	thread: ThreadState,
	group: Pick<TranscriptTurn, 'segments'>,
	live: ReadonlyMap<string, LiveAgentActivity> | undefined,
): Map<number, { child: string; title: string }[]> {
	const rows = new Map<number, { child: string; title: string }[]>()
	if (!live) return rows
	const ordered = group.segments.flatMap((segment) => [
		...segment.user.map((entry) => ({ entry, answer: false })),
		...segment.activity.map((entry) => ({ entry, answer: false })),
		...segment.answer.map((entry) => ({ entry, answer: true })),
	])
	ordered.forEach(({ entry }, position) => {
		if (entry.kind !== 'tool') return
		const tool = thread.tools[entry.id]
		if (!tool || !isDelegateTool(tool)) return
		const recorded =
			tool.childSessionId ??
			(tool.facts?.kind === 'delegate' ? tool.facts.childSessionId : undefined)
		const agent = recorded ? live.get(`session:${recorded}`) : live.get(`tool:${tool.toolCallId}`)
		const child = agent?.sessionId ?? recorded
		if (!agent || agent.running || agent.completedAt === undefined || !child) return
		for (const later of ordered.slice(position + 1)) {
			if (!later.answer || later.entry.kind !== 'message') continue
			const message = thread.messages[later.entry.index]
			if (message?.role !== 'assistant' || !message.text.trim()) continue
			if ((message.time?.at ?? 0) < agent.completedAt) continue
			const found = rows.get(later.entry.index) ?? []
			found.push({
				child,
				title:
					agent.title ??
					(tool.facts?.kind === 'delegate' ? tool.facts.description : undefined) ??
					'Subagent',
			})
			rows.set(later.entry.index, found)
			return
		}
	})
	return rows
}

/** A page that is still being written reads as a reply in progress: no failure, the working line on. */
export function asWorking(thread: ThreadState): ThreadState {
	const current = thread.turns[thread.turn]
	const turns = current
		? {
				...thread.turns,
				[thread.turn]: { ...current, stopReason: undefined, reason: undefined, error: undefined },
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
