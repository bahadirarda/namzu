import { describe, expect, it, vi } from 'vitest'
import type { ModelCatalogueView, ProviderView } from '../shared/protocol.js'
import { modelNamed } from './model-name.js'

type Provider = ProviderView['available'][number]
const providers = [
	{ id: 'alpha', label: 'Alpha' },
	{ id: 'beta', label: 'Beta' },
] as Provider[]
const lists: Record<string, ModelCatalogueView> = {
	alpha: { notice: null, models: [{ id: 'shared-1', label: 'Shared One' }] },
	beta: {
		notice: null,
		models: [
			{ id: 'shared-1', label: 'Shared One' },
			{ id: 'maker/big-2', label: 'Big Two' },
		],
	},
}
const read = async (provider: Provider) => lists[provider.id] as ModelCatalogueView

describe('modelNamed', () => {
	it('takes an id or a label in any case, from the service in use first', async () => {
		const shared = (provider: string) => ({
			choice: { provider, model: 'shared-1', label: 'Shared One' },
		})
		expect(await modelNamed('SHARED-1', providers, 'beta', read)).toEqual(shared('beta'))
		expect(await modelNamed('shared one', providers, 'alpha', read)).toEqual(shared('alpha'))
		expect(await modelNamed('beta/shared-1', providers, 'alpha', read)).toEqual(shared('beta'))
	})

	it('finds a model of another service, and reads no list beyond the one that has it', async () => {
		const reads = vi.fn(read)
		expect(await modelNamed('maker/big-2', providers, 'alpha', reads)).toEqual({
			choice: { provider: 'beta', model: 'maker/big-2', label: 'Big Two' },
		})
		reads.mockClear()
		await modelNamed('shared-1', providers, 'beta', reads)
		expect(reads.mock.calls.map(([provider]) => provider.id)).toEqual(['beta'])
	})

	it('says when no model has the name, and when a list could not be read', async () => {
		expect(await modelNamed('shared', providers, 'alpha', read)).toEqual({
			problem: 'No model is named “shared”. Your model is unchanged.',
		})
		expect(
			await modelNamed('nope', providers, 'alpha', async (provider) => {
				if (provider.id === 'beta') throw new Error('offline')
				return read(provider)
			}),
		).toEqual({
			problem: '“nope” was not found, and a model list could not be read. Your model is unchanged.',
		})
	})
})
