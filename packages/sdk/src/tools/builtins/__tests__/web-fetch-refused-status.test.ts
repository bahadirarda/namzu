import { describe, expect, it } from 'vitest'

import { WebFetchTool } from '../web.js'

describe('web_fetch when a site answers with a status outside the HTTP range', () => {
	it('tells the model the site refused the request and points at the browser', async () => {
		const result = await WebFetchTool.execute(
			{ url: 'https://www.linkedin.com/company/x', prompt: 'about' } as never,
			{
				web: {
					fetch: {
						fetch: async () => ({
							url: 'https://www.linkedin.com/company/x',
							status: 999,
							body: '',
							truncated: false,
							redirects: ['https://www.linkedin.com/company/x'],
						}),
					},
				},
			} as never,
		)
		expect(result.success).toBe(true)
		expect(result.output).toContain('www.linkedin.com refused the request (status 999)')
		expect(result.output).toContain('signed-in browser')
	})

	it('returns a plain tool error when the fetch itself throws', async () => {
		const result = await WebFetchTool.execute(
			{ url: 'https://example.com/', prompt: 'x' } as never,
			{
				web: {
					fetch: {
						fetch: async () => {
							throw new RangeError('init["status"] must be in the range of 200 to 599')
						},
					},
				},
			} as never,
		)
		expect(result.success).toBe(false)
		expect(result.error).toContain('failed')
	})
})
