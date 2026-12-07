import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDesktopScheduleActions } from '../desktop-host-schedule-actions.js'

const service = vi.hoisted(() => ({
	install: vi.fn(),
	uninstall: vi.fn(),
}))
vi.mock('../../schedule/commands/service.js', () => ({
	installCommand: service.install,
	uninstallCommand: service.uninstall,
}))

let pal = false
let came = true
let why: string | undefined
const set = (params: unknown) =>
	createDesktopScheduleActions({
		pal: () => pal,
		home: '/scratch/namzu-home',
		daemonCameUp: async () => came,
		reason: async () => why,
	}).methods['namzu/schedule/service/set'](params as Record<string, unknown>)

beforeEach(() => {
	pal = false
	came = true
	why = undefined
	service.install.mockReset().mockResolvedValue(0)
	service.uninstall.mockReset().mockResolvedValue(0)
})

describe('namzu/schedule/service/set', () => {
	it('installs through the terminal command for the host home and answers in plain words', async () => {
		const answer = await set({ enabled: true })
		expect(answer).toEqual({
			v: 1,
			ok: true,
			message: 'Tasks will now also run when Namzu is closed.',
		})
		expect(service.install).toHaveBeenCalledTimes(1)
		expect(service.install.mock.calls[0]?.[1]).toEqual([
			'--home',
			expect.stringContaining('namzu-home'),
		])
	})

	it('takes the task out again and says why when the daemon never answers', async () => {
		came = false
		why = 'Windows refused to start it (access denied)'
		const answer = await set({ enabled: true })
		expect(answer).toEqual({
			v: 1,
			ok: false,
			message:
				'Background runs could not be started: Windows refused to start it (access denied). Tasks still run while Namzu is open.',
		})
		expect(service.install).toHaveBeenCalledTimes(1)
		expect(service.uninstall).toHaveBeenCalledTimes(1)
		expect(service.uninstall.mock.calls[0]?.[1]).toEqual(expect.arrayContaining(['--keep-data']))
	})

	it('still answers with a plain reason when the system gives none, with no command-line text', async () => {
		came = false
		const answer = await set({ enabled: true })
		expect(answer.message).toBe(
			'Background runs could not be started: the system did not start the background service in time. Tasks still run while Namzu is open.',
		)
		expect(answer.message).not.toContain('--')
	})

	it('keeps an installed, waiting task: a daemon that waits for the app counts as started', async () => {
		came = true
		expect((await set({ enabled: true })).ok).toBe(true)
		expect(service.uninstall).not.toHaveBeenCalled()
	})

	it('repairs from nothing: removes, installs again and checks the daemon', async () => {
		const answer = await set({ enabled: true, repair: true })
		expect(answer).toEqual({ v: 1, ok: true, message: 'Background runs are working again.' })
		expect(service.uninstall).toHaveBeenCalledTimes(1)
		expect(service.install).toHaveBeenCalledTimes(1)
		expect(service.uninstall.mock.invocationCallOrder[0]).toBeLessThan(
			service.install.mock.invocationCallOrder[0] as number,
		)
	})

	it('does not wait for a daemon when the service is turned off', async () => {
		came = false
		expect((await set({ enabled: false })).ok).toBe(true)
	})

	it('removes the service and keeps jobs and history', async () => {
		const answer = await set({ enabled: false })
		expect(answer.ok).toBe(true)
		expect(service.uninstall.mock.calls[0]?.[1]).toEqual(
			expect.arrayContaining(['--keep-data', '--interrupt-runs']),
		)
	})

	it('says why when the install is refused, with the first line only', async () => {
		service.install.mockImplementation(async (ctx) => {
			ctx.formatter.error({ message: 'no supervisor found\nsecond line' })
			return 69
		})
		const answer = await set({ enabled: true })
		expect(answer).toMatchObject({ ok: false })
		expect(answer.message).toBe('Could not turn on the schedule service: no supervisor found')
	})

	it('answers a thrown failure as a refusal, not a throw', async () => {
		service.uninstall.mockRejectedValue(new Error('busy'))
		const answer = await set({ enabled: false })
		expect(answer).toMatchObject({
			ok: false,
			message: 'Could not change the schedule service: busy',
		})
	})

	it('refuses anything but exactly { enabled: boolean }, and a Pal host', async () => {
		await expect(set(undefined)).rejects.toThrow('Invalid schedule service request.')
		await expect(set({ enabled: 'yes' })).rejects.toThrow('Invalid schedule service request.')
		await expect(set({ enabled: true, home: '/x' })).rejects.toThrow(
			'Invalid schedule service request.',
		)
		await expect(set({ enabled: false, repair: true })).rejects.toThrow(
			'Invalid schedule service request.',
		)
		await expect(set({ enabled: true, repair: 'yes' })).rejects.toThrow(
			'Invalid schedule service request.',
		)
		pal = true
		await expect(set({ enabled: true })).rejects.toThrow('Pals do not change')
		expect(service.install).not.toHaveBeenCalled()
	})
})
