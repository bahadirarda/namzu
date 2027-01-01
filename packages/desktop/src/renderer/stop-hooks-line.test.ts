import type { AcpSessionUpdate } from '@namzu/sdk'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ThreadState, applyEvent, emptyThread } from '../shared/projection.js'
import {
	STOPPING,
	STOP_HOOKS_RUNNING,
	STOP_HOOKS_SHOWN_MS,
	WAITING_FOR_YOU,
	liveIndicator,
} from './transcript-motion.js'
import { Transcript } from './transcript.js'

/** The live line names hooks that still run when a reply ends, once they have run a second. */

const START = 10_000
function update(thread: ThreadState, value: AcpSessionUpdate): ThreadState {
	return applyEvent(thread, {
		kind: 'update',
		sessionId: 's',
		projectId: 'p',
		update: value,
		at: Date.now(),
	})
}
function replied(): ThreadState {
	let thread = applyEvent(
		applyEvent(emptyThread(), { kind: 'prompt', sessionId: 's', prompt: 'Do it', at: START }),
		{ kind: 'state', sessionId: 's', running: true, queued: [] },
	)
	thread = update(thread, { kind: 'agent_message_chunk', text: 'Done.' })
	return update(thread, { kind: 'agent_message', status: 'completed', stopReason: 'end_turn' })
}
const hook = (thread: ThreadState, running: boolean) =>
	update(thread, { kind: 'stop_hook', running })
const words = (thread: ThreadState) => liveIndicator(thread).words
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
const shown = (thread: ThreadState) =>
	renderToStaticMarkup(createElement(Transcript, { thread })).replace(/<[^>]+>/g, '')

beforeEach(() => {
	vi.useFakeTimers()
	vi.setSystemTime(START)
})
afterEach(() => {
	vi.useRealTimers()
})

describe('hooks that run when a reply ends', () => {
	it('are named after a second, until they end', () => {
		let thread = hook(replied(), true)
		later(STOP_HOOKS_SHOWN_MS - 1)
		expect(words(thread)).not.toBe(STOP_HOOKS_RUNNING)
		expect(shown(thread)).not.toContain(STOP_HOOKS_RUNNING)
		later(1)
		expect(words(thread)).toBe(STOP_HOOKS_RUNNING)
		expect(shown(thread)).toContain(STOP_HOOKS_RUNNING)
		thread = hook(thread, false)
		expect(words(thread)).not.toBe(STOP_HOOKS_RUNNING)
		expect(thread.stopHooks).toBeUndefined()
	})

	it('that end within the second are never named', () => {
		let thread = hook(replied(), true)
		later(200)
		thread = hook(thread, false)
		later(STOP_HOOKS_SHOWN_MS)
		expect(words(thread)).not.toBe(STOP_HOOKS_RUNNING)
	})

	it('are named until the last of them has ended, counted from the first', () => {
		let thread = hook(replied(), true)
		later(300)
		thread = hook(thread, true)
		later(STOP_HOOKS_SHOWN_MS - 300)
		expect(words(thread)).toBe(STOP_HOOKS_RUNNING)
		thread = hook(thread, false)
		expect(words(thread)).toBe(STOP_HOOKS_RUNNING)
		expect(hook(thread, false).stopHooks).toBeUndefined()
	})

	it('give way to the model writing again and to the turn ending', () => {
		const running = hook(replied(), true)
		expect(
			update(running, { kind: 'agent_thought_chunk', text: 'Again' }).stopHooks,
		).toBeUndefined()
		expect(update(running, { kind: 'agent_message_chunk', text: 'More' }).stopHooks).toBeUndefined()
		expect(
			applyEvent(running, { kind: 'activity', sessionId: 's', phase: 'model', at: Date.now() })
				.stopHooks,
		).toBeUndefined()
		expect(
			update(running, { kind: 'turn_ended', stopReason: 'end_turn' }).stopHooks,
		).toBeUndefined()
		expect(
			applyEvent(running, { kind: 'state', sessionId: 's', running: false, queued: [] }).stopHooks,
		).toBeUndefined()
	})

	it('stay behind a wait for the person and a stop asked for', () => {
		const running = hook(replied(), true)
		later(STOP_HOOKS_SHOWN_MS)
		expect(liveIndicator(running, { stopping: true }).words).toBe(STOPPING)
		const asked = applyEvent(running, {
			kind: 'permission',
			request: {
				id: 'r',
				sessionId: 's',
				projectId: 'p',
				calls: [{ id: 'c', name: 'bash', input: {}, isDestructive: false }],
			},
		})
		expect(words(asked)).toBe(WAITING_FOR_YOU)
	})

	it('says nothing once the turn is over', () => {
		const over = update(replied(), { kind: 'turn_ended', stopReason: 'end_turn' })
		expect(hook(over, true).stopHooks).toBeUndefined()
	})
})
