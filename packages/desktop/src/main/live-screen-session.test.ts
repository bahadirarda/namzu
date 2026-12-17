import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveScreenSession } from './live-screen-session.js'

function fixture() {
	let busy = false
	const host = {
		current: vi.fn(() => true),
		sameTarget: vi.fn(() => true),
		busy: () => busy,
		reviewing: vi.fn(() => false),
		run: vi.fn(async (_task: string) => {
			busy = true
		}),
		halt: vi.fn(),
		expired: vi.fn(),
	}
	const live = new LiveScreenSession(host)
	const finish = async (status: Parameters<typeof live.settled>[0]) => {
		busy = false
		live.settled(status)
		await Promise.resolve()
	}
	return { live, host, finish }
}

describe('live turn ownership', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())
	it('keeps a queued location bound to its picture without extending its lifetime', async () => {
		const { live, finish, host } = fixture()
		const point = {
			x: 12,
			y: 42,
			screenId: 'screen',
			expiresAt: Date.now() + 500,
			current: () => true,
		}
		live.submit('First')
		expect(live.submit('Second', false, point)).toBe(true)
		vi.advanceTimersByTime(501)
		await finish('reported')
		expect(host.run).toHaveBeenCalledTimes(1)
		expect(host.expired).toHaveBeenCalledOnce()
	})
	it('checks the display context even on the first submission', () => {
		const { live, host } = fixture()
		host.sameTarget.mockReturnValue(false)
		expect(live.submit('First')).toBe(false)
		expect(host.run).not.toHaveBeenCalled()
		expect(live.working).toBe(false)
	})
	it('queues one fresh follow-up and waits for a private receipt even after dispatch resolves', async () => {
		const { live, host, finish } = fixture()
		expect(live.submit('First')).toBe(true)
		expect(live.submit('Second')).toBe(true)
		expect(live.submit('Third')).toBe(false)
		await Promise.resolve()
		live.settled('reported')
		expect(host.run).toHaveBeenCalledTimes(1)
		await finish('reported')
		expect(host.run).toHaveBeenLastCalledWith('Second')
		expect(host.run).toHaveBeenCalledTimes(2)
	})
	it.each(['failed', 'cancelled', 'unverified'] as const)(
		'never continues an ordinary queue after %s',
		async (status) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			live.submit('Second')
			await finish(status)
			expect(host.run).toHaveBeenCalledOnce()
			expect(host.expired).toHaveBeenCalledOnce()
		},
	)
	it.each(['failed', 'reported', 'unverified', 'cancelled'] as const)(
		'requires a cancellation for a spoken correction, got %s',
		async (status) => {
			const { live, host, finish } = fixture()
			expect(live.submit('Correction', true)).toBe(false)
			live.submit('First')
			live.submit('Later')
			expect(live.submit('Replacement', true)).toBe(true)
			expect(host.halt).toHaveBeenCalledOnce()
			expect(host.run).toHaveBeenCalledOnce()
			await finish(status)
			expect(host.run.mock.calls.map(([task]) => task)).toEqual(
				status === 'cancelled' ? ['First', 'Replacement'] : ['First'],
			)
		},
	)
	it.each(['screen', 'time', 'review', 'permission', 'pause', 'close', 'input'] as const)(
		'invalidates pending work on %s',
		async (reason) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			live.submit('Next')
			if (reason === 'screen') host.sameTarget.mockReturnValue(false)
			if (reason === 'time') vi.advanceTimersByTime(4000)
			if (reason === 'review') host.reviewing.mockReturnValue(true)
			if (reason === 'permission') host.current.mockReturnValue(false)
			if (reason === 'pause') live.clearPending()
			if (reason === 'close') live.close()
			if (reason === 'input') live.interrupt()
			await finish('reported')
			expect(host.run).toHaveBeenCalledOnce()
			expect(live.working).toBe(false)
		},
	)
	it('does not cancel an unrelated task and cannot run after close', () => {
		const { host, live } = fixture()
		host.busy = () => true
		expect(live.submit('Start')).toBe(false)
		live.close()
		expect(host.halt).not.toHaveBeenCalled()
		host.busy = () => false
		expect(live.submit('Retry')).toBe(false)
	})
})
