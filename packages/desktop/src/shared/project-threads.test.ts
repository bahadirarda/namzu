import { describe, expect, it } from 'vitest'
import {
	elapsedWords,
	limitWords,
	needsYouThreads,
	overviewClick,
	overviewNotReadyText,
	overviewOpensWithTurn,
	projectWelcome,
	runningThreads,
	starterDraft,
	threadRows,
	threadsIn,
	tokenWords,
} from './project-threads.js'
import type { LiveAgentActivity } from './protocol.js'

const row = (over: Partial<LiveAgentActivity>): LiveAgentActivity => ({
	sessionId: 'a',
	status: 'working',
	running: true,
	title: 'Speed up search',
	...over,
})

describe('threadRows', () => {
	it('maps the engine status to a state and a group', () => {
		const rows = threadRows([
			row({ sessionId: 'a' }),
			row({ sessionId: 'b', status: 'completed', running: false }),
			row({ sessionId: 'c', status: 'failed', running: false }),
			row({ sessionId: 'd', status: 'cancelled', running: false }),
			row({ sessionId: 'e', needsYou: true, ask: 'Both?' }),
			row({ sessionId: 'f', waitingForLimit: true }),
		])
		expect(rows.map((r) => [r.id, r.status, r.group])).toEqual([
			['a', 'working', 'working'],
			['b', 'done', 'done'],
			['c', 'failed', 'needs-you'],
			['d', 'stopped', 'done'],
			['e', 'needs-you', 'needs-you'],
			['f', 'waiting-limit', 'working'],
		])
		expect(rows[4]?.step).toBe('Both?')
	})
	it('lists every row when none is marked, and only threads when some are', () => {
		const plain = [row({ sessionId: 'a' }), row({ sessionId: 'b' })]
		expect(threadRows(plain)).toHaveLength(2)
		expect(
			threadRows([
				row({ sessionId: 'a', thread: true }),
				row({ sessionId: 'b', thread: false }),
			]).map((r) => r.id),
		).toEqual(['a'])
	})
	it('shows a row once and skips one with no conversation yet', () => {
		expect(
			threadRows([row({}), row({}), row({ sessionId: undefined, toolUseId: 't' })]),
		).toHaveLength(1)
	})
	it('offers pause only when the engine sent a pause state', () => {
		expect(threadRows([row({})])[0]?.pausable).toBe(false)
		expect(threadRows([row({ paused: false })])[0]?.pausable).toBe(true)
		expect(threadRows([row({ paused: true })])[0]?.status).toBe('paused')
	})
	it('does not count a thread that waits for the limit or has not started as running', () => {
		const rows = threadRows([
			row({ sessionId: 'a' }),
			row({ sessionId: 'b', waitingForLimit: true }),
			row({ sessionId: 'c', status: 'queued', unopened: true }),
			row({ sessionId: 'd', status: 'completed', completedAt: 5, unopened: true }),
		])
		expect(runningThreads(rows)).toBe(1)
		expect(rows.map((r) => r.openable)).toEqual([true, true, false, true])
	})
	it('counts what runs, not what is paused or done', () => {
		const rows = threadRows([
			row({ sessionId: 'a' }),
			row({ sessionId: 'b', paused: true }),
			row({ sessionId: 'c', status: 'completed', running: false }),
		])
		expect(runningThreads(rows)).toBe(1)
		expect(threadsIn(rows, 'done').map((r) => r.id)).toEqual(['c'])
	})
})

describe('a thread cut off by the app closing', () => {
	it('reads as stopped, never as done, with plain words and a way to resume', () => {
		const [cut] = threadRows([
			row({
				status: 'running',
				running: false,
				completedAt: 9,
				paused: true,
				interrupted: true,
				unopened: true,
			}),
		])
		expect(cut?.status).toBe('stopped')
		expect(cut?.interrupted).toBe(true)
		expect(cut?.pausable).toBe(true)
		expect(cut?.step).toBe('Stopped when Namzu closed.')
		expect(cut?.openable).toBe(true)
	})
	it('says what the engine says when it has a line of its own', () => {
		const [cut] = threadRows([
			row({
				interrupted: true,
				running: false,
				activity: 'Stopped when Namzu closed. Resume carries on',
			}),
		])
		expect(cut?.step).toBe('Stopped when Namzu closed. Resume carries on')
	})
	it('counts the threads that wait for the person, and only those', () => {
		const rows = threadRows([
			row({ sessionId: 'a', needsYou: true, ask: 'Run this command?' }),
			row({ sessionId: 'b' }),
			row({ sessionId: 'c', status: 'failed', running: false }),
			row({ sessionId: 'd', interrupted: true, running: false }),
		])
		expect(needsYouThreads(rows)).toBe(1)
		expect(
			threadsIn(rows, 'needs-you')
				.map((r) => r.id)
				.sort(),
		).toEqual(['a', 'c'])
	})
})

describe('words', () => {
	it('reads elapsed time and tokens', () => {
		const r = threadRows([row({ startedAt: 1000 })])[0]
		if (!r) throw new Error('row')
		expect(elapsedWords(r, 1000 + 42_000)).toBe('42s')
		expect(elapsedWords(r, 1000 + 6 * 60_000)).toBe('6 min')
		expect(elapsedWords(r, 1000 + 65 * 60_000)).toBe('1 h 5 min')
		expect(tokenWords(41_200)).toBe('41.2K tokens')
		expect(tokenWords(undefined)).toBeUndefined()
	})
	it('says when a limited thread continues, or plainly that it waits', () => {
		const waiting = threadRows([row({ waitingForLimit: true })])[0]
		if (!waiting) throw new Error('row')
		expect(limitWords(waiting)).toBe('Waiting for the limit')
		expect(limitWords({ ...waiting, resumesAt: Date.UTC(2026, 11, 9, 14, 0) }, 'en-US')).toMatch(
			/^Continues /,
		)
	})
})

describe('step', () => {
	it('keeps a real line about the work and drops a bare status word', () => {
		expect(threadRows([row({ activity: 'Adding an index' })])[0]?.step).toBe('Adding an index')
		expect(threadRows([row({ activity: 'Completed' })])[0]?.step).toBeUndefined()
	})
})

describe('a click on the Overview row before the engine is connected', () => {
	it('waits for a project that is still connecting instead of doing nothing, opens a ready one, and says when it cannot', () => {
		expect(overviewClick('ready')).toBe('open')
		expect(overviewClick(undefined)).toBe('open')
		expect(overviewClick('connecting')).toBe('wait')
		expect(overviewClick('error')).toBe('refuse')
		expect(overviewNotReadyText()).toMatch(/not connected/u)
	})
})

describe('the welcome card of a project chat', () => {
	// Folders and projects are one list and either one opens on the welcome:
	// .changeset/desktop-one-project-list.md.
	it('is there for every project, a folder included', () => {
		expect(projectWelcome('project', 'API Performance')).toBeDefined()
		expect(projectWelcome('folder', 'api').heading).toContain('api')
		expect(projectWelcome(undefined, 'api').heading).toContain('api')
	})

	it('names the project and says how the chat works', () => {
		const welcome = projectWelcome('project', 'API Performance')
		expect(welcome.heading).toContain('API Performance')
		expect(welcome.lines.join(' ')).toContain('threads')
		expect(welcome.lines.join(' ')).toContain('Files and instructions you add in the Context tab')
		// The title bar has no gear any more (48309acb): the settings are named, not pointed at.
		expect(welcome.lines.join(' ')).toContain('Project settings')
		expect(welcome.lines.join(' ')).not.toContain('gear')
	})

	it('offers no files to add where the project is a folder, which has its own', () => {
		for (const kind of ['folder', undefined] as const) {
			const lines = projectWelcome(kind, 'api').lines.join(' ')
			expect(lines).toContain('Instructions you add in the Context tab')
			expect(lines).not.toContain('Files and instructions')
		}
	})

	it('shows the goal on one line, and none when it was left empty', () => {
		expect(
			projectWelcome('project', 'A', '\n  Cut p95   latency by half \nMore on it\n')?.goal,
		).toBe('Cut p95 latency by half')
		expect(projectWelcome('project', 'A', '   ').goal).toBeUndefined()
		expect(projectWelcome('project', 'A')?.goal).toBeUndefined()
	})

	it('reads the same every time', () => {
		expect(projectWelcome('project', 'A', 'g')).toEqual(projectWelcome('project', 'A', 'g'))
	})
})

describe('the first message of a project chat', () => {
	it('is not asked of the engine for a project made in the app, only for a folder', () => {
		expect(overviewOpensWithTurn('project')).toBe(false)
		expect(overviewOpensWithTurn('folder')).toBe(true)
		expect(overviewOpensWithTurn(undefined)).toBe(true)
	})
})

describe('starterDraft', () => {
	it('sends a question starter as the plain question, with no text added', () => {
		expect(starterDraft('What can you do?')).toBe('What can you do?')
	})

	it('ends a task starter with a full stop and a space for what comes next', () => {
		expect(starterDraft('Plan a task')).toBe('Plan a task. ')
	})
})
