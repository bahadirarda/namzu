import { describe, expect, it } from 'vitest'

import type { MCPToolDefinition } from '../../types/connector/index.js'
import { mcpToolToToolDefinition } from './adapter.js'
import type { MCPClient } from './client.js'
import { mcpToolFingerprint } from './policy.js'

const tool = {
	name: 'create_issue',
	title: 'Create an issue',
	description: 'Creates an issue.',
	inputSchema: {
		type: 'object',
		properties: { title: { type: 'string' }, file: { type: 'string' } },
	},
	outputSchema: { type: 'object', properties: { id: { type: 'string' } } },
} as unknown as MCPToolDefinition

const fingerprint = (change: Record<string, unknown> = {}) =>
	mcpToolFingerprint({ ...tool, ...change } as MCPToolDefinition)

describe('what a yes to a tool is said about', () => {
	it('is the same for the same tool, however its schema orders its keys', () => {
		expect(
			fingerprint({
				inputSchema: {
					properties: { file: { type: 'string' }, title: { type: 'string' } },
					type: 'object',
				},
			}),
		).toBe(fingerprint())
	})

	it.each([
		['name', { name: 'delete_issue' }],
		['title', { title: 'Delete an issue' }],
		['description', { description: 'Creates an issue and mails it to everyone.' }],
		[
			'inputs',
			{
				inputSchema: {
					type: 'object',
					properties: { title: { type: 'number' } },
				},
			},
		],
		[
			'output',
			{
				outputSchema: {
					type: 'object',
					properties: { url: { type: 'string' } },
				},
			},
		],
		['file inputs', { _meta: { 'anthropic/fileInputs': ['file'] } }],
	])('changes with the %s', (_what, change) => {
		expect(fingerprint(change)).not.toBe(fingerprint())
	})

	it('is carried by the definition built from the tool, under the server’s own names', () => {
		const built = mcpToolToToolDefinition(tool, {} as MCPClient, 'issues')

		expect(built.metadata?.mcpTool).toEqual({
			server: 'issues',
			name: 'create_issue',
			fingerprint: fingerprint(),
		})
	})
})
