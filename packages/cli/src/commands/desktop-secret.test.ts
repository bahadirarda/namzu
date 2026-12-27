import { describe, expect, it } from 'vitest'

import { SECRET_ASK_METHOD, SECRET_CANCEL_METHOD, askSecretOfApp } from './desktop-secret.js'

/** The engine's side of the app's hidden box: what it asks, and when it takes the box down. */

const request = { prompt: 'Password:', program: 'ssh', command: 'ssh host' }

describe('asking the app for a password', () => {
	it('hands back what was typed, and nothing that is not text', async () => {
		const sent: [string, Record<string, unknown>][] = []
		let reply: unknown = { answer: 'typed' }
		const askClient = async (method: string, params: Record<string, unknown>) => {
			sent.push([method, params])
			return reply
		}
		const signal = new AbortController().signal
		expect(await askSecretOfApp(askClient, 's1', request, signal)).toBe('typed')
		expect(sent).toEqual([
			[SECRET_ASK_METHOD, { sessionId: 's1', requestId: expect.any(String), ...request }],
		])
		for (reply of [{}, null, { answer: 7 }])
			expect(await askSecretOfApp(askClient, 's1', request, signal)).toBeUndefined()
	})

	it('takes the box down when the program that asked has gone', async () => {
		const sent: [string, Record<string, unknown>][] = []
		const gone = new AbortController()
		const askClient = (method: string, params: Record<string, unknown>, signal?: AbortSignal) => {
			sent.push([method, params])
			if (method === SECRET_CANCEL_METHOD) return Promise.resolve({})
			return new Promise<never>((_, reject) =>
				signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
			)
		}
		const answer = askSecretOfApp(askClient, 's1', request, gone.signal)
		gone.abort()
		expect(await answer).toBeUndefined()
		expect(sent.map(([method]) => method)).toEqual([SECRET_ASK_METHOD, SECRET_CANCEL_METHOD])
		expect(sent[1]?.[1]).toEqual({ sessionId: 's1', requestId: sent[0]?.[1].requestId })
	})

	it('asks nothing for a program that already stopped, and nothing when the app fails', async () => {
		const gone = new AbortController()
		gone.abort()
		let asked = 0
		const failing = async () => {
			asked += 1
			throw new Error('closed')
		}
		expect(await askSecretOfApp(failing, 's1', request, gone.signal)).toBeUndefined()
		expect(asked).toBe(0)
		expect(
			await askSecretOfApp(failing, 's1', request, new AbortController().signal),
		).toBeUndefined()
		expect(asked).toBe(1)
	})
})
