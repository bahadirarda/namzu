import { describe, expect, it } from 'vitest'
import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'
import {
	GROUP_AFTER,
	PendingRunNotices,
	type ScheduledNoticeMemory,
	type ScheduledRunNotice,
	ScheduledRunNotices,
	groupNotices,
	runSentence,
} from './scheduled-run-notices.js'

const T0 = Date.parse('2026-12-07T10:00:00Z')
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString()
const ID = '0190a000-0000-7000-8000-000000000001'

function job(extra: Partial<ScheduleJobSummaryAnswer> = {}): ScheduleJobSummaryAnswer {
	return {
		id: ID,
		name: 'Morning digest',
		state: 'active',
		schedule: 'every day',
		tz: 'UTC',
		...extra,
	}
}

function setup(memory?: ScheduledNoticeMemory) {
	let saved = memory
	const delivered: ScheduledRunNotice[][] = []
	let now = T0
	const watcher = new ScheduledRunNotices({
		jobs: async () => [],
		load: () => saved,
		save: (value) => {
			saved = value
		},
		now: () => now,
		deliver: (notices) => delivered.push(notices),
	})
	return {
		watcher,
		delivered,
		saved: () => saved,
		clock: (value: number) => {
			now = value
		},
	}
}

describe('scheduled run notices', () => {
	it('tells nothing on the first look, only sets the starting point', () => {
		const t = setup()
		t.watcher.observe([
			job({ lastRun: { runId: 'r0', status: 'completed', endedAt: at(-30), sessionId: 's0' } }),
		])
		expect(t.delivered).toEqual([])
		expect(t.saved()?.mark).toBe(T0)
	})

	it('tells a finished run once, with its conversation', () => {
		const t = setup({ mark: T0, seen: [] })
		const finished = job({
			lastRun: { runId: 'r1', status: 'completed', endedAt: at(5), sessionId: 's1' },
		})
		t.watcher.observe([finished])
		t.watcher.observe([finished])
		expect(t.delivered).toHaveLength(1)
		expect(t.delivered[0]).toEqual([
			{
				key: 'run:r1',
				kind: 'finished',
				text: 'Finished.',
				jobName: 'Morning digest',
				sessionId: 's1',
				at: T0 + 5 * 60_000,
			},
		])
	})

	it('does not tell again after a restart that remembers the run', () => {
		const first = setup({ mark: T0, seen: [] })
		const done = job({ lastRun: { runId: 'r1', status: 'failed', endedAt: at(5) } })
		first.watcher.observe([done])
		const second = setup(first.saved())
		second.watcher.observe([done])
		expect(second.delivered).toEqual([])
	})

	it('tells runs that ended while the app was closed', () => {
		const t = setup({ mark: T0, seen: [] })
		t.watcher.observe([job({ lastRun: { runId: 'r2', status: 'timed-out', endedAt: at(90) } })])
		expect(t.delivered[0]?.[0]).toMatchObject({ kind: 'failed', text: 'Ran out of time.' })
	})

	it('tells a run that waits for approval once, and not again when it ends parked', () => {
		const t = setup({ mark: T0, seen: [] })
		t.watcher.observe([
			job({ activeRun: { status: 'awaiting-approval', sessionId: 's9', handoff: 'x' } }),
		])
		t.watcher.observe([
			job({ activeRun: { status: 'awaiting-approval', sessionId: 's9', handoff: 'x' } }),
		])
		t.watcher.observe([
			job({
				lastRun: { runId: 'r9', status: 'awaiting-approval', endedAt: at(2), sessionId: 's9' },
			}),
		])
		expect(t.delivered).toHaveLength(1)
		expect(t.delivered[0]?.[0]).toMatchObject({ kind: 'needs-you', sessionId: 's9' })
	})

	it('tells a cut-off run it can be run again', () => {
		expect(runSentence('interrupted')?.text).toBe(
			'Was cut off before it finished. You can run it again.',
		)
	})

	it('says a finished run with refused calls did not do everything', () => {
		expect(runSentence('completed', 2)?.text).toBe(
			'Finished, but some steps were not allowed to run.',
		)
	})

	it('stays quiet for a run the person stopped, one still running and one a gate skipped', () => {
		expect(runSentence('cancelled')).toBeUndefined()
		expect(runSentence('running')).toBeUndefined()
		expect(runSentence('skipped')).toBeUndefined()
	})

	it('holds a run that could not start as news that needs a look', () => {
		expect(runSentence('blocked-config')).toEqual({
			kind: 'failed',
			text: 'Could not start. Open the task to see why.',
		})
	})

	it('survives a read that fails and drops an overlapping look', async () => {
		const t = setup({ mark: T0, seen: [] })
		const failing = new ScheduledRunNotices({
			jobs: async () => {
				throw new Error('engine away')
			},
			load: () => undefined,
			save: () => undefined,
			now: () => T0,
			deliver: () => undefined,
		})
		await expect(failing.check()).resolves.toBeUndefined()
		expect(t.delivered).toEqual([])
	})

	it('folds a pile of runs into one line', () => {
		const many: ScheduledRunNotice[] = Array.from({ length: GROUP_AFTER + 1 }, (_, index) => ({
			key: `run:${index}`,
			kind: index === 0 ? 'failed' : 'finished',
			jobName: `Job ${index}`,
			text: 'x',
			at: T0 + index,
		}))
		const grouped = groupNotices(many)
		expect(grouped).toHaveLength(1)
		expect(grouped[0]).toMatchObject({ kind: 'failed', text: '2 scheduled tasks have news.' })
		expect(groupNotices(many.slice(0, GROUP_AFTER))).toHaveLength(GROUP_AFTER)
	})
})

describe('notices kept for a window that was still opening', () => {
	it('hands each out once, and drops one that is older than a minute', () => {
		const kept = new PendingRunNotices<{ key: string }>()
		kept.add({ key: 'old' }, 0)
		kept.add({ key: 'new' }, 100_000)
		expect(kept.take(110_000)).toEqual([{ key: 'new' }])
		expect(kept.take(110_000)).toEqual([])
	})
})

describe('runs that are turns in the person’s own conversation', () => {
	it('are news to read there, and do not make the conversation a run’s', async () => {
		const ran: [string[], true | undefined][] = []
		let saved: ScheduledNoticeMemory | undefined = { mark: T0, seen: [], stopped: [] }
		const watcher = new ScheduledRunNotices({
			jobs: async () => [],
			load: () => saved,
			save: (value) => {
				saved = value
			},
			now: () => T0,
			deliver: () => {},
			ran: (ids, own) => ran.push([ids, own]),
		})
		watcher.observe([
			job({
				lastRun: {
					runId: 'r1',
					status: 'completed',
					endedAt: at(5),
					sessionId: 'mine',
					inConversation: true,
				},
			}),
			job({
				id: '0190a000-0000-7000-8000-000000000002',
				activeRun: {
					status: 'awaiting-approval',
					sessionId: 'also-mine',
					inConversation: true,
					since: at(6),
				},
			}),
			job({
				id: '0190a000-0000-7000-8000-000000000003',
				lastRun: { runId: 'r2', status: 'completed', endedAt: at(7), sessionId: 'its-own' },
			}),
		])
		expect(ran).toEqual([
			[['its-own'], undefined],
			[['mine', 'also-mine'], true],
		])
	})
})
