import { describe, expect, it, vi } from 'vitest'
import {
	type LockState,
	type UpdateNotice,
	type WaitDeps,
	pollMs,
	probeLock,
	slowAfterMs,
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
		slow: () => events.push('notice:slow'),
		close: () => events.push('notice:close'),
	}
	let onQuit: () => void = () => undefined
	const deps: WaitDeps = {
		probe: () => states[Math.min(index++, states.length - 1)] ?? 'free',
		sleep: async (ms) => {
			now += ms
		},
		now: () => now,
		showNotice: (quit) => {
			events.push('notice:open')
			onQuit = quit
			return notice
		},
		record: (event) => events.push(event),
	}
	return { deps, events, quit: () => onQuit(), clock: () => now }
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

	it('after a minute says the update is slow, once, and still waits', async () => {
		const polls = Math.ceil(slowAfterMs / pollMs) + 20
		const { deps, events } = setup([...Array<LockState>(polls).fill('held'), 'free'])
		await expect(waitWhileUpdating(deps)).resolves.toBe('waited')
		expect(events.filter((e) => e === 'notice:slow')).toHaveLength(1)
		expect(events.at(-1)).toBe('update_wait_ended')
	})

	it('ends with quit when the person gives up, and closes the notice', async () => {
		const setupped = setup(['held'])
		const run = waitWhileUpdating({
			...setupped.deps,
			sleep: async () => setupped.quit(),
		})
		await expect(run).resolves.toBe('quit')
		expect(setupped.events).toContain('notice:close')
		expect(setupped.events).toContain('update_wait_quit')
	})
})
