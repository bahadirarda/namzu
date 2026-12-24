import type { ChatCompletionParams } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ZenProvider } from '../client.js'

afterEach(() => {
	vi.restoreAllMocks()
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

const encoder = new TextEncoder()
const frame = (delta: Record<string, unknown>, finish: string | null = null) =>
	encoder.encode(
		`data: ${JSON.stringify({
			id: 'c1',
			object: 'chat.completion.chunk',
			created: 1,
			model: 'm',
			choices: [{ index: 0, delta, finish_reason: finish }],
		})}\n\n`,
	)

/** A chat stream the test writes, under fake time. */
function open(params: Partial<ChatCompletionParams> = {}) {
	vi.useFakeTimers()
	// Native AbortSignal.timeout uses a timer outside Vitest's fake clock.
	vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
		const controller = new AbortController()
		setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), ms)
		return controller.signal
	})
	let body!: ReadableStreamDefaultController<Uint8Array>
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: unknown, init?: RequestInit) => {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					body = controller
					init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
				},
			})
			return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
		}),
	)
	const provider = new ZenProvider(
		// Unlike each other, so a test tells which of the two bounds the stream.
		{ apiKey: 'k', protocol: 'chat', timeout: 500, streamIdleTimeout: 1000 },
		'zen',
	)
	const reply = (async () => {
		let text = ''
		for await (const chunk of provider.chatStream({
			model: 'm',
			messages: [{ role: 'user', content: 'hi' }],
			...params,
		})) {
			text += chunk.delta.content ?? ''
		}
		return text
	})()
	return {
		reply,
		write: (bytes: Uint8Array) => body.enqueue(bytes),
		end: () => body.close(),
	}
}

describe('a stream bounded by its silence', () => {
	it('outlives the request timeout while it keeps arriving, and counts each event', async () => {
		const onStreamActivity = vi.fn()
		const stream = open({ onStreamActivity })
		for (const word of ['a', 'b', 'c']) {
			await vi.advanceTimersByTimeAsync(800)
			stream.write(frame({ content: word }))
		}
		stream.write(frame({}, 'stop'))
		stream.end()

		await expect(stream.reply).resolves.toBe('abc')
		expect(onStreamActivity).toHaveBeenCalledTimes(4)
	})

	it('is cut once it goes silent for that long, counted from the last event', async () => {
		const stream = open()
		let settled = false
		const note = () => {
			settled = true
		}
		void stream.reply.then(note, note)
		const cut = expect(stream.reply).rejects.toMatchObject({ kind: 'network' })
		await vi.advanceTimersByTimeAsync(800)
		stream.write(frame({ content: 'a' }))
		await vi.advanceTimersByTimeAsync(999)
		expect(settled).toBe(false)
		await vi.advanceTimersByTimeAsync(2)
		await cut
	})

	it('refuses a silence limit that is not a positive whole number', () => {
		expect(() => new ZenProvider({ apiKey: 'k', streamIdleTimeout: 0 }, 'zen')).toThrow(
			/streamIdleTimeout/,
		)
	})
})

describe('a request that never left this computer', () => {
	it('is reported as never sent', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				throw new TypeError('fetch failed', {
					cause: Object.assign(new Error('connect ECONNREFUSED'), {
						code: 'ECONNREFUSED',
						syscall: 'connect',
					}),
				})
			}),
		)
		const provider = new ZenProvider({ apiKey: 'k', protocol: 'chat' }, 'zen')
		const reply = (async () => {
			for await (const _ of provider.chatStream({
				model: 'm',
				messages: [{ role: 'user', content: 'hi' }],
			})) {
				// nothing arrives
			}
		})()

		await expect(reply).rejects.toMatchObject({ kind: 'network', neverSent: true })
	})
})
