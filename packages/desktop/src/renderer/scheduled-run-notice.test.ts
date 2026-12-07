import { describe, expect, it } from 'vitest'
import { scheduledRunNoticeFor } from './scheduled-run-notice.js'

const base = {
	kind: 'scheduled-run-notice' as const,
	key: 'run:1',
	tone: 'finished' as const,
	jobName: 'Morning digest',
	text: 'Finished.',
}

describe('scheduledRunNoticeFor', () => {
	it('says the task and what happened', () => {
		expect(scheduledRunNoticeFor(base, { focused: true, activeSession: 'other' })).toEqual({
			message: 'Morning digest: Finished.',
			tone: 'success',
			timeoutMs: 8_000,
		})
	})
	it('is quiet when Namzu has focus on that run', () => {
		const event = { ...base, sessionId: 's1' }
		expect(scheduledRunNoticeFor(event, { focused: true, activeSession: 's1' })).toBeUndefined()
		expect(scheduledRunNoticeFor(event, { focused: false, activeSession: 's1' })).toBeDefined()
	})
	it('keeps news that needs the person until they dismiss it', () => {
		const shown = scheduledRunNoticeFor(
			{ ...base, tone: 'needs-you' },
			{ focused: true, activeSession: '' },
		)
		expect(shown).toMatchObject({ tone: 'warning', timeoutMs: 0 })
	})
	it('a line for several runs is just its text', () => {
		const shown = scheduledRunNoticeFor(
			{ ...base, jobName: '', text: '3 scheduled tasks have news.' },
			{ focused: true, activeSession: '' },
		)
		expect(shown?.message).toBe('3 scheduled tasks have news.')
	})
})
