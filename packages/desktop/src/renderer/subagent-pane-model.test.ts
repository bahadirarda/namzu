import { expect, it } from 'vitest'
import type { LiveAgentActivity } from '../shared/protocol.js'
import {
	chipText,
	composerState,
	footerText,
	formatDuration,
	formatTokens,
	stoppedLabel,
	workingAgents,
} from './subagent-pane-model.js'

it('writes tokens and time the short way', () => {
	expect(formatTokens(950)).toBe('950')
	expect(formatTokens(41_200)).toBe('41.2K')
	expect(formatTokens(2_000)).toBe('2K')
	expect(formatTokens(1_250_000)).toBe('1.3M')
	expect(formatDuration(11_400)).toBe('11s')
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
