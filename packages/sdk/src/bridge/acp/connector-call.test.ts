import { describe, expect, it } from 'vitest'

import type { ToolPresenter } from '../../registry/tool/presentation.js'
import { wrapUntrusted } from '../../tools/untrusted-envelope.js'
import type { SessionEvent } from '../../types/session/events.js'
import { isConnectorToolName, toolInputForDisplay, unframedResult } from './connector-call.js'
import { toAcpSessionUpdate } from './update.js'

const presenter: ToolPresenter = {
	presentCall: () => ({ kind: 'generic', label: 'call' }),
	presentResult: (_name, _input, result) => ({ kind: 'terminal', output: result.output }),
}
const frame = (text: string) =>
	wrapUntrusted({ kind: 'connector-tool-result', provenance: 'From the server.' }, text)

describe('the arguments of a connected server’s tool', () => {
	it('are carried only for such a tool', () => {
		expect(isConnectorToolName('mcp__docs__read')).toBe(true)
		expect(isConnectorToolName('tools__mcp__docs__read')).toBe(true)
		expect(isConnectorToolName('read')).toBe(false)
		expect(isConnectorToolName('mcp_docs_read')).toBe(false)
		expect(toolInputForDisplay('bash', { command: 'ls' })).toBeUndefined()
		expect(toolInputForDisplay('mcp__docs__read', {})).toBeUndefined()
		expect(toolInputForDisplay('mcp__docs__read', 'text')).toBeUndefined()
		expect(toolInputForDisplay('mcp__docs__read', { page: 2, all: true })).toEqual({
			page: 2,
			all: true,
		})
	})

	it('go out on the first update and on no other', () => {
		const event = {
			type: 'tool_executing',
			toolUseId: 'c1',
			toolName: 'mcp__docs__read',
			input: { page: 'intro' },
		} as unknown as SessionEvent
		expect(toAcpSessionUpdate(event, presenter)).toMatchObject({ input: { page: 'intro' } })
		const builtIn = { ...event, toolName: 'read' } as SessionEvent
		expect(toAcpSessionUpdate(builtIn, presenter)).not.toHaveProperty('input')
	})

	it('hide what the logs hide', () => {
		const key = `sk-ant-${'a'.repeat(30)}`
		const copy = toolInputForDisplay('mcp__a__b', {
			note: `use ${key}`,
			password: 'hunter2',
			nested: { apiKey: 'plain', header: `Bearer ${'t'.repeat(20)}` },
			pem: '-----BEGIN PRIVATE KEY-----\nabc\n',
		})
		const text = JSON.stringify(copy)
		expect(text).not.toContain(key)
		expect(text).not.toContain('hunter2')
		expect(text).not.toContain('plain')
		expect(text).not.toContain('abc')
		expect(text).toContain('[REDACTED:anthropic-key]')
	})

	it('are bounded in size, depth and number', () => {
		const long = toolInputForDisplay('mcp__a__b', { text: 'x'.repeat(100_000), after: 'y' })
		expect(JSON.stringify(long).length).toBeLessThan(17_000)
		const many = toolInputForDisplay('mcp__a__b', {
			list: Array.from({ length: 1000 }, (_, index) => index),
		})
		expect((many?.list as unknown[]).length).toBeLessThanOrEqual(201)
		expect(
			JSON.stringify(toolInputForDisplay('mcp__a__b', { a: { b: { c: { d: { e: 1 } } } } })),
		).toBe('{"a":{"b":{"c":{"d":"…"}}}}')
	})
})

describe('the answer of a connected server’s tool', () => {
	it('is read without the frame written for the model', () => {
		expect(unframedResult(frame('# Guide\n\nText.'), false)).toBe('# Guide\n\nText.')
		expect(unframedResult(`${frame('gone')}\n\nError: ${frame('gone')}`, true)).toBe('Error: gone')
		const cut = frame('a long answer')
		expect(unframedResult(cut.slice(0, cut.indexOf('answer')), false)).toBe('a long')
		expect(unframedResult('plain', false)).toBe('plain')
		const done = {
			type: 'tool_completed',
			toolUseId: 'c1',
			toolName: 'mcp__docs__read',
			isError: false,
			result: frame('hello'),
		} as unknown as SessionEvent
		expect(toAcpSessionUpdate(done, presenter)).toMatchObject({
			view: { kind: 'terminal', output: 'hello' },
		})
	})
})
