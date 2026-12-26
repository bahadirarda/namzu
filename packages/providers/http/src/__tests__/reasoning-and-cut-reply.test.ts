import type { StreamChunk } from '@namzu/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HttpProvider } from '../client.js'
import type { HttpDialect } from '../types.js'

/**
 * What a compatible server streams beside its reply, and what is left of a
 * reply whose connection fails: one that already said why it stopped is whole.
 */

const encoder = new TextEncoder()
const data = (body: unknown) => `data: ${JSON.stringify(body)}\n\n`
const delta = (fields: Record<string, unknown>, finish?: string) =>
	data({ id: 'r', choices: [{ index: 0, delta: fields, finish_reason: finish ?? null }] })

/** Serves the frames, then fails the connection where `cut`. */
function serve(frames: readonly string[], cut = false) {
	const left = [...frames]
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async () => {
			const body = new ReadableStream<Uint8Array>({
				pull(controller) {
					const next = left.shift()
					if (next !== undefined) controller.enqueue(encoder.encode(next))
					else if (cut) controller.error(new Error('socket hang up'))
					else controller.close()
				},
			})
			return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
		}),
	)
}

async function collect(dialect: HttpDialect, into: StreamChunk[] = [], onActivity = () => {}) {
	const provider = new HttpProvider({ baseURL: 'https://example.test', dialect })
	for await (const chunk of provider.chatStream({
		model: 'm',
		messages: [{ role: 'user', content: 'q' }],
		onStreamActivity: onActivity,
	})) {
		into.push(chunk)
	}
	return into
}

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('reasoning a compatible server streams', () => {
	it('is a block of its own that closes before the reply, under either field name', async () => {
		serve([
			delta({ reasoning_content: 'first ' }),
			delta({ reasoning: 'second' }),
			delta({ content: 'Answer' }),
			delta({ reasoning: 'again' }),
			delta({}, 'stop'),
			'data: [DONE]\n\n',
		])
		const onActivity = vi.fn()

		const seen = (await collect('openai', [], onActivity)).flatMap((chunk) => [
			...(chunk.delta.reasoning ? [chunk.delta.reasoning] : []),
			...(chunk.delta.content ? [chunk.delta.content] : []),
		])

		expect(seen).toEqual([
			{ index: 0, type: 'thinking', text: 'first ' },
			{ index: 0, type: 'thinking', text: 'second' },
			{ index: 0, type: 'thinking', done: true },
			'Answer',
			{ index: 1, type: 'thinking', text: 'again' },
			{ index: 1, type: 'thinking', done: true },
		])
		expect(onActivity).toHaveBeenCalledTimes(6)
	})
})

describe('a connection that fails late in a reply', () => {
	const toolCall = [
		data({ type: 'message_start', message: { id: 'm1' } }),
		data({
			type: 'content_block_start',
			index: 0,
			content_block: { type: 'tool_use', id: 'toolu_1', name: 'read' },
		}),
		data({
			type: 'content_block_delta',
			index: 0,
			delta: { type: 'input_json_delta', partial_json: '{}' },
		}),
		data({ type: 'content_block_stop', index: 0 }),
	]
	const stopped = data({ type: 'message_delta', delta: { stop_reason: 'tool_use' } })

	it('leaves a reply that said why it stopped whole', async () => {
		serve([delta({ content: 'All of it' }, 'stop')], true)
		expect((await collect('openai')).at(-1)?.finishReason).toBe('stop')

		serve([...toolCall, stopped], true)
		expect((await collect('anthropic')).at(-1)?.finishReason).toBe('tool_calls')
	})

	it('has already closed a whole tool call when it fails before the stop reason', async () => {
		serve(toolCall, true)
		const chunks: StreamChunk[] = []
		await expect(collect('anthropic', chunks)).rejects.toMatchObject({ kind: 'network' })
		expect(chunks.flatMap((chunk) => chunk.delta.toolCallEnd ?? [])).toEqual([
			{ index: 0, id: 'toolu_1', standsAlone: true },
		])
	})
})
