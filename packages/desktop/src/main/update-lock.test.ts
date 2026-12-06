import { describe, expect, it, vi } from 'vitest'
import {
	type LockState,
	type UpdateNotice,
	type WaitDeps,
	handOffAfterMs,
	pollMs,
	probeLock,
	updateLockPath,
	waitWhileUpdating,
} from './update-lock.js'

const errno = (code: string) => Object.assign(new Error(code), { code })

describe('probeLock', () => {
	it('is held while another handle has the file with no sharing', () => {
		for (const code of ['EBUSY', 'EPERM', 'EACCES'])
			expect(
				probeLock('x', {
					open: () => {
						throw errno(code)
					},
				}),
			).toBe('held')
	})

	it('is free when there is no file, and when a stale file opens', () => {
		expect(
			probeLock('x', {
				open: () => {
					throw errno('ENOENT')
				},
			}),
		).toBe('free')
		const close = vi.fn()
		expect(probeLock('x', { open: () => 7, close })).toBe('free')
		expect(close).toHaveBeenCalledWith(7)
	})

	it('keeps the lock where the helper puts it', () => {
		expect(updateLockPath('C:\\Users\\ada\\AppData\\Local')).toBe(
			'C:\\Users\\ada\\AppData\\Local\\Namzu\\updating.lock',
		)
	})
})

function setup(states: LockState[]) {
	let now = 0
	let index = 0
	const events: string[] = []
	const notice: UpdateNotice = {
		close: () => events.push('notice:close'),
	}
	const deps: WaitDeps = {
		probe: () => states[Math.min(index++, states.length - 1)] ?? 'free',
		sleep: async (ms) => {
			now += ms
		},
		now: () => now,
		showNotice: () => {
			events.push('notice:open')
			return notice
		},
		record: (event) => events.push(event),
	}
	return { deps, events, clock: () => now }
}

describe('waitWhileUpdating', () => {
	it('starts at once, with no window, when nothing is updating', async () => {
		const { deps, events } = setup(['free'])
		await expect(waitWhileUpdating(deps)).resolves.toBe('free')
		expect(events).toEqual([])
	})

	it('shows the notice while the lock is held and carries on once it is released', async () => {
		const { deps, events, clock } = setup(['held', 'held', 'held', 'free'])
		await expect(waitWhileUpdating(deps)).resolves.toBe('waited')
		expect(events).toEqual([
			'notice:open',
			'update_wait_started',
			'notice:close',
			'update_wait_ended',
		])
		expect(clock()).toBe(pollMs * 2)
	})

	it('hands the start over to the helper when the update is still running after the notice time', async () => {
		const { deps, events, clock } = setup(['held'])
		await expect(waitWhileUpdating(deps)).resolves.toBe('handed-off')
		expect(clock()).toBe(handOffAfterMs)
		expect(events).toEqual([
			'notice:open',
			'update_wait_started',
			'update_wait_handed_off',
			'notice:close',
		])
	})
})
