/**
 * The effort levels the Models API lists (`capabilities.effort`) reach the host and
 * stand over the built-in table, on the listing rows, in the menu and on the wire.
 * The listing is made up.
 */

import { describe, expect, it } from 'vitest'
import { AnthropicProvider } from '../client.js'

const on = { supported: true }
const off = { supported: false }

const ROWS = [
	{
		id: 'claude-nova-6',
		capabilities: {
			effort: { supported: true, low: on, medium: on, high: on, max: off, xhigh: null },
		},
	},
	{
		id: 'claude-opus-5',
		capabilities: {
			effort: { supported: true, low: on, medium: on, high: on, xhigh: on, max: off },
		},
	},
	{ id: 'claude-quill-1-20261201', capabilities: { effort: { supported: false } } },
	{ id: 'claude-vale-2', capabilities: null },
]

function provider(): AnthropicProvider {
	const built = new AnthropicProvider({ apiKey: 'synthetic-key' })
	;(built as unknown as { client: object }).client = {
		models: { list: async () => ({ data: ROWS }) },
	}
	return built
}

describe('the effort levels the Models API lists', () => {
	it('are on the listing rows', async () => {
		const rows = await provider().listModelsStrict()
		expect(rows.map((row) => row.reasoningEffortLevels)).toEqual([
			['low', 'medium', 'high'],
			['low', 'medium', 'high', 'xhigh'],
			[],
			undefined,
		])
	})

	it('answer for a model this build does not know, once listed', async () => {
		const listed = provider()
		expect(listed.reasoningEffortLevelsFor('claude-nova-6')).toBeUndefined()
		await listed.listModels()
		expect(listed.reasoningEffortLevelsFor('claude-nova-6')).toEqual(['low', 'medium', 'high'])
		expect(listed.reasoningEffortLevelsFor('claude-quill-1')).toEqual([])
		// The listing states nothing for this one, so nothing is answered.
		expect(listed.reasoningEffortLevelsFor('claude-vale-2')).toBeUndefined()
	})

	it('stand over the table, which still limits a request with thinking off', async () => {
		const listed = provider()
		await listed.listModels()
		expect(listed.reasoningEffortLevelsFor('claude-opus-5')).toEqual([
			'low',
			'medium',
			'high',
			'xhigh',
		])
		expect(listed.reasoningEffortLevelsFor('claude-opus-5', { type: 'disabled' })).toEqual([
			'low',
			'medium',
			'high',
		])
	})
})
