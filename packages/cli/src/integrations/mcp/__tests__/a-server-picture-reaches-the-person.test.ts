import { type ToolResult, toolImageAt } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import { boundedMcpResult } from '../output.js'

/** A picture as a server sends it: far larger, in characters, than the text budget. */
const bytes = 'A'.repeat(200_000)

function shot(data = bytes, extra: Record<string, unknown> = {}): ToolResult {
	return {
		success: true,
		output: 'Took a picture.',
		content: [
			{ type: 'text', text: 'Took a picture.' },
			{ type: 'image', data, mediaType: 'image/png' },
		],
		data: [
			{ type: 'text', text: 'Took a picture.' },
			{ type: 'image', data, mimeType: 'image/png' },
		],
		...extra,
	}
}

/** The pictures the engine could attach from a result, as their positions in it. */
const attachable = (content: ToolResult['content']) =>
	(typeof content === 'string' || !content ? [] : content).flatMap((_block, index) =>
		toolImageAt(content, index) ? [index] : [],
	)

describe('a picture from a connected server', () => {
	it('is kept with the text as it was, and its bytes are not carried a second time', () => {
		const out = boundedMcpResult(shot())
		expect(out.output).toBe('Took a picture.')
		expect(attachable(out.content)).toHaveLength(1)
		expect(JSON.stringify(out.data)).not.toContain(bytes)
	})

	it('stays when the rest of the result is too large to carry', () => {
		const out = boundedMcpResult(
			shot(bytes, { data: { structuredContent: { rows: 'r'.repeat(100_000) } } }),
		)
		expect(out).not.toHaveProperty('data')
		expect(out.output).toContain('omitted')
		expect(attachable(out.content)).toHaveLength(1)
		expect(out.content).toEqual([
			{ type: 'text', text: out.output },
			{ type: 'image', data: bytes, mediaType: 'image/png' },
		])
	})

	it('is left out when the engine could not attach it', () => {
		const out = boundedMcpResult(shot('A'.repeat(4 * 1024 * 1024)))
		expect(out).not.toHaveProperty('content')
		expect(out).not.toHaveProperty('data')
		expect(out.output).toContain('rich content')
	})
})
