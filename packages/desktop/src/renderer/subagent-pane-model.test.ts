import { expect, it } from 'vitest'
import { restoreHistoryWork } from '../shared/history-work.js'
import { emptyThread } from '../shared/projection.js'
import type { AgentTranscriptPage, LiveAgentActivity } from '../shared/protocol.js'
import {
	asWorking,
	chipText,
	composerState,
	footerText,
	formatDuration,
	formatTokens,
	linesHolding,
	reportRowsBefore,
	steady,
	stoppedLabel,
	workingAgents,
} from './subagent-pane-model.js'

it('writes tokens and time the short way', () => {
	expect(formatTokens(950)).toBe('950')
	expect(formatTokens(41_200)).toBe('41.2K')
	expect(formatTokens(2_000)).toBe('2K')
	expect(formatTokens(1_250_000)).toBe('1.3M')
	expect(formatDuration(11_400)).toBe('11s')
	expect(formatDuration(400)).toBe('1s')
	expect(formatDuration(0)).toBe('0s')
	expect(formatDuration(65_000)).toBe('1m 5s')
	expect(formatDuration(3_900_000)).toBe('1h 5m')
})

it('words the footer with a singular call and the chip with a plural', () => {
	expect(footerText({ toolCalls: 1, tokens: 41_200, durationMs: 11_000 })).toBe(
		'1 tool call · 41.2K tokens · 11s',
	)
	expect(footerText({ toolCalls: 2, tokens: 300, durationMs: 0 })).toBe(
		'2 tool calls · 300 tokens · 0s',
	)
	expect(chipText(1)).toBe('1 subagent working')
	expect(chipText(3)).toBe('3 subagents working')
})

it('counts each working agent once although the live rows carry it under two keys', () => {
	const row = (over: Partial<LiveAgentActivity>): LiveAgentActivity => ({
		status: 'working',
		running: true,
		...over,
	})
	const a = row({ sessionId: 'a', toolUseId: 't1' })
	const live = new Map<string, LiveAgentActivity>([
		['session:a', a],
		['tool:t1', a],
		['session:b', row({ sessionId: 'b', running: false, status: 'completed' })],
		['tool:t3', row({ toolUseId: 't3' })],
	])
	expect(workingAgents(live).map((agent) => agent.sessionId)).toEqual(['a'])
	expect(workingAgents(undefined)).toEqual([])
})

it('opens the message box only while the agent works and the engine takes messages', () => {
	const on = { supported: true }
	expect(composerState({ running: true, status: 'working' }, on)).toBe('open')
	expect(composerState({ running: true, status: 'queued' }, on)).toBe('open')
	expect(composerState({ running: true, status: 'working' }, { ...on, sending: true })).toBe('busy')
	expect(composerState({ running: false, status: 'completed' }, on)).toBe('hidden')
	expect(composerState({ running: false, status: 'failed' }, on)).toBe('hidden')
	expect(composerState({ running: true, status: 'working', stoppedBy: 'user' }, on)).toBe('hidden')
	expect(composerState({ running: true, status: 'working', replayed: true }, on)).toBe('hidden')
	expect(composerState({ running: true, status: 'working' }, { supported: false })).toBe('hidden')
	expect(composerState(undefined, on)).toBe('hidden')
})

it('says Stopped for an agent the person stopped', () => {
	expect(stoppedLabel({ stoppedBy: 'user', status: 'cancelled' })).toBe('Stopped')
	expect(stoppedLabel({ status: 'completed' })).toBeUndefined()
})

it('counts the lines that hold a sent message, so the same words in the task do not confirm it', () => {
	expect(linesHolding(['Summarise the folder', 'ok'], 'the')).toBe(1)
	expect(linesHolding(['Summarise the folder', 'also the tests'], 'the')).toBe(2)
})

it('keeps the held messages when a read brings only new totals', () => {
	const old: AgentTranscriptPage = {
		messages: [{ role: 'assistant', text: 'a', messageId: 'm1' }],
		running: true,
		stats: { toolCalls: 1, tokens: 1, durationMs: 1 },
	}
	const same = {
		...old,
		messages: [{ ...old.messages[0] }],
		stats: { toolCalls: 2, tokens: 5, durationMs: 9 },
	}
	const kept = steady(old, same as AgentTranscriptPage)
	expect(kept.messages).toBe(old.messages)
	expect(kept.stats?.toolCalls).toBe(2)
	const more = {
		...same,
		messages: [...same.messages, { role: 'assistant' as const, text: 'b', messageId: 'm2' }],
	}
	expect(steady(old, more).messages).toBe(more.messages)
})

const interrupted = (extra = {}) => ({
	v: 1 as const,
	partial: false,
	messages: [{ index: 0, messageId: 'u', turnId: 't', order: 2 }],
	turns: [
		{
			turnId: 't',
			userMessageId: 'u',
			order: 1,
			status: 'interrupted' as const,
			reason: 'interrupted',
			...extra,
		},
	],
	tools: [],
})

it('reads the unfinished turn of a working agent as a reply in progress, not a failure', () => {
	const saved = restoreHistoryWork(
		emptyThread(),
		[{ role: 'user', text: 'Count', messageId: 'u' }],
		interrupted(),
	)
	expect(saved.running).toBe(false)
	expect(saved.stopReason).toBe('interrupted')
	const working = asWorking(saved)
	expect(working.running).toBe(true)
	expect(working.stopReason).toBeUndefined()
	expect(working.reason).toBeUndefined()
	expect(working.error).toBeUndefined()
	expect(working.turns[working.turn]?.stopReason).toBeUndefined()
})

const delegateThread = (at: number) => {
	const thread = emptyThread()
	thread.messages = [
		{ role: 'user', text: 'Go', messageId: 'u1' },
		{ role: 'assistant', text: 'Counting.', messageId: 'a1', time: { at: 100, source: 'journal' } },
		{
			role: 'assistant',
			text: 'It found a file.',
			messageId: 'a2',
			time: { at, source: 'journal' },
		},
	]
	thread.tools = {
		'1:call': {
			kind: 'tool_call',
			toolCallId: 'call',
			title: 'Agent',
			status: 'completed',
			view: { kind: 'generic', label: 'Agent' },
			facts: { kind: 'delegate', description: 'Count files', childSessionId: 'child' },
		} as never,
	}
	thread.timeline = [
		{ kind: 'message', index: 0, turn: 1 },
		{ kind: 'tool', id: '1:call', turn: 1 },
		{ kind: 'message', index: 1, turn: 1 },
		{ kind: 'message', index: 2, turn: 1 },
	]
	return thread
}
const group = {
	segments: [
		{
			user: [{ kind: 'message' as const, index: 0, turn: 1 }],
			activity: [],
			answer: [
				{ kind: 'tool' as const, id: '1:call', turn: 1 },
				{ kind: 'message' as const, index: 1, turn: 1 },
				{ kind: 'message' as const, index: 2, turn: 1 },
			],
		},
	],
}
const ended = new Map<string, LiveAgentActivity>([
	[
		'session:child',
		{
			sessionId: 'child',
			status: 'completed',
			running: false,
			completedAt: 200,
			title: 'Count files',
		},
	],
])

it('puts the report row above the first reply written after the agent ended', () => {
	const rows = reportRowsBefore(delegateThread(250), group, ended)
	expect([...rows.keys()]).toEqual([2])
	expect(rows.get(2)).toEqual([{ child: 'child', title: 'Count files' }])
})

it('has no report row while the agent works, before its end, or with no live record', () => {
	expect(reportRowsBefore(delegateThread(150), group, ended).size).toBe(0)
	const working = new Map(ended)
	working.set('session:child', { sessionId: 'child', status: 'working', running: true })
	expect(reportRowsBefore(delegateThread(250), group, working).size).toBe(0)
	expect(reportRowsBefore(delegateThread(250), group, undefined).size).toBe(0)
})
