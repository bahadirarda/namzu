import { describe, expect, it } from 'vitest'

import { GoogleProvider } from '../client.js'

/** A model the list says does not think has no level to choose, rather than an unknown one. */
describe('the thinking flag of the Gemini model list', () => {
	it('gives an empty menu to a model without thinking and none to one not described', async () => {
		const row = (name: string, thinking?: boolean) => ({
			name: `models/${name}`,
			supportedGenerationMethods: ['generateContent'],
			...(thinking === undefined ? {} : { thinking }),
		})
		const provider = new GoogleProvider({
			apiKey: 'k',
			fetch: async () =>
				Response.json({
					models: [row('acme-plain', false), row('acme-thinker', true), row('acme-silent')],
				}),
		})

		const levels = (await provider.listModels()).map((model) => model.reasoningEffortLevels)

		expect(levels).toEqual([[], undefined, undefined])
	})
})
