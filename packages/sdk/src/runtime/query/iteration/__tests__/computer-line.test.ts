import { describe, expect, it } from 'vitest'
import type { ChatCompletionParams, StreamChunk } from '../../../../types/provider/index.js'
import { computerLineReader } from '../computer-line.js'

const prefix = '@cu-abcdef12'
const params: ChatCompletionParams = {
	model: 'test-model',
	messages: [],
	tools: [
		{
			type: 'function',
			function: { name: 'computer_use', description: 'Computer use', parameters: {} },
		},
	],
}

function chunk(content: string, extra: Partial<StreamChunk> = {}): StreamChunk {
	return { id: 'response-1', delta: { content }, ...extra }
}

describe('computerLineReader', () => {
	it('gates unless the request is a single computer_use tool call context', () => {
		expect(computerLineReader(params)).toBeUndefined()
		expect(computerLineReader(params, 'not-a-token')).toBeUndefined()
		expect(
			computerLineReader({ ...params, responseFormat: { type: 'json_object' } }, prefix),
		).toBeUndefined()
		expect(
			computerLineReader({ ...params, tools: [...params.tools!, params.tools![0]!] }, prefix),
		).toBeUndefined()
		expect(computerLineReader({ ...params, toolChoice: 'none' }, prefix)).toBeUndefined()
		expect(
			computerLineReader(
				{ ...params, toolChoice: { type: 'function', function: { name: 'other' } } },
				prefix,
			),
		).toBeUndefined()
	})

	it('waits for a split prefix and commits the complete line at its newline', () => {
		const read = computerLineReader(params, prefix)!
		expect(read(chunk('@cu-abc'))).toBe('wait')
		const result = read(chunk('def12 windows\nnext text'))
		expect(result).not.toBe('wait')
		expect(result).not.toBe('invalid')
		if (result === 'wait' || result === 'invalid') throw new Error('expected a committed command')
		expect(result.committedChars).toBe(`${prefix} windows\nnext text`.length)
		expect(result.chunk.delta.toolCalls?.[0]?.function?.name).toBe('computer_use')
		expect(JSON.parse(result.chunk.delta.toolCalls?.[0]?.function?.arguments ?? '{}')).toEqual({
			type: 'list_windows',
		})
	})

	it('preserves split near misses and passes later matching-looking text through', () => {
		const read = computerLineReader(params, prefix)!
		expect(read(chunk('@cu-abcdef1'))).toBe('wait')
		const mismatch = read(chunk('x windows\n'))
		expect(mismatch).not.toBe('wait')
		expect(mismatch).not.toBe('invalid')
		if (mismatch === 'wait' || mismatch === 'invalid')
			throw new Error('expected near miss passthrough')
		expect(mismatch.chunk.delta.content).toBe('@cu-abcdef1x windows\n')
		const later = read(chunk(`${prefix} windows\n`))
		expect(later).toEqual({ chunk: chunk(`${prefix} windows\n`) })
	})

	it.each([
		['driver text', { delta: { content: ' windows\n', contentOrigin: 'driver' as const } }],
		[
			'commentary',
			{ delta: { content: ' windows\n', textPart: { id: 'p1', phase: 'commentary' as const } } },
		],
		[
			'mixed tool text',
			{ delta: { content: ' windows\n', reasoning: { index: 0, text: 'thinking' } } },
		],
		['tool call', { delta: { content: ' windows\n', toolCalls: [{ index: 0 }] } }],
		['settled snapshot', { delta: { content: ' windows\n' }, textParts: [] }],
	])('does not commit after a split prefix followed by %s', (_label, extra) => {
		const read = computerLineReader(params, prefix)!
		expect(read(chunk(prefix.slice(0, 6)))).toBe('wait')
		expect(read(chunk(`${prefix.slice(6)} `))).toBe('wait')
		expect(read({ id: 'response-1', ...extra } as StreamChunk)).toBe('invalid')
	})

	it('rejects overlong command lines and a changed content identity', () => {
		const overlong = computerLineReader(params, prefix)!
		expect(overlong(chunk(`${prefix} ${'x'.repeat(4_100)}`))).toBe('invalid')

		const changed = computerLineReader(params, prefix)!
		expect(
			changed(chunk('@cu-abc', { delta: { content: '@cu-abc', textPart: { id: 'part-1' } } })),
		).toBe('wait')
		expect(
			changed(
				chunk('def12 windows\n', {
					delta: { content: 'def12 windows\n', textPart: { id: 'part-2' } },
				}),
			),
		).toBe('invalid')
	})

	it('rejects a stream that finishes before the command newline', () => {
		const read = computerLineReader(params, prefix)!
		expect(read(chunk(`${prefix} windows`, { finishReason: 'stop' }))).toBe('invalid')
	})
})
