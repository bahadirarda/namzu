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
const set = (params: unknown) =>
	createDesktopScheduleActions({ pal: () => pal, home: '/scratch/namzu-home' }).methods[
		'namzu/schedule/service/set'
	](params as Record<string, unknown>)

beforeEach(() => {
	pal = false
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
		pal = true
		await expect(set({ enabled: true })).rejects.toThrow('Pals do not change')
		expect(service.install).not.toHaveBeenCalled()
	})
})
