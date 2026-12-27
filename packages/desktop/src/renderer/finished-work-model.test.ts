import { describe, expect, it } from 'vitest'
import { emptyThread } from '../shared/projection.js'
import type { JobView, LiveAgentActivity } from '../shared/protocol.js'
import { finishedWorkBefore, finishedWorkLabel, jobTitle } from './finished-work-model.js'

const thread = (replyAt: number) => {
	const state = emptyThread()
	state.messages = [
		{ role: 'user', text: 'Go', messageId: 'u1' },
		{ role: 'assistant', text: 'Started.', messageId: 'a1', time: { at: 100, source: 'journal' } },
		{
			role: 'assistant',
			text: 'It finished.',
			messageId: 'a2',
			time: { at: replyAt, source: 'journal' },
		},
	]
	state.tools = {
		'1:agent': {
			kind: 'tool_call',
			toolCallId: 'agent',
			title: 'Agent',
			status: 'completed',
			view: { kind: 'generic', label: 'Agent' },
			facts: { kind: 'delegate', description: 'Count files', childSessionId: 'child' },
		} as never,
		'1:job': {
			kind: 'tool_call',
			toolCallId: 'job',
			title: 'bash',
			status: 'completed',
			view: { kind: 'generic', label: 'bash' },
			facts: {
				kind: 'command',
				command: 'sleep 3',
				description: 'Timed task',
				background: true,
				jobId: 'j1',
			},
		} as never,
	}
	state.timeline = [
		{ kind: 'message', index: 0, turn: 1 },
		{ kind: 'tool', id: '1:agent', turn: 1 },
		{ kind: 'tool', id: '1:job', turn: 1 },
		{ kind: 'message', index: 1, turn: 1 },
		{ kind: 'message', index: 2, turn: 1 },
	]
	return state
}
const group = {
	segments: [
		{
			user: [{ kind: 'message' as const, index: 0, turn: 1 }],
			activity: [
				{ kind: 'tool' as const, id: '1:agent', turn: 1 },
				{ kind: 'tool' as const, id: '1:job', turn: 1 },
			],
			answer: [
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
const job = (over: Partial<JobView> = {}): JobView => ({
	id: 'j1',
	command: 'sleep 3',
	status: 'completed',
	startedAt: 50,
	completedAt: 220,
	exitCode: 0,
	...over,
})

describe('which background work a reply reports', () => {
	it('puts finished work above the first reply written after it ended, never the first reply', () => {
		const rows = finishedWorkBefore(thread(250), group, ended, [job()])
		expect([...rows.keys()]).toEqual([2])
		expect(rows.get(2)).toEqual([
			{ kind: 'subagent', title: 'Count files', at: 200, failed: false, child: 'child' },
			{ kind: 'command', title: 'Timed task', at: 220, failed: false, jobId: 'j1' },
		])
	})
	it('has no row while the work runs, before its end, or with no live record', () => {
		expect(finishedWorkBefore(thread(150), group, ended, [job()]).size).toBe(0)
		const working = new Map(ended)
		working.set('session:child', { sessionId: 'child', status: 'working', running: true })
		expect(
			finishedWorkBefore(thread(250), group, working, [
				job({ status: 'running', completedAt: undefined }),
			]).size,
		).toBe(0)
		expect(finishedWorkBefore(thread(250), group, undefined, undefined).size).toBe(0)
	})
	it('says a stopped job was stopped, and counts no search that found nothing as failed', () => {
		const stopped = finishedWorkBefore(thread(250), group, undefined, [
			job({ status: 'killed', exitCode: undefined }),
		])
		expect(stopped.get(2)?.[0]).toMatchObject({ failed: false, stopped: true })
		expect(finishedWorkLabel(stopped.get(2) ?? [])).toBe(
			'Finished a background command (1 stopped)',
		)
		const empty = finishedWorkBefore(thread(250), group, undefined, [
			job({ exitCode: 1, exitNote: 'No matches found' }),
		])
		expect(empty.get(2)?.[0]?.failed).toBe(false)
		expect(finishedWorkLabel(empty.get(2) ?? [])).toBe('Finished a background command')
	})

	it('says a job that exited with a code failed', () => {
		const rows = finishedWorkBefore(thread(250), group, undefined, [job({ exitCode: 2 })])
		expect(rows.get(2)?.[0]?.failed).toBe(true)
	})
})

describe('the words of a row of finished work', () => {
	const work = (kind: 'command' | 'subagent', failed = false) => ({
		kind,
		title: 't',
		at: 1,
		failed,
	})
	it('counts each kind, in the verbs of the fold above a reply', () => {
		expect(finishedWorkLabel([work('command')])).toBe('Finished a background command')
		expect(finishedWorkLabel([work('command'), work('command'), work('subagent')])).toBe(
			'Finished 2 background commands, finished a subagent',
		)
		expect(finishedWorkLabel([work('subagent'), work('subagent')])).toBe('Finished 2 subagents')
	})
	it('says how many failed', () => {
		expect(finishedWorkLabel([work('command'), work('command', true)])).toBe(
			'Finished 2 background commands (1 failed)',
		)
	})
})

describe('a job title', () => {
	it('is what the model said the job is for', () => {
		expect(jobTitle('  Timed   task ', 'sleep 3')).toBe('Timed task')
	})
	it('falls back to the first line of the command, cut at 60', () => {
		expect(jobTitle(undefined, '\nsleep 3\necho hi')).toBe('sleep 3')
		const long = `echo ${'x'.repeat(100)}`
		expect(jobTitle('', long)).toHaveLength(60)
		expect(jobTitle('', long).endsWith('…')).toBe(true)
		expect(jobTitle(undefined, undefined)).toBe('Background command')
	})
})
