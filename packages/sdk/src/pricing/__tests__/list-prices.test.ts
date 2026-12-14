import { describe, expect, it } from 'vitest'

import { VENDOR_RATES, resolveModelPricing } from '../index.js'

// Pinned as literals, read from each vendor's own price page on the vendor's `verified` date in
// rates.source.json. A failure means a rate moved: change this file in the same commit as the source.
describe('google, deepseek and zen list prices', () => {
	it.each([
		['google', 'gemini-4-neon', 3, 15, 0.15],
		['google', 'gemini-3.5-flash-lite', 0.3, 2.5, 0.03],
		['google', 'gemini-2.5-flash-lite', 0.1, 0.4, 0.01],
		// Peak price; off-peak is half, so an off-peak turn is over-reported, never under-reported.
		['deepseek', 'deepseek-flash', 0.3, 1.2, 0.006],
		['deepseek', 'deepseek-v4-pro', 1.32, 3.96, 0.044],
		['zen', 'kimi-k2.5', 0.6, 3, 0.1],
		['zen', 'minimax-m3', 0.3, 1.2, 0.06],
	])('%s/%s is priced at %d in, %d out, %d cached', (provider, model, input, output, read) => {
		const pricing = resolveModelPricing(provider, model)
		expect(pricing?.inputCostPer1M).toBe(input)
		expect(pricing?.outputCostPer1M).toBe(output)
		expect(pricing?.cache?.readCostPer1M).toBe(read)
	})

	it('prices a long prompt on gemini-3.1-pro-preview at the higher tier', () => {
		const pricing = resolveModelPricing('google', 'gemini-3.1-pro-preview')
		expect(pricing?.inputCostPer1M).toBe(2)
		expect(pricing?.longContext?.aboveInputTokens).toBe(200000)
		expect(pricing?.longContext?.inputCostPer1M).toBe(4)
		expect(pricing?.longContext?.outputCostPer1M).toBe(18)
	})

	it('prices a model Zen lists as free at zero, which is known, not unknown', () => {
		const pricing = resolveModelPricing('zen', 'big-pickle')
		expect(pricing).toBeDefined()
		expect(pricing?.inputCostPer1M).toBe(0)
		expect(pricing?.outputCostPer1M).toBe(0)
	})

	it('leaves a model with no row unknown, never zero', () => {
		expect(resolveModelPricing('zen', 'gpt-6-sol')).toBeUndefined()
		expect(resolveModelPricing('google', 'gemini-3.6-flash')).toBeUndefined()
		expect(resolveModelPricing('openrouter', 'anything/at-all')).toBeUndefined()
	})

	it('carries the day each vendor page was read, so a report can say "as of"', () => {
		for (const vendor of VENDOR_RATES) expect(vendor.verified).toMatch(/^\d{4}-\d{2}-\d{2}$/)
		const read = (id: string) => VENDOR_RATES.find((v) => v.providerId === id)?.verified
		expect(read('google')).toBe('2026-12-14')
		expect(read('deepseek')).toBe('2026-12-14')
		expect(read('zen')).toBe('2026-12-14')
	})
})
