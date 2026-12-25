import { describe, expect, it, vi } from 'vitest'
import { ForegroundLadder, STOPPED_TEXT } from '../foreground/ladder.js'
import { ScreenLease } from '../foreground/lease.js'
import { holdForPerson } from '../foreground/quiet.js'
import {
	type UnixDesktopProbe,
	type UnixDesktopReading,
	UnixInputMonitor,
} from '../foreground/unix-monitor.js'
import { notSentText } from '../presence/notice.js'
import { FakeClock, memoryLeaseFs } from './foreground-fakes.js'

function ladderOver(probe: UnixDesktopProbe, clock = new FakeClock()) {
	const lease = new ScreenLease({
		path: '/home/.namzu/computer-use/screen.lease',
		session: 's',
		now: () => clock.now(),
		fs: memoryLeaseFs(),
		pid: 1,
		identity: () => 'x',
		alive: () => true,
	})
	const ladder = new ForegroundLadder({
		createMonitor: () => new UnixInputMonitor(probe),
		leasePath: lease.path,
		clock,
		lease,
	})
	return { ladder, clock }
}

const inEditor = (idleMs: number, extra: Partial<UnixDesktopReading> = {}): UnixDesktopReading => ({
	idleMs,
	front: { hwnd: 'pid:4242', pid: 4242, exe: 'gedit' },
	...extra,
})
const TARGET = { hwnd: 'pid:4242', app: 'Text Editor' }

describe('a background action on Linux or macOS yields to the person', () => {
	it('goes when the person is working in another application', async () => {
		const { ladder } = ladderOver({
			start: async () => undefined,
			read: async () => ({ idleMs: 50, front: { hwnd: 'pid:7', pid: 7, exe: 'term' } }),
		})
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
	})

	it('waits while the person types in the same application, then holds the action with the shared notice', async () => {
		const { ladder } = ladderOver({ start: async () => undefined, read: async () => inEditor(80) })
		const outcome = await ladder.quietFor(TARGET)
		expect(outcome).toEqual({ kind: 'deferred', text: notSentText('Text Editor', false) })
		expect(ladder.paused).toMatchObject({ reason: 'using_window', app: 'Text Editor' })
		// A second action is held at once while the pause stands, without waiting again.
		expect((await ladder.quietFor(TARGET)).kind).toBe('deferred')
	})

	it('does not wait for the pointer to rest before a click the person just asked for', async () => {
		const read = vi.fn(async () => inEditor(80))
		const { ladder } = ladderOver({ start: async () => undefined, read })
		expect(await ladder.quietFor({ ...TARGET, requested: true })).toEqual({ kind: 'go' })
		expect(read).not.toHaveBeenCalled()
		expect(ladder.paused).toBeUndefined()
	})

	it('goes on once the person has been still', async () => {
		const clock = new FakeClock()
		const begin = clock.time
		const { ladder } = ladderOver(
			{
				start: async () => undefined,
				read: async () => inEditor(clock.time - begin >= 600 ? 3_000 : 80),
			},
			clock,
		)
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go' })
		expect(ladder.paused).toBeUndefined()
	})

	it('goes, unseen, where the person cannot be watched', async () => {
		const { ladder } = ladderOver({
			start: async () => {
				throw new Error('cannot see')
			},
			read: async () => inEditor(0),
		})
		expect(await ladder.quietFor(TARGET)).toEqual({ kind: 'go', unseen: true })
		expect(await holdForPerson(ladder, TARGET)).toBeUndefined()
	})

	it('says whether the person can be watched, with the reason when not', async () => {
		const seen = ladderOver({ start: async () => undefined, read: async () => inEditor(1) })
		expect(await seen.ladder.canSeePerson()).toEqual({ ok: true })
		const blind = ladderOver({
			start: async () => {
				throw new Error('Cannot see your keyboard and mouse here. Install xprintidle.')
			},
			read: async () => inEditor(1),
		})
		expect(await blind.ladder.canSeePerson()).toEqual({
			ok: false,
			reason: 'Cannot see your keyboard and mouse here. Install xprintidle.',
		})
	})

	it('treats Escape while it waits as the stop (macOS, where Escape is seen)', async () => {
		let escapes = 0
		let reads = 0
		const { ladder } = ladderOver({
			start: async () => undefined,
			read: async () => {
				reads += 1
				if (reads === 3) escapes = 1
				return inEditor(80, { escapes })
			},
		})
		expect(await holdForPerson(ladder, TARGET)).toBe(STOPPED_TEXT)
		expect(ladder.stopped).toBe(true)
	})

	it('counts a drop of the idle time as the person arriving, and says Escape is unseen when the probe says so', async () => {
		const idles = [1_000, 2_000, 100, 600]
		const monitor = new UnixInputMonitor({
			escape: false,
			start: async () => undefined,
			read: async () => inEditor(idles.shift() ?? 9_999),
		})
		await monitor.start()
		expect(monitor.escapeAvailable).toBe(false)
		expect((await monitor.state()).userInputs).toBe(0)
		expect((await monitor.state()).userInputs).toBe(0)
		expect((await monitor.state()).userInputs).toBe(1)
		const begun = await monitor.begin({ idleMs: 1_000 })
		expect(begun.refused).toBe(true)
		expect(await monitor.end()).toMatchObject({ inputsDuring: 0, restoredForeground: false })
	})
})
