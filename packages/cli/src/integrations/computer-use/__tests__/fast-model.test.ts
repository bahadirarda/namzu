import { DeepSeekProvider } from '@namzu/deepseek'
import { type ModelInfo, resolveModelPricing } from '@namzu/sdk'
import { getZenModels } from '@namzu/zen'
import { describe, expect, it } from 'vitest'
import {
	FAST_MODELS,
	fastModelFor,
	fastModelIds,
	resolveComputerModel,
	sameModelId,
	suggestedFastModel,
} from '../fast-model.js'

const known = (id: string): boolean => id !== 'nowhere'

/**
 * The same model as another catalogue spells it: no vendor prefix (`anthropic/`, `anthropic.`),
 * no Bedrock version tail, no snapshot date, no `-preview`.
 */
function catalogueSpelling(id: string): string {
	return id
		.replace(/^[a-z-]+[/.](?=claude)/u, '')
		.replace(/-v\d+:\d+$/u, '')
		.replace(/-\d{8}$/u, '')
}

/**
 * What the catalogue that lists a model states about it. DeepSeek's own driver lists its models
 * (with the inputs of each); every other provider's models are in Zen's bundled catalogue under
 * the same names, which states the inputs.
 */
async function stated(
	provider: string,
	id: string,
): Promise<{ inputModalities?: readonly string[]; supportsToolUse?: boolean } | undefined> {
	if (provider === 'deepseek') {
		const driver = new DeepSeekProvider({ apiKey: 'sk-test', model: id })
		;(driver as unknown as { client: unknown }).client = {
			models: { list: async () => ({ data: [] }) },
		}
		return (await driver.listModels()).find((model) => model.id === id)
	}
	const key = catalogueSpelling(id).replace(/-preview$/u, '')
	return getZenModels('zen').find((model) => sameModelId(model.id, key))
}

/** The provider whose price list names the model: Bedrock and OpenRouter serve Anthropic's. */
function pricedUnder(provider: string): string {
	return provider === 'bedrock' || provider === 'openrouter' ? 'anthropic' : provider
}

describe('the fast model table', () => {
	it('names a provider once, with at least one model each', () => {
		const providers = FAST_MODELS.map((row) => row.provider)
		expect(new Set(providers).size).toBe(providers.length)
		for (const row of FAST_MODELS) expect(row.models.length).toBeGreaterThan(0)
	})

	// The drift test: a listed id must still be in the catalogue that prices it, and must still
	// take pictures. A provider that retires a model or a catalogue that drops its image input
	// fails here instead of sending screenshots to a model that cannot read them.
	describe.each(FAST_MODELS.map((row) => [row.provider, row.models] as const))(
		'%s',
		(provider, models) => {
			it.each(models.filter((_, index) => provider !== 'openrouter' || index === 0))(
				'%s is in the provider catalogue and takes images',
				async (id) => {
					expect(
						resolveModelPricing(
							pricedUnder(provider),
							// OpenRouter writes Anthropic's versions with a dot, the price list with a dash.
							provider === 'openrouter'
								? catalogueSpelling(id).replace(/\./gu, '-')
								: catalogueSpelling(id),
						),
						`${provider}/${id} is not priced in the catalogue any more`,
					).toBeDefined()
					const entry = await stated(provider, id)
					expect(entry, `no catalogue states the inputs of ${provider}/${id}`).toBeDefined()
					expect(entry?.inputModalities).toContain('image')
					expect(entry?.supportsToolUse).toBe(true)
				},
			)
		},
	)

	it('keeps DeepSeek on the Flash model that takes pictures, not the text-only one', () => {
		expect(fastModelIds('deepseek')).toEqual(['deepseek-flash'])
	})
})

describe('fastModelFor', () => {
	it('is the first table id when no listing is known', () => {
		expect(fastModelFor('anthropic')).toBe('claude-haiku-5-5')
		expect(fastModelFor('openai')).toBe('gpt-5.4-mini')
		expect(fastModelFor('google')).toBe('gemini-3-flash-preview')
		expect(fastModelFor('deepseek')).toBe('deepseek-flash')
		expect(fastModelFor('bedrock')).toBe('anthropic.claude-haiku-4-5-20251001-v1:0')
	})

	it('skips an id the provider no longer lists and takes the next one', () => {
		const listing: ModelInfo[] = [
			{ id: 'claude-haiku-4-5-20251001', name: 'Haiku 4.5' } as ModelInfo,
			{ id: 'claude-opus-4-8', name: 'Opus' } as ModelInfo,
		]
		expect(fastModelFor('anthropic', listing)).toBe('claude-haiku-4-5-20251001')
	})

	it('reads a spelling the listing writes with dots', () => {
		const listing = [{ id: 'anthropic/claude-haiku-5.5', name: 'Haiku' }] as ModelInfo[]
		expect(fastModelFor('openrouter', listing)).toBe('anthropic/claude-haiku-5.5')
	})

	it('has no answer for a provider it does not name and that lists nothing', () => {
		expect(fastModelFor('somewhere')).toBeUndefined()
		expect(fastModelFor('zen', [])).toBeUndefined()
	})

	it('takes the cheapest priced model that sees pictures and calls tools from a provider it does not name', () => {
		const listing = [
			{
				id: 'text-only',
				name: 'T',
				inputModalities: ['text'],
				inputPrice: 0.01,
				outputPrice: 0.01,
				supportsToolUse: true,
				supportsStreaming: true,
			},
			{
				id: 'sees-dear',
				name: 'D',
				inputModalities: ['text', 'image'],
				inputPrice: 3,
				outputPrice: 9,
				supportsToolUse: true,
				supportsStreaming: true,
			},
			{
				id: 'sees-cheap',
				name: 'C',
				inputModalities: ['text', 'image'],
				inputPrice: 0.2,
				outputPrice: 0.4,
				supportsToolUse: true,
				supportsStreaming: true,
			},
			{
				id: 'sees-no-tools',
				name: 'N',
				inputModalities: ['text', 'image'],
				inputPrice: 0.01,
				outputPrice: 0.01,
				supportsToolUse: false,
				supportsStreaming: true,
			},
			{
				id: 'unpriced',
				name: 'U',
				inputModalities: ['text', 'image'],
				supportsToolUse: true,
				supportsStreaming: true,
			},
		] as ModelInfo[]
		expect(fastModelFor('somewhere', listing)).toBe('sees-cheap')
	})

	it('picks from the bundled Zen catalogue a model that takes images', () => {
		const zen = getZenModels('zen') as unknown as ModelInfo[]
		const id = fastModelFor('zen', zen)
		expect(id).toBeDefined()
		const entry = getZenModels('zen').find((model) => model.id === id)
		expect(entry?.inputModalities).toContain('image')
	})
})

describe('computerUse.model', () => {
	const on = (providerId: string, model: string) => ({
		active: { providerId, model },
		isKnownProvider: known,
	})

	it('defaults to the provider fast model while the conversation runs on a large one', () => {
		for (const [providerId, large, fast] of [
			['anthropic', 'claude-opus-4-8', 'claude-haiku-5-5'],
			['openai', 'gpt-5.6-sol', 'gpt-5.4-mini'],
			['google', 'gemini-3.1-pro-preview', 'gemini-3-flash-preview'],
			['deepseek', 'deepseek-v4-pro', 'deepseek-flash'],
			[
				'bedrock',
				'anthropic.claude-sonnet-4-20250514-v1:0',
				'anthropic.claude-haiku-4-5-20251001-v1:0',
			],
		] as const) {
			expect(resolveComputerModel({ ...on(providerId, large) })).toEqual({
				kind: 'other',
				target: { providerId, model: fast },
				source: 'auto',
			})
			expect(resolveComputerModel({ ...on(providerId, large), setting: 'auto' })).toMatchObject({
				kind: 'other',
				source: 'auto',
			})
		}
	})

	it('leaves everything as it is when the conversation already runs on the fast model', () => {
		expect(resolveComputerModel(on('anthropic', 'claude-haiku-5-5'))).toEqual({ kind: 'same' })
	})

	it('leaves everything as it is for a provider with no fast model known', () => {
		expect(resolveComputerModel(on('ollama', 'llama'))).toEqual({ kind: 'same' })
	})

	it('same keeps the conversation model whatever the provider offers', () => {
		expect(
			resolveComputerModel({ ...on('anthropic', 'claude-opus-4-8'), setting: 'same' }),
		).toEqual({
			kind: 'same',
		})
	})

	it('reads a named model as a model of the provider, or as provider/model', () => {
		expect(
			resolveComputerModel({ ...on('anthropic', 'claude-opus-4-8'), setting: 'claude-sonnet-5-5' }),
		).toEqual({
			kind: 'other',
			target: { providerId: 'anthropic', model: 'claude-sonnet-5-5' },
			source: 'named',
		})
		expect(
			resolveComputerModel({
				...on('anthropic', 'claude-opus-4-8'),
				setting: 'openai/gpt-5.4-mini',
			}),
		).toEqual({
			kind: 'other',
			target: { providerId: 'openai', model: 'gpt-5.4-mini' },
			source: 'named',
		})
	})

	it('a named model that is the conversation model is the same model', () => {
		expect(
			resolveComputerModel({ ...on('anthropic', 'claude-opus-4-8'), setting: 'claude-opus-4-8' }),
		).toEqual({ kind: 'same' })
	})
})

describe('the suggestion', () => {
	const on = (setting: string | undefined, providerId: string, model: string) => ({
		setting,
		active: { providerId, model },
		isKnownProvider: known,
	})

	it('offers the fast model to a person who set same on a large model', () => {
		expect(suggestedFastModel(on('same', 'anthropic', 'claude-opus-4-8'))).toEqual({
			providerId: 'anthropic',
			model: 'claude-haiku-5-5',
		})
	})

	it('offers it for a large model named for the screen steps', () => {
		expect(suggestedFastModel(on('claude-sonnet-5-5', 'anthropic', 'claude-opus-4-8'))).toEqual({
			providerId: 'anthropic',
			model: 'claude-haiku-5-5',
		})
	})

	it('has nothing to say on automatic, and nothing when the fast model already runs the steps', () => {
		expect(suggestedFastModel(on(undefined, 'anthropic', 'claude-opus-4-8'))).toBeUndefined()
		expect(suggestedFastModel(on('auto', 'anthropic', 'claude-opus-4-8'))).toBeUndefined()
		expect(suggestedFastModel(on('same', 'anthropic', 'claude-haiku-5-5'))).toBeUndefined()
		expect(
			suggestedFastModel(on('claude-haiku-5-5', 'anthropic', 'claude-opus-4-8')),
		).toBeUndefined()
	})

	it('has nothing to say where no fast model is known', () => {
		expect(suggestedFastModel(on('same', 'ollama', 'llama'))).toBeUndefined()
	})
})
