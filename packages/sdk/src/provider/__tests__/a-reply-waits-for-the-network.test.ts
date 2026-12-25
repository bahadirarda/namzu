import { describe, expect, it } from 'vitest'

import { neverSent } from '../../types/provider/errors.js'
import type { ChatCompletionParams, LLMProvider, StreamChunk } from '../../types/provider/index.js'
import { type ProviderConnectionWait, withProviderRetry } from '../retry.js'

/**
 * A request that never left the computer is waited for, not counted: nothing
 * can be done twice, and there is nothing wrong with the request. Waits are
 * recorded instead of slept.
 */

const PARAMS = { model: 'm', messages: [] } as unknown as ChatCompletionParams

const refused = () =>
	new TypeError('fetch failed', {
		cause: Object.assign(new Error('connect ECONNREFUSED'), {
			code: 'ECONNREFUSED',
			syscall: 'connect',
		}),
	})
const reset = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })

/** Fails `failures` times, then answers. */
function failing(failures: number, error: () => Error): LLMProvider & { calls: number } {
	const provider = {
		id: 'failing',
		name: 'Failing',
		calls: 0,
		async *chatStream(): AsyncIterable<StreamChunk> {
			if (++provider.calls <= failures) throw error()
			yield { id: 'c', delta: { content: 'answer' } }
		},
	}
	return provider
}

async function send(
	provider: LLMProvider,
	connectionWait: ProviderConnectionWait,
	waitsFor?: () => boolean,
) {
	const slept: number[] = []
	const notices: (string | undefined)[] = []
	let text = ''
	const wrapped = withProviderRetry(provider, {
		config: { maxRetries: 1, initialDelayMs: 1_000, maxDelayMs: 2_000, connectionWait },
		...(waitsFor ? { waitsFor } : {}),
		random: () => 1,
		sleepFn: async (ms) => {
			slept.push(ms)
		},
	})
	let failure: unknown
	try {
		for await (const chunk of wrapped.chatStream(PARAMS)) {
			if (chunk.retry) notices.push(chunk.retry.waiting)
			text += chunk.delta.content ?? ''
		}
	} catch (error) {
		failure = error
	}
	return { slept, notices, text, failure }
}

describe('waiting for a connection', () => {
	it('spends none of the counted tries, and waits no longer than its cap', async () => {
		const provider = failing(5, refused)
		const sent = await send(provider, { maxDelayMs: 4_000 })
		expect(sent.text).toBe('answer')
		expect(sent.notices).toEqual(Array(5).fill('connection'))
		expect(Math.max(...sent.slept)).toBe(4_000)
		expect(provider.calls).toBe(6)
	})

	it('goes back to the counted tries once the allowance is spent', async () => {
		const provider = failing(10, refused)
		const allowance = { remainingMs: 2_500 }
		const sent = await send(provider, { maxDelayMs: 2_000, allowance })
		expect(allowance.remainingMs).toBe(0)
		expect(sent.notices).toEqual(['connection', 'connection', undefined])
		expect(sent.failure).toBeDefined()
		// Two waits, then the one counted retry.
		expect(provider.calls).toBe(4)
	})

	it('counts a failure of a request that may have arrived', async () => {
		const sent = await send(failing(10, reset), { maxDelayMs: 2_000 })
		expect(sent.notices).toEqual([undefined])
		expect(sent.failure).toBeDefined()
	})

	it('counts a request nobody would be told it is waiting for', async () => {
		const sent = await send(failing(10, refused), { maxDelayMs: 2_000 }, () => false)
		expect(sent.notices).toEqual([undefined])
	})
})

describe('a request that never left the computer', () => {
	it.each([
		['a name that did not resolve', { code: 'ENOTFOUND', syscall: 'getaddrinfo' }, true],
		['a connection that timed out opening', { code: 'ETIMEDOUT', syscall: 'connect' }, true],
		['a driver that says so', { neverSent: true }, true],
		['a timeout on an open connection', { code: 'ETIMEDOUT', syscall: 'read' }, false],
		['a timeout that names no call', { code: 'ETIMEDOUT' }, false],
		['a route lost under a write', { code: 'ENETUNREACH', syscall: 'write' }, false],
		['a reset', { code: 'ECONNRESET' }, false],
	])('is told apart: %s', (_name, fields, expected) => {
		expect(neverSent(new Error('failed', { cause: Object.assign(new Error(), fields) }))).toBe(
			expected,
		)
	})
})
