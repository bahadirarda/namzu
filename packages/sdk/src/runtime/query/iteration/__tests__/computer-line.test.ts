import { describe, expect, it, vi } from 'vitest'
import type { ChatCompletionParams, StreamChunk } from '../../../../types/provider/index.js'
import { computerLineReader } from '../computer-line.js'

const prefix = '@cu-abcdef12'
const marked = (line: string) => [prefix, line].join(' ')
const params: ChatCompletionParams = {
	model: 'test-model',
	messages: [],
	tools: [
		{
			type: 'function',
			function: {
				name: 'computer_use',
				description: 'Computer use',
				parameters: {},
			},
		},
	],
}

function chunk(content: string, extra: Partial<StreamChunk> = {}): StreamChunk {
	return { id: 'response-1', delta: { content }, ...extra }
}

describe('computerLineReader', () => {
	it.each([
		['ctrl', 'u'],
		['cmd', 'left'],
		['cmd', 'f'],
	])('commits %s+%s as one reviewed key only at the release boundary', (mod, key) => {
		const chord = `${mod}+${key}`
		const lines = [`hold ${mod} s17`, `press ${key}`, 'release'].map(marked)
		const input = [...lines, ''].join('\r\n')
		for (const parts of [[...input], [`${input}.\n`], [input]]) {
			const read = computerLineReader(params, prefix, undefined, undefined, {
				commandChords: [chord],
			})!
			const last = parts.pop()!
			for (const part of parts) expect(read(chunk(part))).toBe('wait')
			const commit = read(chunk(last))
			if (typeof commit === 'string') throw new Error('expected a bounded key chord')
			expect(commit.more).toBeUndefined()
			expect(commit.chunk.delta.toolCalls).toHaveLength(1)
			expect(JSON.parse(commit.chunk.delta.toolCalls?.[0]?.function?.arguments ?? '{}')).toEqual({
				type: 'key',
				screenshot_id: 's17',
				delivery_mode: 'foreground',
				keys: chord,
			})
			expect(read(chunk(input))).toBe('invalid')
		}
	})

	it('refuses incomplete, unadvertised, or compound keyboard gestures', () => {
		const chord = ['hold ctrl s1', 'press u', 'release']
		const packet = (lines: string[]) =>
			chunk([...lines.map(marked), ''].join('\n'), { finishReason: 'stop' })
		expect(computerLineReader(params, prefix)!(packet(chord))).toBe('invalid')
		const create = () =>
			computerLineReader(params, prefix, undefined, undefined, {
				commandChords: ['ctrl+u', 'cmd+q', 'ctrl+enter', 'ctrl+uu'],
			})!
		for (const steps of [
			chord.slice(0, 1),
			chord.slice(0, 2),
			chord.slice(1),
			['hold ctrl', 'press u', 'release'],
			['hold ctrl s1', 'press e', 'release'],
			['hold ctrl s1', 'press uu', 'release'],
			['hold ctrl s1', 'press enter', 'release'],
			['hold cmd s1', 'press q', 'release'],
			['hold ctrl s1', 'press u', 'press u', 'release'],
			['more hold ctrl s1', 'press u', 'release'],
			[...chord, 'text s1 secret'],
			[...chord, 'release'],
		])
			expect(create()(packet(steps))).toBe('invalid')
		const read = create()
		expect(read(chunk(`${marked('hold ctrl s1')}\n`))).toBe('wait')
		expect(
			read(
				chunk([marked('press u'), marked('release'), ''].join('\n'), {
					id: 'other',
				}),
			),
		).toBe('invalid')
	})

	it('uses the clock at the committing newline and retains the absolute execution deadline', () => {
		let current = 100
		const now = vi.fn(() => current)
		const read = computerLineReader(params, prefix, undefined, undefined, { maxWaitMs: 50, now })!
		expect(read(chunk(marked('wait 180')))).toBe('wait')
		expect(now).not.toHaveBeenCalled()
		current = 140.75
		const result = read(chunk('\n'))
		if (typeof result === 'string') throw new Error('expected a bounded wait')
		expect(now).toHaveBeenCalledOnce()
		expect(JSON.parse(result.chunk.delta.toolCalls?.[0]?.function?.arguments ?? '{}')).toEqual({
			type: 'wait',
			ms: 40,
			until_ms: 180,
		})
	})

	it('applies the per-turn capabilities to standalone and streamed pointer commands', () => {
		const options = {
			maxCoordinate: 10,
			mouseClickButtons: ['right'] as const,
			mouseDragButtons: ['middle'] as const,
			scroll: true,
		}
		const parse = (lines: string[]) => {
			const read = computerLineReader(params, prefix, undefined, undefined, options)!
			const result = read(chunk([...lines.map(marked), ''].join('\n')))
			return typeof result === 'string'
				? result
				: JSON.parse(result.chunk.delta.toolCalls?.[0]?.function?.arguments ?? '{}')
		}
		expect(parse(['move s4 8,2', 'click right'])).toEqual(parse(['click s4 8,2 right']))
		expect(parse(['move s4 8,2', 'click right'])).toMatchObject({
			type: 'mouse_click',
			button: 'right',
		})
		expect(parse(['move s4 8,2', 'drag middle', 'move10,10 s4', 'release'])).toMatchObject({
			type: 'mouse_drag',
			button: 'middle',
		})
		expect(parse(['scroll0,-5 s4 8,2'])).toMatchObject({ type: 'scroll', direction: 'left' })
		expect(parse(['move s4 8,2', 'drag right', 'move10,10 s4', 'release'])).toBe('invalid')
		expect(parse(['move s4 8,2', 'drag middle', 'move10,11 s4', 'release'])).toBe('invalid')
		expect(parse(['more scroll+3 s4 8,2'])).toBe('invalid')
		expect(parse(['move s4 8,2', 'click middle'])).toBe('invalid')
		expect(parse(['move s4 8,2', 'click right', 'sleep'])).toBe('invalid')
	})

	it('resolves signed axes only when the whole same-frame drag has arrived', () => {
		const resolve = vi
			.fn()
			.mockReturnValueOnce({ x: 10, y: 8 })
			.mockReturnValueOnce({ x: 7, y: 20 })
		const read = computerLineReader(params, prefix, undefined, resolve)!
		const lines = ['move s3 10,+5', 'drag', 'move-3,20 s3', 'release']
		const content = [...lines.map(marked), ''].join('\n')
		for (const char of content.slice(0, -1)) expect(read(chunk(char))).toBe('wait')
		expect(resolve).not.toHaveBeenCalled()
		const result = read(chunk('\n'))
		if (typeof result === 'string') throw new Error('expected a resolved drag')
		expect(resolve.mock.calls).toEqual([
			['s3', undefined, '10', '+5'],
			['s3', { x: 10, y: 8 }, '-3', '20'],
		])
		expect(JSON.parse(result.chunk.delta.toolCalls?.[0]?.function?.arguments ?? '{}')).toEqual({
			type: 'mouse_drag',
			screenshot_id: 's3',
			from: { x: 10, y: 8 },
			to: { x: 7, y: 20 },
			button: 'left',
		})
		expect(computerLineReader(params, prefix)!(chunk(content))).toBe('invalid')
	})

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
				{
					...params,
					toolChoice: { type: 'function', function: { name: 'other' } },
				},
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
			{
				delta: {
					content: ' windows\n',
					textPart: { id: 'p1', phase: 'commentary' as const },
				},
			},
		],
		[
			'mixed tool text',
			{
				delta: {
					content: ' windows\n',
					reasoning: { index: 0, text: 'thinking' },
				},
			},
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
			changed(
				chunk('@cu-abc', {
					delta: { content: '@cu-abc', textPart: { id: 'part-1' } },
				}),
			),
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

	it.each([
		[
			['move s1 15,0', 'click'],
			{
				type: 'mouse_click',
				screenshot_id: 's1',
				at: { x: 15, y: 0 },
				button: 'left',
			},
		],
		[
			['move15,0 s1', 'drag', 'move s1 123,456', 'release'],
			{
				type: 'mouse_drag',
				screenshot_id: 's1',
				from: { x: 15, y: 0 },
				to: { x: 123, y: 456 },
				button: 'left',
			},
		],
	])('emits a single reviewed gesture only after the last newline %#', (lines, expected) => {
		const content = [...lines.map(marked), ''].join('\r\n')
		for (const parts of [[content], [...content], content.split(/(?<=\n)/u)]) {
			const read = computerLineReader(params, prefix)!
			const last = parts.pop()!
			for (const part of parts) expect(read(chunk(part))).toBe('wait')
			const result = read(chunk(last, { finishReason: 'stop' }))
			if (typeof result === 'string') throw new Error('expected a committed gesture')
			expect(result.committedChars).toBe(content.length)
			expect(result.more).toBeUndefined()
			expect(result.chunk.finishReason).toBe('tool_calls')
			const calls = result.chunk.delta.toolCalls
			expect(calls).toHaveLength(1)
			expect(calls?.[0]?.function?.name).toBe('computer_use')
			expect(result.chunk.delta.toolCallEnd).toEqual({
				index: 0,
				id: calls?.[0]?.id,
			})
			expect(JSON.parse(calls?.[0]?.function?.arguments ?? '{}')).toEqual(expected)
			expect(read(chunk(content))).toBe('invalid')
		}
	})

	it.each(['.', '.\n', '.\r\n'])('accepts a final period after a complete gesture %#', (end) => {
		for (const lines of [
			['move1,2 s1', 'click'],
			['move s1 1,2', 'drag', 'move3,4 s1', 'release'],
		]) {
			const content = [...lines.map(marked), end].join('\n')
			const result = computerLineReader(params, prefix)!(chunk(content, { finishReason: 'stop' }))
			if (typeof result === 'string') throw new Error('expected a committed gesture')
			expect(result.committedChars).toBe(content.length)
			expect(result.chunk.delta.toolCalls).toHaveLength(1)
		}
	})

	it('rejects incomplete gestures, including a terminal chunk without content', () => {
		const lines = ['move s7 3,4', 'drag', 'move5,6 s7', 'release'].map(marked)
		for (const text of [
			[lines[0], ''].join('\n'),
			[lines[0], lines[1], ''].join('\n'),
			[lines[0], lines[1], lines[2], ''].join('\n'),
			lines.join('\n'),
		]) {
			const read = computerLineReader(params, prefix)!
			expect(read(chunk(text))).toBe('wait')
			expect(read(chunk('', { finishReason: 'stop' }))).toBe('invalid')
			expect(read(chunk([marked('release'), ''].join('\n')))).toBe('invalid')
			expect(computerLineReader(params, prefix)!(chunk(text, { finishReason: 'stop' }))).toBe(
				'invalid',
			)
		}
	})

	it('requires the turn marker on each line and rejects stray commands', () => {
		const start = marked('move s1 1,2')
		const click = marked('click')
		for (const lines of [
			[start, 'click'],
			[start, '.'],
			[start, click, '.', marked('click')],
			[start, click, '. more'],
			[start, '@cu-12345678 click'],
			[start, '', click],
			[start, marked('drag'), 'move3,4 s1', marked('release')],
			[start, marked('drag'), marked('move3,4 s1'), 'release'],
			[start, marked('drag'), marked('move3,4 s2'), marked('release')],
			[start, click, marked('text s1 surprise')],
			[start, marked('more key s1 left')],
			[marked('more move s1 1,2'), click],
		]) {
			const read = computerLineReader(params, prefix)!
			expect(read(chunk([...lines, ''].join('\n')))).toBe('invalid')
		}
	})

	it('never combines a pending gesture with another response, text part, or tool', () => {
		const start = [marked('move s2 50,60'), ''].join('\n')
		const content = [marked('click'), ''].join('\n')
		for (const next of [
			chunk(content, { id: 'response-2' }),
			chunk(content, { delta: { content, textPart: { id: 'other' } } }),
			chunk(content, { delta: { content, contentOrigin: 'driver' } }),
			chunk('', { delta: { toolCalls: [{ index: 0 }] } }),
			chunk('', { delta: { reasoning: { index: 0, text: 'instead' } } }),
			chunk(content, { finishReason: 'length' }),
		]) {
			const read = computerLineReader(params, prefix)!
			expect(read(chunk(start))).toBe('wait')
			expect(read(next)).toBe('invalid')
			expect(read(chunk(content))).toBe('invalid')
		}
	})

	it('rejects advertised standalone keys at every position in an editor chain', () => {
		const options = {
			namedKeys: [
				'pageup',
				'pagedown',
				'tab',
				'escape',
				'backspace',
				'space',
				'enter',
				...Array.from({ length: 12 }, (_, i) => `f${i + 1}`),
			],
		}
		const read = () => computerLineReader(params, prefix, undefined, undefined, options)!
		const command = (line: string) => chunk(`${marked(line)}\n`)
		const first = read()(command('more key s1 left'))
		if (typeof first === 'string' || !first.more) throw new Error('expected an editor continuation')
		for (const key of options.namedKeys) {
			const line = `key s1 ${key}`
			const single = command(line)
			const continued = command(`more ${line}`)
			expect(read()(single)).toMatchObject({
				chunk: { delta: { toolCalls: [{ type: 'function' }] } },
			})
			expect(read()(continued)).toBe('invalid')
			for (const next of [continued, single]) {
				const resume = computerLineReader(params, prefix, first.more, undefined, options)!
				expect(resume(next)).toBe('invalid')
			}
		}
	})

	it('keeps counted deletion but rejects even a buffered final Enter', () => {
		const options = { namedKeys: ['backspace', 'enter'] }
		const read = computerLineReader(params, prefix, undefined, undefined, options)!
		const first = read(
			chunk([marked('more backspace s1 1'), marked('key s1 enter'), ''].join('\n')),
		)
		if (typeof first === 'string' || !first.more?.buffered)
			throw new Error('expected a buffered continuation')
		const resume = computerLineReader(params, prefix, first.more, undefined, options)!
		expect(resume(first.more.buffered)).toBe('invalid')
	})

	it('keeps gesture and scroll input out of editor continuations', () => {
		const first = computerLineReader(params, prefix)!(
			chunk([marked('more key s1 left'), ''].join('\n')),
		)
		if (typeof first === 'string' || !first.more) throw new Error('expected an editor continuation')
		for (const lines of [['move1,2 s1', 'click'], ['scroll s1 1,2 down 2']]) {
			const read = computerLineReader(params, prefix, first.more)!
			expect(read(chunk([...lines.map(marked), ''].join('\n')))).toBe('invalid')
		}
	})
})
