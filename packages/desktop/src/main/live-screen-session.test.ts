import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveScreenSession } from './live-screen-session.js'

function fixture() {
	let busy = false
	const host = {
		clickResult: vi.fn(),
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
	const selection = (clickId: string) => ({
		x: 12,
		y: 42,
		clickId,
		screenId: 'live',
		expiresAt: Date.now() + 3000,
		current: () => true,
	})
	it('reports only the verified press on the original session, after the operator is idle', async () => {
		const { live, host, finish } = fixture()
		expect(live.submit('First', false, selection('a'))).toBe(true)
		expect(live.submit('Second', false, selection('b'))).toBe(true)
		await Promise.resolve()
		live.settled('reported')
		expect(host.clickResult).not.toHaveBeenCalled()
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 'live',
			commandId: 'a',
			status: 'succeeded',
		})
		await finish('reported')
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledTimes(2)
		expect(host.clickResult).toHaveBeenLastCalledWith({
			sessionId: 'live',
			commandId: 'b',
			status: 'succeeded',
		})
	})
	it.each([
		'unverified',
		'failed',
		'cancelled',
		'changed',
		'closed',
		'interrupted',
		'sequence',
	] as const)('does not acknowledge a %s click as performed', async (reason) => {
		const { live, host, finish } = fixture()
		host.current.mockReturnValue(false)
		const point = {
			...selection('reviewed'),
			...(reason === 'sequence' ? { following: [{ x: 2, y: 4 }] } : {}),
		}
		expect(live.submit('First', false, point)).toBe(false)
		expect(await live.reviewed('First', point)).toBe(true)
		expect(await live.reviewed('Duplicate', point)).toBe(false)
		if (reason === 'changed') host.sameTarget.mockReturnValue(false)
		if (reason === 'interrupted') live.interrupt()
		if (reason === 'closed') live.close()
		await finish(
			reason === 'failed' || reason === 'unverified' || reason === 'cancelled'
				? reason
				: 'reported',
		)
		expect(host.clickResult).not.toHaveBeenCalled()
		expect(host.run).toHaveBeenCalledOnce()
		expect(host.halt).toHaveBeenCalledTimes(reason === 'interrupted' || reason === 'closed' ? 1 : 0)
		expect(live.working).toBe(false)
	})
	it('rejects invalid approvals and releases ownership on a dispatch error', async () => {
		const { live, host, finish } = fixture()
		const point = selection('gone')
		host.sameTarget.mockReturnValueOnce(false)
		expect(await live.reviewed('First', point)).toBe(false)
		expect(await live.reviewed('First', { ...point, current: () => false })).toBe(false)
		host.run.mockRejectedValueOnce(new Error('rejected'))
		await expect(live.reviewed('First', point)).rejects.toThrow('rejected')
		expect(live.working).toBe(false)
		expect(await live.reviewed('Next')).toBe(true)
		await finish('reported')
		expect(host.clickResult).not.toHaveBeenCalled()
	})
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
	it.each([
		'fresh',
		'old position',
		'first click',
		'changed display',
		'late',
		'interrupted',
		'correction',
		'review',
		'disabled',
	] as const)(
		'resolves a new target after verified activation only for a fresh, independent utterance (%s)',
		async (scenario) => {
			const { live, finish, host } = fixture()
			expect(
				live.submit(
					'Open an app',
					false,
					scenario === 'first click' ? selection('one') : undefined,
				),
			).toBe(true)
			expect(
				live.submit(
					'Second',
					scenario === 'correction',
					scenario === 'old position' ? selection('two') : undefined,
				),
			).toBe(true)
			if (scenario === 'late') vi.advanceTimersByTime(4000)
			if (scenario === 'changed display') host.sameTarget.mockReturnValue(false)
			if (scenario === 'disabled') host.current.mockReturnValue(false)
			if (scenario === 'review') host.reviewing.mockReturnValue(true)
			if (scenario === 'interrupted') live.interrupt()
			await finish('activated')
			expect(host.clickResult).not.toHaveBeenCalled()
			expect(host.run).toHaveBeenCalledTimes(scenario === 'fresh' ? 2 : 1)
			if (scenario === 'fresh') expect(host.run).toHaveBeenLastCalledWith('Second')
			else if (scenario !== 'interrupted') expect(host.expired).toHaveBeenCalledOnce()
		},
	)
	it.each([
		'released',
		'replaced',
		'different display',
		'review',
		'interrupted',
		'cancelled',
	] as const)(
		'closes an expired queued click once, only on its live display (%s)',
		async (mode) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			expect(live.submit('Click', false, selection('queued'))).toBe(true)
			vi.advanceTimersByTime(3001)
			if (mode === 'replaced') expect(live.submit('New')).toBe(true)
			if (mode === 'different display') host.sameTarget.mockReturnValue(false)
			if (mode === 'review') host.reviewing.mockReturnValue(true)
			if (mode === 'interrupted') live.interrupt()
			await finish(mode === 'cancelled' ? 'cancelled' : 'reported')
			await finish('reported')
			if (mode === 'released' || mode === 'replaced') {
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'queued',
					sessionId: 'live',
					status: 'skipped',
				})
			} else expect(host.clickResult).not.toHaveBeenCalled()
			expect(host.run.mock.calls).toEqual(mode === 'replaced' ? [['First'], ['New']] : [['First']])
		},
	)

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
	it.each(['review', 'picture gap'] as const)(
		'can still withdraw a queued selection during handoff on %s',
		async (reason) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			expect(live.submit('Second', false, selection('next'))).toBe(true)
			const releasing = finish('reported')
			if (reason === 'review') live.clearPending()
			else live.pictureGap()
			await releasing
			expect(host.run).toHaveBeenCalledExactlyOnceWith('First')
			expect(host.expired).not.toHaveBeenCalled()
			expect(live.submit('Fresh')).toBe(true)
		},
	)
	it('preserves the verified receipt when a correction arrives after the task ended', async () => {
		const { live, host, finish } = fixture()
		live.submit('First', false, selection('original'))
		live.submit('Superseded')
		// ControlSession painted the terminal answer and is waiting for host idle.
		host.busy = () => false
		expect(live.submit('Correction', true)).toBe(false)
		expect(host.halt).not.toHaveBeenCalled()
		await finish('reported')
		expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
			sessionId: 'live',
			commandId: 'original',
			status: 'succeeded',
		})
		expect(host.run).toHaveBeenCalledTimes(1)
	})
	it.each(['utterance', 'picture'] as const)(
		'accepts an independent follow-up once the previous %s expired',
		async (kind) => {
			const { live, host, finish } = fixture()
			live.submit('First')
			const point = kind === 'picture' ? selection('old') : undefined
			expect(live.submit('Expired', false, point)).toBe(true)
			vi.advanceTimersByTime(point ? 3000 : 4000)
			expect(live.submit('Fresh')).toBe(true)
			expect(live.submit('Extra')).toBe(false)
			await finish('reported')
			expect(host.run.mock.calls).toEqual([['First'], ['Fresh']])
			if (point)
				expect(host.clickResult).toHaveBeenCalledExactlyOnceWith({
					commandId: 'old',
					sessionId: 'live',
					status: 'skipped',
				})
			else expect(host.clickResult).not.toHaveBeenCalled()
		},
	)
	it('never fills the slot of a pending cancellation with an ordinary task', async () => {
		const { live, host, finish } = fixture()
		live.submit('First')
		expect(live.submit('Correction', true)).toBe(true)
		vi.advanceTimersByTime(4000)
		expect(live.submit('Later')).toBe(false)
		await finish('cancelled')
		expect(host.run).toHaveBeenCalledExactlyOnceWith('First')
		expect(host.expired).toHaveBeenCalledOnce()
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
