import { describe, expect, it } from 'vitest'

import { WEB_UNANSWERED_MAX_CHARS, WebFetchTool } from '../web.js'

function context(result: Record<string, unknown>, fetches: { n: number }, extract?: unknown) {
	return {
		web: {
			fetch: {
				fetch: async () => {
					fetches.n += 1
					return {
						url: 'https://site.example/p',
						status: 200,
						body: '',
						truncated: false,
						redirects: ['https://site.example/p'],
						...result,
					}
				},
			},
			...(extract ? { extract } : {}),
		},
	} as never
}

const call = (url: string, ctx: never) =>
	WebFetchTool.execute({ url, prompt: 'what is it' } as never, ctx)

describe('what web_fetch hands the model', () => {
	it('does not ask a site again for a few minutes after it refused', async () => {
		const fetches = { n: 0 }
		const ctx = context({ status: 999 }, fetches)
		const first = await call('https://refuses.example/a', ctx)
		const second = await call('https://refuses.example/a', ctx)
		expect(first.output).toContain('refused the request')
		expect(second.output).toContain('refused the request')
		expect(second.output).toContain('not asked again')
		expect(fetches.n).toBe(1)
	})

	it('asks again after a server error, which may pass', async () => {
		const fetches = { n: 0 }
		const ctx = context({ status: 503 }, fetches)
		await call('https://down.example/a', ctx)
		await call('https://down.example/a', ctx)
		expect(fetches.n).toBe(2)
	})

	it('says an image is not text instead of showing its bytes', async () => {
		const fetches = { n: 0 }
		const ctx = context({ contentType: 'image/png', body: '\u0089PNG\r\n\u001a\n' }, fetches)
		const result = await call('https://img.example/a.png', ctx)
		expect(result.output).toContain('not a text page')
		expect(result.output).toContain('image/png')
		expect(result.output).not.toContain('PNG')
	})

	it('cuts the page and says no answer was made when nothing can answer from it', async () => {
		const fetches = { n: 0 }
		const body = 'a'.repeat(WEB_UNANSWERED_MAX_CHARS + 500)
		const ctx = context({ contentType: 'text/plain', body }, fetches)
		const result = await call('https://long.example/a.txt', ctx)
		expect(result.output).toContain('not an answer to your prompt')
		expect(result.output).toContain(`offset ${WEB_UNANSWERED_MAX_CHARS}`)
		expect(result.output.length).toBeLessThan(WEB_UNANSWERED_MAX_CHARS + 1000)
	})
})
