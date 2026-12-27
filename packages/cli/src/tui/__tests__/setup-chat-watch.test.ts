import { DECISION_LOCAL_RECIPE, SETUP_IDLE_GRACE_MS, SETUP_MAX_WATCH_MS } from '@namzu/decision'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SetupReadView, SetupStart } from '../../integrations/decision/setup-chat.js'
import {
	SETUP_WATCH_POLL_MS,
	type SetupWatchDeps,
	openSetupConversation,
	watchSetup,
} from '../setup-chat-watch.js'

const INSTALLED = {
	id: 'kev-4b',
	label: 'Kev 4B',
	installedOn: 'http://127.0.0.1:11434',
	installedName: 'kev:4b-q4_K_M',
}
const MISSING = { id: 'kev-4b', label: 'Kev 4B' }

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function rig(over: { view?: () => SetupReadView; idle?: () => boolean } = {}) {
	const world = {
		installed: false,
		place: 'off' as SetupReadView['place'],
		idle: false,
		session: 'one' as string | undefined,
	}
	const said: string[] = []
	const found: string[] = []
	const ended = vi.fn()
	const connect = vi.fn()
	const test = vi.fn(async () => ({ ok: true, uncalibrated: false, text: 'Connected · 50 ms' }))
	const read = vi.fn(
		async (): Promise<SetupReadView> =>
			over.view?.() ?? {
				place: world.place,
				switchedOff: false,
				local: { servers: [], models: [world.installed ? INSTALLED : MISSING] },
			},
	)
	const deps: SetupWatchDeps = {
		recipe: DECISION_LOCAL_RECIPE,
		modelId: 'kev-4b',
		check: { read, connect, test },
		sessionId: 'one',
		currentSessionId: () => world.session,
		idle: over.idle ?? (() => world.idle),
		now: () => Date.now(),
		say: (text) => said.push(text),
		onFound: (text) => found.push(text),
		onEnd: ended,
	}
	return { world, said, found, ended, connect, test, read, deps }
}

const poll = (times = 1) => vi.advanceTimersByTimeAsync(SETUP_WATCH_POLL_MS * times)

describe('the terminal watch of a setup conversation', () => {
	it('connects and says one line when the model appears and nothing else was saved', async () => {
		const r = rig()
		watchSetup(r.deps)
		await poll(2)
		r.world.installed = true
		await poll()
		expect(r.connect).toHaveBeenCalledTimes(1)
		expect(r.said).toEqual(['Ready: Kev 4B on this computer, answers in about 50 ms.'])
		expect(r.ended).toHaveBeenCalledTimes(1)
		const reads = r.read.mock.calls.length
		await poll(10)
		expect(r.read).toHaveBeenCalledTimes(reads)
	})

	it('place changed meanwhile: an API saved after the press is never replaced; it asks first', async () => {
		const r = rig()
		watchSetup(r.deps)
		await poll()
		r.world.place = 'api'
		r.world.installed = true
		await poll()
		expect(r.connect).not.toHaveBeenCalled()
		expect(r.test).not.toHaveBeenCalled()
		expect(r.found).toEqual(['Found Kev 4B on this computer. Use it?'])
		expect(r.said).toEqual([])
	})

	it('Use it connects it after all', async () => {
		const r = rig()
		r.world.place = 'api'
		r.world.installed = true
		const watch = watchSetup(r.deps)
		await poll()
		expect(r.connect).not.toHaveBeenCalled()
		await watch.useFound()
		expect(r.connect).toHaveBeenCalledTimes(1)
		expect(r.said).toEqual(['Ready: Kev 4B on this computer, answers in about 50 ms.'])
	})

	it('stopping during discovery prevents saving, testing and later Use it', async () => {
		const r = rig()
		r.world.installed = true
		const watch = watchSetup(r.deps)
		const checking = watch.tick()
		watch.stop()
		await checking
		await watch.useFound()
		expect(r.connect).not.toHaveBeenCalled()
		expect(r.test).not.toHaveBeenCalled()
	})

	it('Cancel (stop) ends it with no further look and no line', async () => {
		const r = rig()
		const watch = watchSetup(r.deps)
		await poll()
		watch.stop()
		const reads = r.read.mock.calls.length
		await poll(10)
		expect(r.read).toHaveBeenCalledTimes(reads)
		expect(r.said).toEqual([])
	})

	it('leaving the setup conversation ends it quietly', async () => {
		const r = rig()
		watchSetup(r.deps)
		await poll()
		r.world.session = 'two'
		await poll()
		const reads = r.read.mock.calls.length
		r.world.installed = true
		await poll(10)
		expect(r.read).toHaveBeenCalledTimes(reads)
		expect(r.connect).not.toHaveBeenCalled()
		expect(r.said).toEqual([])
		expect(r.ended).toHaveBeenCalledTimes(1)
	})

	it('the app ending stops it', async () => {
		const r = rig()
		const controller = new AbortController()
		watchSetup({ ...r.deps, signal: controller.signal })
		await poll()
		controller.abort()
		const reads = r.read.mock.calls.length
		await poll(10)
		expect(r.read).toHaveBeenCalledTimes(reads)
	})

	it('the conversation ending, idle after its last reply, with the model missing says the failure line', async () => {
		const r = rig()
		watchSetup(r.deps)
		r.world.idle = false
		await poll(2)
		r.world.idle = true
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS - SETUP_WATCH_POLL_MS * 2)
		expect(r.said).toEqual([])
		await poll(3)
		expect(r.said).toEqual([
			'Setup did not finish: the conversation ended before the model was installed. Nothing was changed in Namzu.',
		])
		expect(r.connect).not.toHaveBeenCalled()
	})

	it('a conversation that has not started its first turn yet is not an ended one', async () => {
		const r = rig()
		r.world.idle = true
		watchSetup(r.deps)
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS * 3)
		expect(r.said).toEqual([])
	})

	it('a conversation that is still working is not given up on at fifteen minutes', async () => {
		const r = rig()
		r.world.idle = false
		watchSetup(r.deps)
		await vi.advanceTimersByTimeAsync(15 * 60_000 + SETUP_WATCH_POLL_MS * 2)
		expect(r.said).toEqual([])
	})

	it('thirty minutes is the most it watches, then it says the failure line', async () => {
		const r = rig()
		r.world.idle = false
		watchSetup(r.deps)
		await vi.advanceTimersByTimeAsync(SETUP_MAX_WATCH_MS + SETUP_WATCH_POLL_MS * 2)
		expect(r.said).toEqual([
			'Setup did not finish: the model did not appear within 30 minutes. Nothing was changed in Namzu.',
		])
		const reads = r.read.mock.calls.length
		await poll(10)
		expect(r.read).toHaveBeenCalledTimes(reads)
	})

	it('the model appearing wins over a conversation that ended', async () => {
		const r = rig()
		watchSetup(r.deps)
		await poll()
		r.world.idle = true
		r.world.installed = true
		await vi.advanceTimersByTimeAsync(SETUP_IDLE_GRACE_MS + SETUP_WATCH_POLL_MS)
		expect(r.connect).toHaveBeenCalledTimes(1)
		expect(r.said[0]).toContain('Ready')
	})
})

describe('opening the terminal setup conversation', () => {
	const START: SetupStart = {
		recipe: 'decision-local',
		title: 'Set up the local decision model',
		message: 'Set up a small local model.',
		permissionMode: 'prompt',
		workingLine: 'Setting up in a conversation…',
		model: { id: 'kev-4b', label: 'Kev 4B' },
		idleGraceMs: SETUP_IDLE_GRACE_MS,
		maxWatchMs: SETUP_MAX_WATCH_MS,
	}

	it('sets ask-first and nothing else of permissions, even when the default is Full access', async () => {
		const calls: string[] = []
		const mode = { current: 'bypass' as string }
		const id = await openSetupConversation(START, {
			startFresh: async () => {
				calls.push('fresh')
				return true
			},
			aborted: () => false,
			setMode: (value) => {
				calls.push(`mode:${value}`)
				mode.current = value
			},
			sessionId: () => 'one',
			setTitle: async (_id, title) => {
				calls.push(`title:${title}`)
			},
			say: () => calls.push('say'),
			queue: (text) => calls.push(`queue:${text}`),
		})
		expect(id).toBe('one')
		expect(mode.current).toBe('prompt')
		// No allowlist step: the whole of what the job did to the conversation.
		expect(calls).toEqual([
			'fresh',
			'mode:prompt',
			'title:Set up the local decision model',
			'say',
			'queue:Set up a small local model.',
		])
	})

	it('does nothing when the new conversation did not open', async () => {
		const setMode = vi.fn()
		const queue = vi.fn()
		await openSetupConversation(START, {
			startFresh: async () => false,
			aborted: () => false,
			setMode,
			sessionId: () => 'one',
			setTitle: async () => {},
			say: () => {},
			queue,
		})
		expect(setMode).not.toHaveBeenCalled()
		expect(queue).not.toHaveBeenCalled()
	})
})
