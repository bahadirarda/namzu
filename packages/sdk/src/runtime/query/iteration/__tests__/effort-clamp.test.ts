import { describe, expect, it } from 'vitest'

import type { LLMProvider, ReasoningEffort } from '../../../../types/provider/index.js'
import { effortForModel } from '../effort-clamp.js'

/** `m` is the model the request moved to; the turn's own model is `own`. */
const provider = (menu: readonly ReasoningEffort[] | undefined) =>
	({ reasoningEffortLevelsFor: () => menu }) as unknown as LLMProvider

describe('effortForModel', () => {
	it('keeps a level the model offers', () => {
		expect(effortForModel(provider(['low', 'high', 'max']), 'm', 'high', 'm')).toBe('high')
	})

	it('goes to the next level down when the model lacks the requested one', () => {
		expect(effortForModel(provider(['low', 'high', 'max']), 'm', 'xhigh', 'm')).toBe('high')
		expect(effortForModel(provider(['low', 'high']), 'm', 'max', 'm')).toBe('high')
	})

	it('goes to the lowest level above when nothing offered is lower', () => {
		expect(effortForModel(provider(['high', 'max']), 'm', 'low', 'm')).toBe('high')
	})

	it('leaves the effort alone when the provider cannot say for either model', () => {
		expect(effortForModel(provider(undefined), 'm', 'xhigh', 'own')).toBe('xhigh')
		expect(effortForModel(provider([]), 'm', 'xhigh', 'own')).toBe('xhigh')
		expect(effortForModel({} as LLMProvider, 'm', 'xhigh', 'own')).toBe('xhigh')
	})

	it('sends no level to a model none is named for, when the turn’s own model names them', () => {
		for (const moved of [undefined, []] as const) {
			const two = {
				reasoningEffortLevelsFor: (model: string) => (model === 'own' ? ['low', 'high'] : moved),
			} as unknown as LLMProvider
			expect(effortForModel(two, 'm', 'high', 'own')).toBeUndefined()
		}
	})

	it('falls back to the legacy menu', () => {
		const legacy = { effortLevelsFor: () => ['low', 'medium'] } as unknown as LLMProvider
		expect(effortForModel(legacy, 'm', 'high', 'm')).toBe('medium')
	})
})
