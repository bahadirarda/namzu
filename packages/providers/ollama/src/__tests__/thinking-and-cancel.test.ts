import { describe, expect, it, vi } from 'vitest'

import { OllamaProvider } from '../client.js'

const params = { model: 'qwen3', messages: [{ role: 'user' as const, content: 'q' }] }

const line = (message: Record<string, unknown>, done = false) =>
	`${JSON.stringify({ message: { role: 'assistant', content: '', ...message }, done })}\n`

describe('a thinking model', () => {
	it('streams its thought as a block that closes before the reply, and counts each chunk', async () => {
		const provider = new OllamaProvider({
			fetch: async () =>
				new Response(
					line({ thinking: 'let me ' }) +
						line({ thinking: 'see' }) +
						line({ content: 'Answer' }) +
						line({}, true),
				),
		})
		const onStreamActivity = vi.fn()

		const seen: unknown[] = []
		for await (const { delta } of provider.chatStream({ ...params, onStreamActivity })) {
			if (delta.reasoning) seen.push(delta.reasoning)
			if (delta.content) seen.push(delta.content)
		}

		expect(seen).toEqual([
			{ index: 0, type: 'thinking', text: 'let me ' },
			{ index: 0, type: 'thinking', text: 'see' },
			{ index: 0, type: 'thinking', done: true },
			'Answer',
		])
		expect(onStreamActivity).toHaveBeenCalledTimes(4)
	})
})

describe('a request cancelled before the server answers', () => {
	it('aborts the request itself, so the server stops generating', async () => {
		let sent: (signal: AbortSignal) => void = () => {}
		const request = new Promise<AbortSignal>((resolve) => {
			sent = resolve
		})
		const provider = new OllamaProvider({
			fetch: (_url, init) => {
				sent(init?.signal as AbortSignal)
				// A server still loading its model: no response yet.
				return new Promise<Response>(() => {})
			},
		})
		const controller = new AbortController()
		const reply = (async () => {
			for await (const _ of provider.chatStream({ ...params, signal: controller.signal })) {
				// nothing arrives
			}
		})()
		const signal = await request

		controller.abort()

		await expect(reply).rejects.toMatchObject({ name: 'AbortError' })
		expect(signal.aborted).toBe(true)
	})
})
