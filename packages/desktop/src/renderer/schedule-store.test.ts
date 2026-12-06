import { afterEach, describe, expect, it, vi } from 'vitest'
import {
	confirmScheduleJob,
	createScheduleJob,
	refreshSchedule,
	resetScheduleStore,
	reviewScheduleConfirm,
	runScheduleAction,
	scheduleMark,
	setScheduleService,
} from './schedule-store.js'
import { viewState } from './view-state.js'

afterEach(() => resetScheduleStore())

const ID = '01920000-0000-7000-8000-000000000001'
const jobs = (state: string, extra: object = {}) => ({
	v: 1 as const,
	problems: [],
	jobs: [{ id: ID, name: 'brief', state, schedule: 's', tz: 'UTC', ...extra }],
})

describe('the schedule store', () => {
	it('keeps for the next start that the engine answered, so the sidebar row is on the first frame', async () => {
		await refreshSchedule({ scheduleJobs: async () => jobs('active') as never })
		expect(viewState.getItem('namzu.schedule-supported')).toBe('true')
	})

	it('draws no mark where the engine cannot answer', () => {
		const none = { jobs: undefined, service: undefined, error: undefined, loaded: true }
		expect(scheduleMark({ ...none, supported: false })).toBe(false)
		expect(scheduleMark({ ...none, supported: undefined, loaded: false })).toBe(false)
	})

	it('draws the mark for a waiting run and clears it once that is answered', () => {
		const view = (v: ReturnType<typeof jobs>) => ({
			supported: true,
			jobs: v as never,
			service: null,
			error: undefined,
			loaded: true,
		})
		expect(scheduleMark(view(jobs('active', { activeRun: { status: 'awaiting-approval' } })))).toBe(
			true,
		)
		expect(scheduleMark(view(jobs('active')))).toBe(false)
	})

	it('runs an action through the bridge and reads the list again afterwards', async () => {
		const scheduleJobs = vi.fn(async () => jobs('paused', { pausedBy: 'operator' }) as never)
		const scheduleAction = vi.fn(async () => ({
			v: 1 as const,
			ok: true,
			message: 'brief paused.',
		}))
		const result = await runScheduleAction({ scheduleJobs, scheduleAction } as never, 'pause', ID)
		expect(result).toEqual({ ok: true, message: 'brief paused.' })
		expect(scheduleAction).toHaveBeenCalledWith('pause', ID)
		expect(scheduleJobs).toHaveBeenCalledTimes(1)
	})

	it('hands a refusal back as a line and not as a throw', async () => {
		const scheduleAction = vi.fn(async () => ({
			v: 1 as const,
			ok: false,
			message:
				'brief changed since it was confirmed; confirm it with `namzu schedule confirm brief`',
		}))
		const result = await runScheduleAction(
			{ scheduleJobs: async () => jobs('paused') as never, scheduleAction } as never,
			'resume',
			ID,
		)
		expect(result.ok).toBe(false)
		expect(result.message).toContain('namzu schedule confirm')
	})

	it('says so when the bridge cannot change tasks, or fails', async () => {
		expect((await runScheduleAction({} as never, 'pause', ID)).ok).toBe(false)
		expect(
			(await runScheduleAction({ scheduleAction: async () => null } as never, 'pause', ID)).message,
		).toContain('cannot change')
		const failing = await runScheduleAction(
			{
				scheduleAction: async () => {
					throw new Error('boom')
				},
			} as never,
			'pause',
			ID,
		)
		expect(failing.ok).toBe(false)
	})
})

describe('confirming a task', () => {
	const TOKEN = 'a'.repeat(64)
	it('reads what will run and sends the token back with the confirmation, then reads the list again', async () => {
		const scheduleJobs = vi.fn(async () => jobs('active') as never)
		const scheduleConfirmReview = vi.fn(async () => ({
			v: 1 as const,
			ok: true,
			message: '',
			name: 'brief',
			review: 'Prompt\n  Summarise',
			token: TOKEN,
		}))
		const scheduleConfirm = vi.fn(async () => ({
			v: 1 as const,
			ok: true,
			message: 'Confirmed brief.',
		}))
		const bridge = { scheduleJobs, scheduleConfirmReview, scheduleConfirm } as never
		const shown = await reviewScheduleConfirm(bridge, ID)
		expect(shown).toEqual({ ok: true, name: 'brief', review: 'Prompt\n  Summarise', token: TOKEN })
		expect(await confirmScheduleJob(bridge, ID, TOKEN)).toEqual({
			ok: true,
			message: 'Confirmed brief.',
		})
		expect(scheduleConfirm).toHaveBeenCalledWith(ID, TOKEN)
		expect(scheduleJobs).toHaveBeenCalledTimes(1)
	})

	it('hands a refusal back as a line, and says so when the engine cannot confirm from here', async () => {
		const refused = {
			scheduleConfirmReview: async () => ({ v: 1 as const, ok: false, message: 'Not now.' }),
			scheduleConfirm: async () => ({
				v: 1 as const,
				ok: false,
				message: 'brief changed since you looked at it. Review it again before confirming.',
			}),
		} as never
		expect(await reviewScheduleConfirm(refused, ID)).toEqual({ ok: false, message: 'Not now.' })
		expect(await confirmScheduleJob(refused, ID, TOKEN)).toMatchObject({ ok: false })
		const old = {
			scheduleConfirmReview: async () => null,
			scheduleConfirm: async () => null,
		} as never
		expect((await reviewScheduleConfirm(old, ID)).ok).toBe(false)
		expect((await confirmScheduleJob(old, ID, TOKEN)).ok).toBe(false)
		expect((await confirmScheduleJob({} as never, ID, TOKEN)).ok).toBe(false)
	})
})

describe('the manual form and the service button', () => {
	const request = {
		name: 'brief',
		prompt: 'Do it',
		when: '0 8 * * *',
		folder: '/work',
		access: 'read-only' as const,
	}

	it('hands the form to the engine and reads the list again', async () => {
		const scheduleJobs = vi.fn(async () => jobs('pending-confirmation') as never)
		const scheduleCreate = vi.fn(async () => ({
			v: 1 as const,
			ok: true,
			message: 'Created.',
			id: ID,
			name: 'brief',
		}))
		const result = await createScheduleJob({ scheduleJobs, scheduleCreate }, request)
		expect(result).toEqual({ ok: true, id: ID, name: 'brief', message: 'Created.' })
		expect(scheduleCreate).toHaveBeenCalledWith(request)
		expect(scheduleJobs).toHaveBeenCalled()
	})

	it('turns a refusal, an old engine and a failure into a line, never a throw', async () => {
		const refused = { v: 1 as const, ok: false, message: 'brief is not a job name' }
		expect(await createScheduleJob({ scheduleCreate: async () => refused }, request)).toEqual({
			ok: false,
			message: 'brief is not a job name',
		})
		expect(await createScheduleJob({ scheduleCreate: async () => null }, request)).toMatchObject({
			ok: false,
		})
		expect(await createScheduleJob({}, request)).toMatchObject({ ok: false })
		expect(
			await createScheduleJob(
				{
					scheduleCreate: async () => {
						throw new Error('gone')
					},
				},
				request,
			),
		).toMatchObject({ ok: false })
	})

	it('asks the engine to repair only when told to', async () => {
		const scheduleServiceSet = vi.fn(async () => ({ v: 1 as const, ok: true, message: 'ok' }))
		const bridge = { scheduleJobs: async () => jobs('active') as never, scheduleServiceSet }
		await setScheduleService(bridge, true)
		await setScheduleService(bridge, true, true)
		expect(scheduleServiceSet.mock.calls).toEqual([
			[true, undefined],
			[true, true],
		])
	})
})
