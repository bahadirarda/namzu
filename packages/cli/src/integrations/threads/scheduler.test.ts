import { generateSessionId } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import {
	NEEDS_OVERVIEW,
	type SchedulerDone,
	type SchedulerPorts,
	type ThreadEntry,
	ThreadScheduler,
	type ThreadSubmission,
	turnEndState,
} from './scheduler.js'

interface Harness {
	readonly scheduler: ThreadScheduler
	readonly launches: { name: string; worktree: boolean; resume: boolean; text?: string }[]
	readonly woken: string[]
	readonly interrupted: string[]
	readonly stopped: string[]
	readonly told: string[]
	readonly live: Set<string>
	saved: ThreadEntry[]
	clock: { now: number }
	timers: { at: number; run: () => void; handle: number }[]
	git: { value: boolean }
	reset: { at: number | undefined }
	autoContinue: { value: boolean }
	launchAnswer: { value: SchedulerDone }
	advance(ms: number): Promise<void>
}

function harness(initial: ThreadEntry[] = []): Harness {
	const clock = { now: 1_000_000 }
	const timers: Harness['timers'] = []
	let nextHandle = 1
	const h = {
		launches: [] as Harness['launches'],
		woken: [] as string[],
		interrupted: [] as string[],
		stopped: [] as string[],
		told: [] as string[],
		live: new Set<string>(),
		saved: initial,
		clock,
		timers,
		git: { value: true },
		reset: { at: undefined as number | undefined },
		autoContinue: { value: true },
		launchAnswer: { value: { ok: true } as SchedulerDone },
	}
	const ports: SchedulerPorts = {
		async launch(entry, how) {
			if (h.launchAnswer.value.ok)
				h.launches.push({
					name: entry.name,
					worktree: how.worktree,
					resume: how.resume,
					...(how.text ? { text: how.text } : {}),
				})
			if (h.launchAnswer.value.ok) h.live.add(entry.name)
			return h.launchAnswer.value
		},
		isLive: (name) => h.live.has(name),
		async wake(name) {
			h.woken.push(name)
			return { ok: true }
		},
		interrupt: (name) => {
			h.interrupted.push(name)
			return true
		},
		stopLive: (name) => {
			h.stopped.push(name)
			h.live.delete(name)
			return true
		},
		isGit: async () => h.git.value,
		now: () => clock.now,
		setTimer: (run, ms) => {
			const handle = nextHandle++
			timers.push({ at: clock.now + ms, run, handle })
			return handle
		},
		clearTimer: (handle) => {
			const index = timers.findIndex((timer) => timer.handle === handle)
			if (index >= 0) timers.splice(index, 1)
		},
		limitResetAt: () => h.reset.at,
		autoContinue: () => h.autoContinue.value,
		tell: (text) => {
			h.told.push(text)
		},
		store: {
			load: () => h.saved,
			save: (entries) => {
				h.saved = entries.map((entry) => structuredClone(entry))
			},
		},
	}
	const scheduler = new ThreadScheduler(ports)
	return Object.assign(h, {
		scheduler,
		async advance(ms: number) {
			clock.now += ms
			const due = timers.filter((timer) => timer.at <= clock.now)
			for (const timer of due) {
				timers.splice(timers.indexOf(timer), 1)
				timer.run()
			}
			await new Promise((resolve) => setImmediate(resolve))
			await new Promise((resolve) => setImmediate(resolve))
		},
	}) as Harness
}

const spec = (name: string, extra: Partial<ThreadSubmission> = {}): ThreadSubmission => ({
	name,
	title: name,
	projectId: 'p1',
	prompt: `do ${name}`,
	followsHelper: true,
	after: [],
	paths: [],
	...extra,
})

const submitOk = async (h: Harness, input: ThreadSubmission) => {
	const result = await h.scheduler.submit(input)
	if (!result.ok) throw new Error(result.error)
	return result.entry
}

describe('threads that need nothing start at once, with no cap', () => {
	it('starts forty independent threads side by side', async () => {
		const h = harness()
		for (let i = 0; i < 40; i++) await submitOk(h, spec(`t${i}`))
		expect(h.launches).toHaveLength(40)
		expect(h.scheduler.running()).toBe(40)
		expect(h.scheduler.all().every((entry) => entry.status === 'running')).toBe(true)
	})

	it('starts threads that change different files at once, in the same folder', async () => {
		const h = harness()
		await submitOk(h, spec('a', { paths: ['src/a'] }))
		await submitOk(h, spec('b', { paths: ['src/b'] }))
		expect(h.launches.map((l) => l.worktree)).toEqual([false, false])
	})
})

describe('a thread that needs another waits for its inputs', () => {
	it('starts when the one it waits for finishes, and not before', async () => {
		const h = harness()
		await submitOk(h, spec('first'))
		const second = await submitOk(h, spec('second', { after: ['first'] }))
		expect(second.status).toBe('queued')
		expect(h.scheduler.describe(second)).toBe('Waiting for first to finish')
		expect(h.launches.map((l) => l.name)).toEqual(['first'])
		await h.scheduler.settled('first', { state: 'completed', text: 'made it' })
		expect(h.scheduler.get('second')?.status).toBe('running')
		expect(h.launches.map((l) => l.name)).toEqual(['first', 'second'])
	})

	it('waits for every input, and a diamond runs in order', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b'))
		await submitOk(h, spec('c', { after: ['a', 'b'] }))
		await h.scheduler.settled('a', { state: 'completed' })
		expect(h.scheduler.get('c')?.status).toBe('queued')
		await h.scheduler.settled('b', { state: 'completed' })
		expect(h.scheduler.get('c')?.status).toBe('running')
	})

	it('never starts when an input fails, and says why', async () => {
		const h = harness()
		await submitOk(h, spec('first'))
		await submitOk(h, spec('second', { after: ['first'] }))
		await h.scheduler.settled('first', { state: 'failed', text: 'broke' })
		const second = h.scheduler.get('second')
		expect(second?.status).toBe('stopped')
		expect(second?.result).toContain('first did not finish')
	})

	it('refuses an input that is not a thread, or that already failed', async () => {
		const h = harness()
		const unknown = await h.scheduler.submit(spec('x', { after: ['nope'] }))
		expect(unknown.ok).toBe(false)
		await submitOk(h, spec('bad'))
		await h.scheduler.settled('bad', { state: 'failed', text: 'broke' })
		const dead = await h.scheduler.submit(spec('y', { after: ['bad'] }))
		expect(dead.ok).toBe(false)
	})
})

describe('the same-files rule', () => {
	it('gives the later thread a worktree of its own in a git folder', async () => {
		const h = harness()
		await submitOk(h, spec('a', { paths: ['src'] }))
		const b = await submitOk(h, spec('b', { paths: ['src/x.ts'] }))
		expect(b.status).toBe('running')
		expect(b.worktree).toBe(true)
		expect(h.launches[1]).toMatchObject({ name: 'b', worktree: true })
	})

	it('queues the later thread in a folder that is not git, and starts it when the first ends', async () => {
		const h = harness()
		h.git.value = false
		await submitOk(h, spec('a', { paths: ['src'] }))
		const b = await submitOk(h, spec('b', { paths: ['src'] }))
		expect(b.status).toBe('queued')
		expect(h.scheduler.describe(b)).toBe('Waiting for a: the same files')
		await h.scheduler.settled('a', { state: 'completed' })
		expect(h.scheduler.get('b')?.status).toBe('running')
		expect(h.scheduler.get('b')?.worktree).toBe(false)
	})

	it('keeps a paused thread’s files held', async () => {
		const h = harness()
		h.git.value = false
		await submitOk(h, spec('a', { paths: ['src'] }))
		await h.scheduler.pause('a')
		const b = await submitOk(h, spec('b', { paths: ['src'] }))
		expect(b.status).toBe('queued')
	})
})

describe('the provider’s limit', () => {
	it('stops the thread, says when it continues, and continues by itself', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		h.reset.at = h.clock.now + 3_600_000
		await h.scheduler.settled('a', { state: 'failed', text: 'You have hit your usage limit' })
		const a = h.scheduler.get('a')
		expect(a?.status).toBe('waiting-limit')
		expect(a?.resumeAt).toBe(h.clock.now + 3_600_000)
		expect(h.scheduler.describe(a as ThreadEntry)).toMatch(
			/^Waiting for the limit, continues at \d\d:\d\d$/u,
		)
		expect(h.told).toHaveLength(1)
		expect(h.told[0]).toContain('continue by themselves at')
		h.reset.at = undefined
		await h.advance(3_600_000)
		expect(h.scheduler.get('a')?.status).toBe('running')
		expect(h.woken).toEqual(['a'])
		expect(h.told).toHaveLength(2)
	})

	it('holds a new thread until the limit lifts, then starts it', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		h.reset.at = h.clock.now + 60_000
		await h.scheduler.settled('a', { state: 'failed', text: 'rate limit' })
		const b = await submitOk(h, spec('b'))
		expect(b.status).toBe('queued')
		expect(b.waitReason).toBe('limit')
		expect(h.launches.map((l) => l.name)).toEqual(['a'])
		h.reset.at = undefined
		await h.advance(60_000)
		expect(h.scheduler.get('b')?.status).toBe('running')
	})

	it('does not guess when nobody knows the time: it waits for Continue', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', { state: 'failed', text: 'usage limit reached' })
		const a = h.scheduler.get('a') as ThreadEntry
		expect(a.status).toBe('waiting-limit')
		expect(a.resumeAt).toBeUndefined()
		expect(h.timers).toHaveLength(0)
		expect(h.scheduler.describe(a)).toBe('Stopped on a usage limit. Continue carries on')
		await h.advance(10 * 3_600_000)
		expect(h.scheduler.get('a')?.status).toBe('waiting-limit')
		expect((await h.scheduler.resume('a')).ok).toBe(true)
		expect(h.scheduler.get('a')?.status).toBe('running')
	})

	it('does not continue by itself when the project switched auto-continue off', async () => {
		const h = harness()
		h.autoContinue.value = false
		await submitOk(h, spec('a'))
		h.reset.at = h.clock.now + 1000
		await h.scheduler.settled('a', { state: 'failed', text: 'rate limit' })
		expect(h.timers).toHaveLength(0)
		expect(h.told[0]).toContain('wait for Continue')
	})

	it('sets the timer for a waiting thread once auto-continue is switched back on', async () => {
		const h = harness()
		h.autoContinue.value = false
		await submitOk(h, spec('a'))
		h.reset.at = h.clock.now + 60_000
		await h.scheduler.settled('a', { state: 'failed', text: 'rate limit' })
		await h.scheduler.tick()
		expect(h.timers).toHaveLength(0)
		h.autoContinue.value = true
		await h.scheduler.tick()
		h.reset.at = undefined
		await h.advance(60_000)
		expect(h.scheduler.get('a')?.status).toBe('running')
	})

	it('counts a failure that is not a limit as a failure', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', { state: 'failed', text: 'the tests do not compile' })
		expect(h.scheduler.get('a')?.status).toBe('failed')
	})
})

describe('pause, resume and restart', () => {
	it('pauses a working thread, keeps it paused when its turn ends, and resumes it', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		expect((await h.scheduler.pause('a')).ok).toBe(true)
		expect(h.interrupted).toEqual(['a'])
		await h.scheduler.settled('a', { state: 'cancelled' })
		expect(h.scheduler.get('a')?.status).toBe('paused')
		expect((await h.scheduler.resume('a')).ok).toBe(true)
		expect(h.scheduler.get('a')?.status).toBe('running')
		expect(h.woken).toEqual(['a'])
	})

	it('refuses a message to a paused thread, and a resume of one that is working', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.pause('a')
		const sent = await h.scheduler.message('a', 'hello')
		expect(sent.ok).toBe(false)
		await h.scheduler.resume('a')
		const again = await h.scheduler.resume('a')
		expect(again.ok).toBe(false)
	})

	it('restarts a thread from its brief', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		expect((await h.scheduler.restart('a')).ok).toBe(true)
		expect(h.interrupted).toEqual(['a'])
		expect(h.woken).toEqual(['a'])
	})

	it('pauses every working or waiting thread for a paused project', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b', { after: ['a'] }))
		expect(await h.scheduler.pauseAll()).toEqual(['a', 'b'])
		await h.scheduler.settled('a', { state: 'completed' })
		expect(h.scheduler.get('b')?.status).toBe('paused')
	})
})

describe('stopping', () => {
	it('stops a thread for good and anything that waited for it never starts', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b', { after: ['a'] }))
		expect((await h.scheduler.stop('a', 'no longer needed')).ok).toBe(true)
		expect(h.stopped).toEqual(['a'])
		expect(h.scheduler.get('b')?.status).toBe('stopped')
		expect((await h.scheduler.stop('a', undefined)).ok).toBe(false)
	})

	it('stops every thread that has not ended when the setting is turned off, and says so once', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b', { after: ['a'] }))
		await submitOk(h, spec('c'))
		await h.scheduler.settled('c', { state: 'completed' })
		const stopped = await h.scheduler.stopAll('turned off', 'The overview was turned off.')
		expect(stopped).toEqual(['a', 'b'])
		expect(h.scheduler.get('c')?.status).toBe('done')
		expect(h.told).toEqual(['The overview was turned off.'])
		expect(await h.scheduler.stopAll('turned off', 'again')).toEqual([])
		expect(h.told).toHaveLength(1)
	})
})

describe('what a thread used', () => {
	it('adds tokens and cost over every turn', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', { state: 'completed', tokens: 1200, costUsd: 0.25 })
		await h.scheduler.message('a', 'more')
		await h.scheduler.settled('a', { state: 'completed', tokens: 800, costUsd: 0.1 })
		expect(h.scheduler.get('a')?.usage).toEqual({ tokens: 2000, costUsd: 0.35, turns: 2 })
	})
})

describe('after a restart', () => {
	it('brings a thread that was running back as interrupted, and starts nothing by itself', async () => {
		const first = harness()
		await submitOk(first, spec('a'))
		await submitOk(first, spec('done-one'))
		await first.scheduler.settled('done-one', { state: 'completed' })
		const second = harness(first.saved)
		const restored = second.scheduler.reload()
		expect(restored.map((entry) => entry.name)).toEqual(['a'])
		expect(second.scheduler.get('a')?.status).toBe('interrupted')
		expect(second.scheduler.get('done-one')?.status).toBe('done')
		expect(second.launches).toHaveLength(0)
		expect(second.timers).toHaveLength(0)
	})

	it('relaunches an interrupted thread as a resume, only when the person says so', async () => {
		const first = harness()
		await submitOk(first, spec('a'))
		const second = harness(first.saved)
		second.scheduler.reload()
		expect((await second.scheduler.resume('a')).ok).toBe(true)
		expect(second.launches).toHaveLength(1)
		expect(second.launches[0]).toMatchObject({ name: 'a', resume: true })
		expect(second.scheduler.get('a')?.status).toBe('running')
	})

	it('keeps a paused thread paused and a thread waiting for a limit as interrupted', async () => {
		const first = harness()
		await submitOk(first, spec('a'))
		await submitOk(first, spec('b'))
		await first.scheduler.pause('a')
		first.reset.at = first.clock.now + 1000
		await first.scheduler.settled('b', { state: 'failed', text: 'rate limit' })
		const second = harness(first.saved)
		second.scheduler.reload()
		expect(second.scheduler.get('a')?.status).toBe('paused')
		expect(second.scheduler.get('b')?.status).toBe('interrupted')
		expect(second.scheduler.get('b')?.resumeAt).toBeUndefined()
	})

	it('waits for the Overview to be opened when there is no conversation to start under', async () => {
		const first = harness()
		await submitOk(first, spec('a'))
		const second = harness(first.saved)
		second.scheduler.reload()
		second.launchAnswer.value = { ok: false, error: NEEDS_OVERVIEW }
		await second.scheduler.resume('a')
		expect(second.scheduler.get('a')?.status).toBe('queued')
		second.launchAnswer.value = { ok: true }
		await second.scheduler.overviewOpened()
		expect(second.scheduler.get('a')?.status).toBe('running')
		expect(second.launches[0]).toMatchObject({ name: 'a', resume: true })
	})
})

describe('messages', () => {
	it('wakes a thread that finished its piece of work', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', { state: 'completed' })
		expect((await h.scheduler.message('a', 'one more thing')).ok).toBe(true)
		expect(h.woken).toEqual(['a'])
		expect(h.scheduler.get('a')?.status).toBe('running')
	})

	it('starts a finished thread over when its conversation is gone (a worktree thread)', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', { state: 'completed' })
		h.live.delete('a')
		expect((await h.scheduler.message('a', 'follow up')).ok).toBe(true)
		expect(h.launches[1]).toMatchObject({ name: 'a', resume: true, text: 'follow up' })
	})

	it('refuses a thread that failed or was stopped', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.stop('a', undefined)
		expect((await h.scheduler.message('a', 'x')).ok).toBe(false)
	})
})

describe('a start that fails', () => {
	it('answers with the reason and leaves a failed record', async () => {
		const h = harness()
		h.launchAnswer.value = { ok: false, error: 'No such model' }
		const result = await h.scheduler.submit(spec('a'))
		expect(result).toEqual({ ok: false, error: 'No such model' })
		expect(h.scheduler.get('a')?.status).toBe('failed')
	})
})

describe('attacks on the limit pause, interrupts, stops and paused starts', () => {
	it('falls back to the time the failure names when the usage feed holds a time that has passed', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		h.reset.at = h.clock.now - 60_000
		await h.scheduler.settled('a', {
			state: 'failed',
			text: 'Usage limit reached. Try again in 2 hours.',
		})
		const a = h.scheduler.get('a') as ThreadEntry
		expect(a.status).toBe('waiting-limit')
		expect(a.resumeAt).toBe(h.clock.now + 2 * 3_600_000)
	})

	it('does not read the turn it cut short for a restart as the thread being interrupted', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		expect((await h.scheduler.restart('a')).ok).toBe(true)
		await h.scheduler.settled('a', { state: 'cancelled' })
		expect(h.scheduler.get('a')?.status).toBe('running')
		await h.scheduler.settled('a', { state: 'completed', text: 'done again' })
		expect(h.scheduler.get('a')?.status).toBe('done')
	})

	it('reads a completed task whose turn was cancelled as cut short, never as done', async () => {
		expect(turnEndState('completed', { stopReason: 'cancelled', status: 'cancelled' })).toBe(
			'cancelled',
		)
		expect(turnEndState('completed', { status: 'cancelled' })).toBe('cancelled')
		expect(turnEndState('completed', { stopReason: 'end_turn', status: 'completed' })).toBe(
			'completed',
		)
		expect(turnEndState('canceled', undefined)).toBe('cancelled')
		expect(turnEndState('failed', undefined)).toBe('failed')
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.settled('a', {
			state: turnEndState('completed', { stopReason: 'cancelled', status: 'cancelled' }),
			text: '',
		})
		expect(h.scheduler.get('a')?.status).toBe('interrupted')
	})

	it('does not swallow a later cut-short turn that nobody asked for', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await h.scheduler.restart('a')
		await h.scheduler.settled('a', { state: 'completed' })
		await h.scheduler.message('a', 'more')
		await h.scheduler.settled('a', { state: 'cancelled' })
		expect(h.scheduler.get('a')?.status).toBe('interrupted')
	})

	it('records a thread the person stopped from the app as stopped, so what waited for it never starts', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b', { after: ['a'] }))
		await h.scheduler.settled('a', { state: 'cancelled', stopped: true })
		expect(h.scheduler.get('a')?.status).toBe('stopped')
		expect(h.scheduler.get('b')?.status).toBe('stopped')
		expect(h.launches.map((l) => l.name)).toEqual(['a'])
	})

	it('puts a paused thread that never started back in line, so Resume does not skip what it waits for', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		await submitOk(h, spec('b', { after: ['a'] }))
		await h.scheduler.pauseAll()
		expect((await h.scheduler.resume('b')).ok).toBe(true)
		expect(h.launches.map((l) => l.name)).toEqual(['a'])
		expect(h.scheduler.get('b')?.status).toBe('queued')
		await h.scheduler.resume('a')
		await h.scheduler.settled('a', { state: 'completed' })
		expect(h.launches.map((l) => l.name)).toEqual(['a', 'b'])
	})

	it('keeps files held for a paused thread that never started when its paths meet a running one', async () => {
		const h = harness()
		h.git.value = false
		await submitOk(h, spec('a', { paths: ['src'] }))
		await submitOk(h, spec('b', { paths: ['src/x'] }))
		expect(h.scheduler.get('b')?.status).toBe('queued')
		await h.scheduler.pause('b')
		await h.scheduler.resume('b')
		expect(h.scheduler.get('b')?.status).toBe('queued')
		expect(h.launches.map((l) => l.name)).toEqual(['a'])
	})
})

describe('a thread remembers its conversation', () => {
	const session = generateSessionId()
	it('saves the link once and keeps it across a reload', async () => {
		const h = harness()
		await submitOk(h, spec('a'))
		h.scheduler.linked('a', session)
		expect(h.saved.find((entry) => entry.name === 'a')?.sessionId).toBe(session)
		const saves = h.saved
		h.scheduler.linked('a', session)
		expect(h.saved).toBe(saves)
		h.scheduler.linked('unknown', session)
		const again = harness(h.saved)
		again.scheduler.reload()
		expect(again.scheduler.get('a')?.sessionId).toBe(session)
	})
})
