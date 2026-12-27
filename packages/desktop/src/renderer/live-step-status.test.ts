import type { AcpSessionUpdate } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import type { PermissionView } from '../shared/protocol.js'
import {
	SLOW_REPLY,
	WAITING_FOR_YOU,
	liveIndicator,
	livePhaseLabel,
	liveRecentSteps,
	liveStep,
	liveStepMs,
	turnActiveMs,
} from './transcript-motion.js'
import { Transcript } from './transcript.js'

/** The live line says one word or phrase and the turn's total, and a wait for the person stops the total. */

const START = 10_000
function started(): ThreadState {
	return applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Do it', at: START }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
}
function update(thread: ThreadState, value: AcpSessionUpdate, at: number): ThreadState {
	return applyEvent(thread, { kind: 'update', sessionId: 's', projectId: 'p', update: value, at })
}
const command = (thread: ThreadState, id: string, status: 'pending' | 'completed', at: number) =>
	update(
		thread,
		{
			kind: 'tool_call',
			toolCallId: id,
			title: 'bash',
			status,
			view: { kind: 'terminal', command: `run ${id}`, output: '' },
		},
		at,
	)
const request = (id: string): PermissionView => ({
	id,
	sessionId: 's',
	projectId: 'p',
	calls: [{ id: 'c', name: 'bash', input: {}, isDestructive: false }],
})
const render = (thread: ThreadState) => renderToStaticMarkup(createElement(Transcript, { thread }))
const plain = (html: string) => html.replace(/<[^>]+>/g, '')

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

// Owner decision (2026-12-06): the line shows the turn's total only; the step's own time is
// still measured (liveStepMs) but not drawn.
describe('the step clock', () => {
	it('measures the running action from its own start, and the line shows only the turn total', () => {
		let thread = command(started(), 'a', 'completed', START + 2_000)
		thread = command(thread, 'b', 'pending', START + 20_000)
		expect(liveStepMs(thread, START + 32_000)).toBe(12_000)
		expect(turnActiveMs(thread, 1, START + 32_000)).toBe(32_000)
		vi.setSystemTime(START + 32_000)
		const html = render(thread)
		expect(plain(html)).toContain('Running a command')
		expect(html).not.toContain('data-live-step-clock')
		expect(html).toContain('class="turn-activity-elapsed">· 32s<')
	})

	it('says no time on a line that has just begun: the clock shows after ten seconds', () => {
		const thread = command(started(), 'a', 'pending', START)
		vi.setSystemTime(START + 6_000)
		const html = render(thread)
		expect(plain(html)).toContain('Running a command')
		expect(html).not.toContain('data-live-step-clock')
		expect(plain(html)).not.toMatch(/\d+s\b/)
		vi.setSystemTime(START + 12_000)
		expect(render(thread)).toContain('class="turn-activity-elapsed">· 12s<')
	})

	it('counts thinking from where the reasoning began', () => {
		const thread = update(
			started(),
			{ kind: 'agent_thought_chunk', text: 'hm', messageId: 'm' } as AcpSessionUpdate,
			START + 4_000,
		)
		expect(livePhaseLabel(thread)).toBe('Thinking')
		expect(liveStepMs(thread, START + 12_000)).toBe(8_000)
	})
})

describe('engine activity', () => {
	it('moves from deferred lookup to the model, then to the next desktop action', () => {
		const lookup = {
			kind: 'tool_call',
			toolCallId: 'load',
			title: 'search_tools',
		} as const
		let thread = update(
			started(),
			{
				...lookup,
				status: 'pending',
				view: { kind: 'generic', label: 'Loading tools', presentation: 'activity' },
			},
			START + 1_000,
		)
		// Owner decision (2026-12-06): loading deferred tools is engine bookkeeping, so no live step names it.
		expect(liveStep(thread, thread.timeline)).toBeUndefined()
		thread = update(
			thread,
			{
				...lookup,
				status: 'completed',
				view: { kind: 'generic', label: 'Loaded tools: computer_use' },
			},
			START + 2_000,
		)
		expect(liveStep(thread, thread.timeline)).toBeUndefined()
		thread = applyEvent(thread, {
			kind: 'activity',
			sessionId: 's',
			phase: 'model',
			at: START + 3_000,
		})
		// A silent model has no words of its own: the line is Working until a long wait is said.
		expect(livePhaseLabel(thread)).toBeUndefined()
		vi.setSystemTime(START + 63_000)
		const waiting = render(thread)
		expect(plain(waiting)).toContain('Working')
		expect(plain(waiting)).not.toContain('model reply')
		expect(liveIndicator(thread, { slow: true }).words).toBe(SLOW_REPLY)
		expect(waiting).not.toContain('data-live-step-clock')
		expect(waiting).not.toContain('Loading tools')
		vi.setSystemTime(START + 64_000)
		thread = update(
			thread,
			{
				kind: 'tool_call',
				toolCallId: 'list',
				title: 'computer_use',
				status: 'pending',
				view: { kind: 'generic', label: 'List windows' },
			},
			START + 64_000,
		)
		const step = liveStep(thread, thread.timeline)
		expect(step?.label).toBe('Listing windows')
		expect(liveIndicator(thread, { step, slow: true }).words).toBe('Listing windows')
		expect(plain(render(thread))).toContain('Listing windows')
	})

	it('names a running subagent by its title alone', () => {
		const thread = update(
			started(),
			{
				kind: 'tool_call',
				toolCallId: 'agent',
				title: 'Agent',
				status: 'pending',
				view: { kind: 'generic', label: 'Agent' },
				facts: { kind: 'delegate', description: 'Test agent: search for README files' },
			},
			START + 2_000,
		)
		expect(liveStep(thread, thread.timeline)?.label).toBe('Test agent: search for README files')
	})

	it('leaves a subagent that works on after its call is done to its own row, not the line', () => {
		const thread = update(
			started(),
			{
				kind: 'tool_call',
				toolCallId: 'agent',
				title: 'Agent',
				status: 'completed',
				view: { kind: 'generic', label: 'Agent' },
				facts: {
					kind: 'delegate',
					description: 'Test agent: list working directory',
					childStatus: 'running',
				},
			},
			START + 2_000,
		)
		const step = liveStep(thread, thread.timeline)
		expect(step).toEqual({
			label: 'Test agent: list working directory',
			state: 'running',
			detached: true,
		})
		expect(liveIndicator(thread, { step }).words).toBe('Working')
		expect(plain(render(thread))).toContain('Test agent: list working directory')
	})

	it('titles a running command with what the model said it is for, never its raw line', () => {
		const thread = update(
			started(),
			{
				kind: 'tool_call',
				toolCallId: 'job',
				title: 'bash',
				status: 'pending',
				view: { kind: 'terminal', command: 'while [ ! -f go ]; do sleep 1; done', output: '' },
				facts: {
					kind: 'command',
					command: 'while [ ! -f go ]; do sleep 1; done',
					description: 'Background command A',
				},
			},
			START + 2_000,
		)
		expect(liveStep(thread, thread.timeline)?.label).toBe('Background command A')
	})

	it('says in plain words that the run is held for the person, even with an action open, and keeps it past a minute', () => {
		let thread = applyEvent(started(), {
			kind: 'activity',
			sessionId: 's',
			phase: 'computer-paused',
			at: START + 2_000,
			line: 'Paused: you are using Notepad. Going on when you stop.',
		})
		expect(plain(render(thread))).toContain(
			'Paused: you are using Notepad. Going on when you stop.',
		)
		vi.setSystemTime(START + 125_000)
		expect(plain(render(thread))).toContain(
			'Paused: you are using Notepad. Going on when you stop.',
		)
		expect(plain(render(thread))).not.toContain('Still working')
		thread = applyEvent(thread, {
			kind: 'activity',
			sessionId: 's',
			phase: 'preparing',
			at: START + 126_000,
		})
		expect(plain(render(thread))).not.toContain('Paused:')
	})

	it('says the helper is starting for as long as it takes, until startup settles', () => {
		let thread = applyEvent(started(), {
			kind: 'activity',
			sessionId: 's',
			phase: 'computer-start',
			at: START + 2_000,
		})
		vi.setSystemTime(START + 61_999)
		expect(plain(render(thread))).toContain('Starting the computer helper')
		vi.advanceTimersByTime(1)
		expect(plain(render(thread))).toContain('Starting the computer helper')
		// A named cause is never replaced by the line for a silent reply.
		expect(liveIndicator(thread, { slow: true }).words).toBe('Starting the computer helper')
		thread = applyEvent(thread, {
			kind: 'activity',
			sessionId: 's',
			phase: 'preparing',
			at: START + 62_000,
		})
		expect(plain(render(thread))).toContain('Working')
		expect(plain(render(thread))).not.toContain('computer helper')
	})
})

describe('a wait for the person', () => {
	it('stops the total while an approval is open and goes on after it is answered', () => {
		let thread = command(started(), 'a', 'pending', START + 1_000)
		thread = applyEvent(thread, { kind: 'permission', request: request('r1'), at: START + 5_000 })
		expect(livePhaseLabel(thread)).toBe(WAITING_FOR_YOU)
		// Five seconds of work, then the clock holds however long the wait goes on.
		expect(turnActiveMs(thread, 1, START + 5_000)).toBe(5_000)
		expect(turnActiveMs(thread, 1, START + 65_000)).toBe(5_000)
		expect(liveStepMs(thread, START + 65_000)).toBeUndefined()
		thread = applyEvent(thread, {
			kind: 'permission-cleared',
			sessionId: 's',
			requestId: 'r1',
			at: START + 65_000,
		})
		expect(turnActiveMs(thread, 1, START + 70_000)).toBe(10_000)
		// The step that was open during the wait counts from the answer.
		expect(liveStepMs(thread, START + 70_000)).toBe(5_000)
	})

	it('is said on the line of the steps once there are any, with no time while it waits', () => {
		const thread = applyEvent(command(started(), 'a', 'pending', START + 1_000), {
			kind: 'permission',
			request: request('r1'),
			at: START + 13_000,
		})
		expect(turnActiveMs(thread, 1, START + 600_000)).toBe(13_000)
		vi.setSystemTime(START + 600_000)
		const html = render(thread)
		expect(html).toContain('aria-label="Waiting for you"')
		expect(html).toContain('class="working-mark live-mark" data-state="waiting"')
		expect(html).not.toContain('turn-activity-elapsed')
		// The line above names it: the row under the conversation says it to a screen reader only.
		expect(html).toContain('transcript-status-only')
	})

	it('is marked in sight when no work header exists yet, also with the total held', () => {
		// The run where nothing told the person to answer: the status line was kept out of sight
		// while an approval was open, and no header drew it either.
		// A note the model wrote is no step, so there is still no header.
		const noted = update(
			started(),
			{
				kind: 'agent_message_chunk',
				text: 'I am creating the page.',
				phase: 'commentary',
				messageId: 'n',
			} as AcpSessionUpdate,
			START + 1_000,
		)
		// A request that names a call draws that call's own row; one that names none leaves the
		// status line to say it in sight.
		for (const [before, asked] of [
			[started(), request('r1')],
			[noted, request('r1')],
			[started(), { ...request('r1'), calls: [] }],
			[noted, { ...request('r1'), calls: [] }],
		] as [ThreadState, PermissionView][]) {
			const thread = applyEvent(before, {
				kind: 'permission',
				request: asked,
				at: START + 3_000,
			})
			expect(turnActiveMs(thread, 1, START + 600_000)).toBe(3_000)
			vi.setSystemTime(START + 600_000)
			const html = render(thread)
			expect(plain(html)).toContain('Waiting for you')
			if (asked.calls.length) {
				expect(html).toMatch(/data-tool-state="waiting"[\s\S]*?class="tool-status">Waiting</)
				expect(html).toContain('class="working waiting transcript-status-only"')
			} else {
				expect(html).toContain('class="working waiting"')
				expect(html).not.toContain('transcript-status-only')
			}
			expect(html).not.toContain('working-elapsed')
			expect(html).not.toContain('data-live-step-clock')
		}
	})
})

describe('the last two steps', () => {
	function run(count: number): ThreadState {
		let thread = started()
		for (let index = 1; index <= count; index++) {
			thread = command(thread, `s${index}`, 'pending', START + index * 1_000)
			if (index < count)
				thread = command(thread, `s${index}`, 'completed', START + index * 1_000 + 500)
		}
		return thread
	}
	it('folds the whole run of steps into its one line, which names the running one', () => {
		const thread = run(5)
		const entries = thread.timeline.filter((entry) => entry.turn === thread.turn)
		const recent = liveRecentSteps(thread, entries)
		expect(recent.shown).toHaveLength(2)
		expect(recent.more).toBe(2)
		vi.setSystemTime(START + 9_000)
		const html = render(thread)
		// No tail of finished steps is listed under the line any more.
		expect(html).not.toContain('data-live-steps')
		expect(html).not.toContain('more steps')
		expect(html).toContain('aria-expanded="false"')
		expect(html).toContain('aria-label="Running a command for 9s"')
		// Every step keeps its row inside the closed fold, each with the command it ran.
		const fold = plain(html.slice(html.indexOf('data-slot="collapsible-panel"')))
		for (let index = 1; index <= 5; index++) expect(fold).toContain(`run s${index}`)
	})
	it('draws no tail when the only action is the running one', () => {
		const thread = run(1)
		const entries = thread.timeline.filter((entry) => entry.turn === thread.turn)
		expect(liveRecentSteps(thread, entries)).toEqual({ shown: [], more: 0 })
		vi.setSystemTime(START + 9_000)
		expect(render(thread)).not.toContain('data-live-steps')
	})
	it('leaves out only the step the header names, so a parallel running step still shows', () => {
		let thread = command(started(), 'a', 'pending', START + 1_000)
		thread = command(thread, 'b', 'pending', START + 2_000)
		const entries = thread.timeline.filter((entry) => entry.turn === thread.turn)
		const { shown, more } = liveRecentSteps(thread, entries)
		expect(more).toBe(0)
		expect(shown).toHaveLength(1)
		expect(shown[0]).toMatchObject({ kind: 'tool', id: '1:a' })
	})
	it('says nothing extra for two or fewer, and nothing once the turn has ended', () => {
		expect(liveRecentSteps(run(3), run(3).timeline).more).toBe(0)
		let thread = run(5)
		thread = update(
			thread,
			{ kind: 'turn_ended', stopReason: 'end_turn' } as AcpSessionUpdate,
			START + 9_000,
		)
		thread = applyEvent(thread, { kind: 'state', sessionId: 's', running: false, queued: [] })
		const html = render(thread)
		expect(html).not.toContain('data-live-steps')
		expect(html).not.toContain('more steps')
	})
})
