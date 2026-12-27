import { expect, it } from 'vitest'
import type { ScheduleJobSummaryAnswer } from '../shared/schedule-protocol.js'
import { tasksGoingOnIn } from './session-scheduled.js'

const job = (name: string, over: Partial<ScheduleJobSummaryAnswer> = {}) => ({
	id: name,
	name,
	state: 'active' as const,
	schedule: 'every day',
	tz: 'UTC',
	...over,
})

it('lists in a conversation’s details only the tasks that go on in it', () => {
	const jobs = [
		job('here', { conversation: 'mine' }),
		job('paused', { conversation: 'mine', state: 'paused', pausedBy: 'conversation-archived' }),
		job('finished', { conversation: 'mine', state: 'completed' }),
		job('elsewhere', { conversation: 'other' }),
		job('its-own-runs'),
	]
	expect(tasksGoingOnIn(jobs, 'mine').map((item) => item.name)).toEqual(['here', 'paused'])
	// A conversation that has no id yet has no tasks, not the tasks that name none.
	expect(tasksGoingOnIn(jobs, undefined)).toEqual([])
	expect(tasksGoingOnIn(undefined, 'mine')).toEqual([])
})
