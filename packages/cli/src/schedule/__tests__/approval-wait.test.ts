/**
 * How long a run that stopped for a person waits for them, and when the job's next time ends the
 * wait first. Nothing here approves anything: it only says when the ask is declined.
 */

import { describe, expect, it } from 'vitest'
import { DEFAULT_APPROVAL_TTL_MS, approvalWaitMs, waitEnd } from '../approval.js'
import type { ScheduleJob } from '../types.js'

const HOUR = 60 * 60_000
/** What an earlier version wrote into every job, fixed by the files already on disk. */
const SEVEN_DAYS = 7 * 24 * HOUR
const now = Date.parse('2026-09-23T12:00:00Z')

const job = (
	over: { approvalTtlMs?: number; approvalTtlChosen?: boolean; kind?: string } = {},
) => ({
	approvalTtlMs: over.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS,
	...(over.approvalTtlChosen !== undefined ? { approvalTtlChosen: over.approvalTtlChosen } : {}),
	schedule: { kind: over.kind ?? 'every' } as ScheduleJob['schedule'],
	state: 'active' as const,
})

describe('how long a waiting run waits', () => {
	it('is two hours unless the person set a time, the old seven days included', () => {
		expect(DEFAULT_APPROVAL_TTL_MS).toBe(2 * HOUR)
		// Written by an earlier version as its default, or filled in by this one.
		expect(approvalWaitMs(job({ approvalTtlMs: SEVEN_DAYS }))).toBe(2 * HOUR)
		expect(approvalWaitMs(job({ approvalTtlChosen: false }))).toBe(2 * HOUR)
		// Set by the person, seven days too.
		expect(approvalWaitMs(job({ approvalTtlMs: SEVEN_DAYS, approvalTtlChosen: true }))).toBe(
			SEVEN_DAYS,
		)
		expect(approvalWaitMs(job({ approvalTtlMs: 30 * 60_000 }))).toBe(30 * 60_000)
	})

	it('counts from the last thing that happened in the run', () => {
		const times = { waitingSince: new Date(now).toISOString(), lastActivity: now + HOUR }
		expect(waitEnd(job({ approvalTtlChosen: false }), times, now)).toEqual({
			at: now + 3 * HOUR,
			nextRun: false,
		})
	})

	it('ends at the job’s next time when that comes first, unless the person set the time', () => {
		const times = {
			waitingSince: new Date(now).toISOString(),
			nextFireAt: new Date(now + HOUR).toISOString(),
		}
		expect(waitEnd(job({ approvalTtlChosen: false }), times, now)).toEqual({
			at: now + HOUR,
			nextRun: true,
		})
		const whole = (approvalTtlMs: number) => ({ at: now + approvalTtlMs, nextRun: false })
		expect(waitEnd(job({ approvalTtlMs: 5 * HOUR }), times, now)).toEqual(whole(5 * HOUR))
		// A watch has no time of its own to end a wait with.
		expect(waitEnd(job({ approvalTtlChosen: false, kind: 'watch' }), times, now)).toEqual(
			whole(2 * HOUR),
		)
	})
})
