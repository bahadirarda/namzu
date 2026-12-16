import { afterEach, expect, it, vi } from 'vitest'
import { Operator } from './operator.js'

const owners: Operator[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	for (const owner of owners) (owner as unknown as Inside).conversations.clear()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
})

interface Inside {
	conversations: Map<string, unknown>
	registryClient?: unknown
	backgroundWork: { snapshot(): Record<string, unknown> }
}

function fixture(options: { palRunning?: boolean; jobs?: unknown[] | 'unreadable' }) {
	const owner = new Operator({ program: process.execPath, args: [] }, () => {})
	owners.push(owner)
	const inside = owner as unknown as Inside
	inside.conversations.set('pal-session', {
		running: options.palRunning ?? false,
		admitting: false,
		queue: [],
		permissions: new Map(),
		view: { id: 'pal-session', palId: 'pal-1' },
	})
	vi.spyOn(inside.backgroundWork, 'snapshot').mockReturnValue({})
	const state = { jobs: options.jobs ?? [] }
	inside.registryClient = {
		supportsScheduleView: () => true,
		request: async () => {
			if (state.jobs === 'unreadable') throw new Error('engine did not answer')
			return { v: 1, jobs: state.jobs, problems: [] }
		},
	}
	return { owner, state }
}

const job = (name: string, active: boolean) => ({
	id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
	name,
	state: 'active',
	schedule: 'every day at 09:00',
	tz: 'UTC',
	...(active ? { activeRun: { status: 'running' } } : {}),
})

it('names a scheduled run in progress, and is clear after it ended', async () => {
	const { owner, state } = fixture({ jobs: [job('Nightly report', true), job('Other', false)] })
	expect(await owner.engineSwitchRunning()).toEqual(['the scheduled task “Nightly report”'])
	state.jobs = [job('Nightly report', false)]
	expect(await owner.engineSwitchRunning()).toEqual([])
})

it('names a Pal turn in progress', async () => {
	const { owner } = fixture({ palRunning: true })
	expect(await owner.engineSwitchRunning()).toEqual(['a Pal’s turn'])
})

it('does not wait on a schedule the engine cannot read', async () => {
	const { owner } = fixture({ jobs: 'unreadable' })
	expect(await owner.engineSwitchRunning()).toEqual([])
})
