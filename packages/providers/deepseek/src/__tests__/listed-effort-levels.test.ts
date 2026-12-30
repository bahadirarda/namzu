import { describe, expect, it } from 'vitest'

import { DeepSeekProvider } from '../client.js'

/** The levels the models endpoint lists for a model reach the listing and the menu. */
function providerListing(data: unknown[]): DeepSeekProvider {
	const provider = new DeepSeekProvider({ apiKey: 'test-key' })
	;(provider as unknown as { client: { models: { list: unknown } } }).client.models.list =
		async () => ({ data })
	return provider
}

describe('the effort levels the DeepSeek models endpoint lists', () => {
	it('are on the list rows and answered by the provider once it was read', async () => {
		const provider = providerListing([
			{ id: 'deepseek-flash', effort: { supported_levels: ['low', 'max'], default_level: 'max' } },
			{ id: 'deepseek-v4-pro' },
		])

		const rows = await provider.listModels()

		const flash = rows.find((row) => row.id === 'deepseek-flash')
		expect(flash?.reasoningEffortLevels).toEqual(['none', 'low', 'max'])
		expect(flash?.reasoningEffortDefault).toBe('max')
		expect(rows.find((row) => row.id === 'deepseek-v4-pro')).not.toHaveProperty(
			'reasoningEffortLevels',
		)
		expect(provider.reasoningEffortLevelsFor('deepseek-flash')).toEqual(['none', 'low', 'max'])
		expect(provider.reasoningEffortDefaultFor('deepseek-flash')).toBe('max')
	})
})
