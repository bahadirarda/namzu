import { DeepSeekProvider } from '@namzu/deepseek'
import { type ModelInfo, resolveModelPricing } from '@namzu/sdk'
import { getZenModels } from '@namzu/zen'
import { describe, expect, it, vi } from 'vitest'
import {
	FAST_MODELS,
	createModelListings,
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

	it('keeps the conversation model when nothing is set', () => {
		expect(resolveComputerModel(on('anthropic', 'claude-opus-4-8'))).toEqual({ kind: 'same' })
		expect(resolveComputerModel({ ...on('anthropic', 'claude-opus-4-8'), setting: '' })).toEqual({
			kind: 'same',
		})
	})

	it('auto is the provider fast model while the conversation runs on a large one', () => {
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
			expect(resolveComputerModel({ ...on(providerId, large), setting: 'auto' })).toEqual({
				kind: 'other',
				target: { providerId, model: fast },
				source: 'auto',
			})
		}
	})

	it('leaves everything as it is when the conversation already runs on the fast model', () => {
		expect(
			resolveComputerModel({ ...on('anthropic', 'claude-haiku-5-5'), setting: 'auto' }),
		).toEqual({ kind: 'same' })
	})

	it('leaves everything as it is for a provider with no fast model known', () => {
		expect(resolveComputerModel({ ...on('ollama', 'llama'), setting: 'auto' })).toEqual({
			kind: 'same',
		})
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

describe('a model this account could not use', () => {
	const refused = (providerId: string, model: string) => [{ providerId, model }]

	it('is skipped, so the next table id is the fast model', () => {
		expect(
			fastModelFor('anthropic', undefined, undefined, refused('anthropic', 'claude-haiku-5-5')),
		).toBe('claude-haiku-4-5-20251001')
	})

	it('leaves the conversation model when every id of the table was refused', () => {
		const all = [
			{ providerId: 'anthropic', model: 'claude-haiku-5-5' },
			{ providerId: 'anthropic', model: 'claude-haiku-4-5-20251001' },
		]
		expect(
			resolveComputerModel({
				setting: 'auto',
				active: { providerId: 'anthropic', model: 'claude-opus-4-8' },
				isKnownProvider: known,
				refused: all,
			}),
		).toEqual({ kind: 'same' })
	})

	it('is also given up when the person named it', () => {
		expect(
			resolveComputerModel({
				setting: 'openai/gpt-5.4-mini',
				active: { providerId: 'anthropic', model: 'claude-opus-4-8' },
				isKnownProvider: known,
				refused: refused('openai', 'gpt-5.4-mini'),
			}),
		).toEqual({ kind: 'same' })
	})

	it('is skipped in a listing too, and the next listed table id is taken', () => {
		const listing = [
			{ id: 'claude-haiku-5-5', inputModalities: ['text', 'image'], supportsToolUse: true },
			{
				id: 'claude-haiku-4-5-20251001',
				inputModalities: ['text', 'image'],
				supportsToolUse: true,
			},
		] as never
		expect(
			fastModelFor('anthropic', listing, undefined, refused('anthropic', 'claude-haiku-5-5')),
		).toBe('claude-haiku-4-5-20251001')
	})
})

describe('the provider listings', () => {
	const model = (id: string) => ({ id }) as unknown as ModelInfo

	it('keeps one listing per provider and reads each once', async () => {
		const read = vi.fn(async (providerId: string) => [model(`${providerId}-a`)])
		const listings = createModelListings(read)
		await listings.prime('one')
		await listings.prime('one')
		await listings.prime('two')
		expect(read).toHaveBeenCalledTimes(2)
		expect(listings.get('one')?.[0]?.id).toBe('one-a')
		expect(listings.get('two')?.[0]?.id).toBe('two-a')
	})

	it('does not keep a failure as an empty list, and asks again after the retry time', async () => {
		let now = 0
		let up = false
		const read = vi.fn(async () => (up ? [model('x')] : undefined))
		const listings = createModelListings(read, { now: () => now, retryMs: 60_000 })
		await listings.prime('p')
		expect(listings.get('p')).toBeUndefined()
		// Not asked again straight away.
		now = 30_000
		await listings.prime('p')
		expect(read).toHaveBeenCalledTimes(1)
		// Asked again after a minute, and a listing that answers then is kept.
		now = 61_000
		up = true
		await listings.prime('p')
		expect(read).toHaveBeenCalledTimes(2)
		expect(listings.get('p')?.[0]?.id).toBe('x')
		await listings.prime('p')
		expect(read).toHaveBeenCalledTimes(2)
	})

	it('treats a read that throws as a failure', async () => {
		const listings = createModelListings(async () => {
			throw new Error('offline')
		})
		await expect(listings.prime('p')).resolves.toBeUndefined()
		expect(listings.get('p')).toBeUndefined()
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

	it('offers the fast model when nothing is set, which is the default', () => {
		expect(suggestedFastModel(on(undefined, 'anthropic', 'claude-opus-4-8'))).toEqual({
			providerId: 'anthropic',
			model: 'claude-haiku-5-5',
		})
	})

	it('has nothing to say on automatic, and nothing when the fast model already runs the steps', () => {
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
