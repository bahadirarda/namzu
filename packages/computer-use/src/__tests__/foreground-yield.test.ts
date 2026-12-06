import { describe, expect, it, vi } from 'vitest'
import { STOPPED_TEXT, sameWindow } from '../foreground/ladder.js'
import { notSentText, pausedLine } from '../presence/notice.js'
import { FakeClock, FakeMonitor, baseState, makeLadder } from './foreground-fakes.js'

const TARGET = { hwnd: '0x20', app: 'Chat' }
/** The person is in the target window and typing right now. */
const typingInTarget = {
	...baseState,
	userIdleMs: 100,
	foreground: { hwnd: '0x20', pid: 20, exe: 'chat.exe', elevated: false },
}

describe('a background action yields to the person', () => {
	it('goes at once when the person is working in another window', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: 100 }) // in 0x10, not 0x20
		const { ladder, clock } = makeLadder({ monitor })
		const start = clock.time
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
		expect(clock.time).toBe(start)
		expect(ladder.paused).toBeUndefined()
	})

	it('goes at once when the person is in the target window but has been still', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...typingInTarget, userIdleMs: 1_600 })
		const { ladder } = makeLadder({ monitor })
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
	})

	it('waits on the fake clock and goes once the person stops', async () => {
		const clock = new FakeClock()
		const start = clock.time
		const monitor = new FakeMonitor()
		monitor.state_ = () =>
			clock.time - start >= 400 ? { ...typingInTarget, userIdleMs: 2_000 } : typingInTarget
		const { ladder } = makeLadder({ monitor, clock })
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
		expect(clock.time - start).toBeGreaterThanOrEqual(400)
		expect(ladder.paused).toBeUndefined()
	})

	it('is deferred, with plain words, when the person keeps working, and pauses', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const { ladder, clock } = makeLadder({ monitor })
		const start = clock.time
		const outcome = await ladder.quietFor(TARGET)
		expect(outcome).toEqual({ kind: 'deferred', text: notSentText('Chat', false) })
		expect(outcome.kind === 'deferred' && outcome.text).toMatch(/^Not sent: the user is using Chat/)
		// Bounded by userActiveWaitMs (15 s), never longer.
		expect(clock.time - start).toBeLessThanOrEqual(15_100)
		expect(ladder.paused).toMatchObject({ reason: 'using_window', app: 'Chat', hwnd: '0x20' })
		expect(ladder.pauseLine()).toBe(pausedLine('Chat'))
	})

	it('answers a later call at once while paused, without a new wait', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const { ladder, clock } = makeLadder({ monitor })
		await ladder.quietFor(TARGET)
		const after = clock.time
		const again = await ladder.quietFor(TARGET)
		expect(again.kind).toBe('deferred')
		expect(clock.time).toBe(after)
	})

	it('does not hold a window the person is not using while another is paused', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const { ladder, clock } = makeLadder({ monitor })
		await ladder.quietFor(TARGET)
		const after = clock.time
		expect(await ladder.quietFor({ hwnd: '0x99', app: 'Notes' })).toEqual({ kind: 'go' })
		expect(clock.time).toBe(after)
	})

	it('resumes by itself once the person has been idle for 2 s', async () => {
		let idle = 100
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...typingInTarget, userIdleMs: idle })
		const { ladder } = makeLadder({ monitor })
		await ladder.quietFor(TARGET)
		expect(ladder.paused).toBeDefined()
		idle = 2_100
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
		expect(ladder.paused).toBeUndefined()
	})

	it('resumes when the person says go on', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const { ladder } = makeLadder({ monitor })
		await ladder.quietFor(TARGET)
		expect(ladder.resume()).toBe(true)
		expect(ladder.resume()).toBe(false)
		expect(ladder.paused).toBeUndefined()
	})

	it('Escape while waiting for the person stops the run, and it wins over the pause', async () => {
		const clock = new FakeClock()
		const start = clock.time
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...typingInTarget, escapes: clock.time - start >= 200 ? 1 : 0 })
		const { ladder } = makeLadder({ monitor, clock })
		const outcome = await ladder.quietFor(TARGET)
		expect(outcome).toEqual({ kind: 'stopped', text: STOPPED_TEXT })
		expect(ladder.stopped).toBe(true)
		// Every later call this turn answers the same words, and a new turn lifts it.
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'stopped', text: STOPPED_TEXT })
		const blocked = await ladder.run({ subject: { app: 'Chat' } }, async () => 1)
		expect(blocked).toMatchObject({ kind: 'blocked', block: { code: 'stopped' } })
	})

	it('goes where the person cannot be seen', async () => {
		const monitor = new FakeMonitor()
		monitor.startError = new Error('no helper')
		const { ladder } = makeLadder({ monitor })
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go', unseen: true })
	})

	it('reads window handles however they are written', () => {
		expect(sameWindow('0x0020', '0X20')).toBe(true)
		expect(sameWindow('0x20', '0x21')).toBe(false)
	})
})

describe('a pause and the foreground ladder', () => {
	it('words the pause for the model without the chat clause where nobody can answer in chat', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const { ladder } = makeLadder({ monitor })
		const outcome = await ladder.quietFor(TARGET)
		expect(outcome.kind === 'deferred' && outcome.text).not.toMatch(/tell you to go on/)
		expect(notSentText('Chat', true)).toMatch(/tell you to go on/)
	})

	it('holds a screen burst at once while paused, then lets it go when the person has been still', async () => {
		let idle = 100
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...typingInTarget, userIdleMs: idle })
		const { ladder, clock } = makeLadder({ monitor })
		await ladder.quietFor(TARGET)
		const burst = vi.fn(async () => 'sent')
		const after = clock.time
		const held = await ladder.run({ subject: { app: 'Notes' } }, burst)
		expect(held).toMatchObject({ kind: 'blocked', block: { code: 'paused' } })
		expect(burst).not.toHaveBeenCalled()
		expect(clock.time).toBe(after)
		idle = 5_000
		const ran = await ladder.run({ subject: { app: 'Notes' } }, burst)
		expect(ran.kind).toBe('ran')
		expect(ladder.paused).toBeUndefined()
	})

	it('pauses after a burst the person interrupted, and the next burst waits for them', async () => {
		let idle = 60_000
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: idle })
		monitor.during = { inputs: 1, escapes: 0 }
		const { ladder } = makeLadder({ monitor })
		const first = await ladder.run({ subject: { app: 'Notes' } }, async () => 'x')
		expect(first).toMatchObject({ kind: 'ran', interfered: true })
		expect(ladder.paused).toMatchObject({ reason: 'input_during_burst' })
		idle = 100
		const second = await ladder.run({ subject: { app: 'Notes' } }, async () => 'y')
		expect(second).toMatchObject({ kind: 'blocked', block: { code: 'paused' } })
	})

	it('a screen the person kept busy pauses the run once, not a 15 s wait per call', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => ({ ...baseState, userIdleMs: 100 })
		const { ladder, clock } = makeLadder({ monitor })
		const first = await ladder.run({ subject: { app: 'Notes' } }, async () => 1)
		expect(first).toMatchObject({ kind: 'blocked', block: { code: 'user_active' } })
		const mark = clock.time
		const second = await ladder.run({ subject: { app: 'Notes' } }, async () => 1)
		expect(second).toMatchObject({ kind: 'blocked', block: { code: 'paused' } })
		expect(clock.time).toBe(mark)
	})

	it('a new turn ends the pause only where a person talks to it', async () => {
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const talked = makeLadder({ monitor })
		await talked.ladder.quietFor(TARGET)
		talked.ladder.beginTurn('t1')
		expect(talked.ladder.paused).toBeDefined()
	})

	it('tells onPause when it pauses and when it goes on', async () => {
		const told: (string | undefined)[] = []
		const { ForegroundLadder } = await import('../foreground/ladder.js')
		const { memoryLeaseFs } = await import('./foreground-fakes.js')
		const { ScreenLease } = await import('../foreground/lease.js')
		const clock = new FakeClock()
		const monitor = new FakeMonitor()
		monitor.state_ = () => typingInTarget
		const lease = new ScreenLease({
			path: '/h/screen.lease',
			session: 'a',
			now: () => clock.now(),
			fs: memoryLeaseFs(),
			pid: 100,
			identity: (pid) => `start-${pid}`,
			alive: () => true,
		})
		const ladder = new ForegroundLadder({
			createMonitor: () => monitor,
			leasePath: lease.path,
			clock,
			lease,
			resumeOnNewTurn: true,
			onPause: (state) => told.push(state?.app),
		})
		await ladder.quietFor(TARGET)
		expect(told).toEqual(['Chat'])
		const text = await ladder.quietFor(TARGET)
		expect(text.kind === 'deferred' && text.text).toMatch(/tell you to go on/)
		ladder.beginTurn('t2')
		expect(told).toEqual(['Chat', undefined])
		expect(ladder.paused).toBeUndefined()
	})
})
