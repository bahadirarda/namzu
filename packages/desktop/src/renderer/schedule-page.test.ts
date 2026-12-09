import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { SchedulePage } from './schedule-page.js'
import { refreshSchedule, resetScheduleStore } from './schedule-store.js'

afterEach(() => resetScheduleStore())

const ID = '01920000-0000-7000-8000-000000000001'
const jobs = {
	v: 1 as const,
	problems: [],
	jobs: [{ id: ID, name: 'brief', state: 'active', schedule: 'every day', tz: 'UTC' }],
}

/** The page with the engine's answer already read, for each state the service can be in. */
async function pageWith(service: object | null): Promise<string> {
	const bridge = {
		scheduleJobs: async () => jobs as never,
		scheduleService: async () => service as never,
	}
	await refreshSchedule(bridge)
	return renderToStaticMarkup(
		createElement(SchedulePage, {
			api: bridge as never,
			onCreateWithNamzu: () => {},
			onOpenSession: async () => ({ kind: 'opened' }) as never,
		}),
	)
}

describe('the Scheduled tasks page and background runs', () => {
	it.each([
		['running', { v: 1, status: 'running', installed: true }],
		['waiting', { v: 1, status: 'running', installed: true, waiting: true }],
		['not installed', { v: 1, status: 'not-installed', installed: false }],
		['failing', { v: 1, status: 'installed', installed: true, reason: 'access denied' }],
		['unknown', null],
	])(
		'draws no background line and no Turn off button while the service is %s',
		async (_, service) => {
			const markup = await pageWith(service)
			expect(markup).toContain('brief')
			expect(markup).not.toContain('data-schedule-service')
			expect(markup).not.toContain('even when Namzu is closed')
			expect(markup).not.toContain('Turn off')
			expect(markup).not.toContain('Also run tasks')
			expect(markup).not.toContain('could not start')
		},
	)
})
