import type { BrowserCallOptions, BrowserObserveAction, BrowserResult } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { createPageOpener } from './open-page.js'

/** A browser that shows `origin`, or a blank tab, and keeps what it is asked. */
function opener(origin?: string, refused?: string) {
	const asked: BrowserObserveAction[] = []
	const told: (BrowserCallOptions | undefined)[] = []
	const open = createPageOpener({
		host: () => ({
			observe: async (action, options) => {
				asked.push(action)
				told.push(options)
				const listed = action.action === 'tabs' && action.op === 'list'
				const tab = {
					tab: 't2',
					active: true,
					origin: origin ?? '',
					url: '',
					title: '',
				}
				return (listed ? { tabs: [tab] } : {}) as BrowserResult
			},
			session: () => ({ profile: 'work', ...(origin ? { origin } : {}) }),
		}),
		refusal: () => refused,
		describe: String,
	})
	return { open, asked, told }
}

const url = 'http://localhost:3000'

describe('opening a server’s page', () => {
	it('loads it in the tab of a call that waits for it, and in a blank tab', async () => {
		for (const [origin, late] of [
			['https://example.test', false],
			[undefined, false],
			[undefined, true],
		] as const) {
			const { open, asked } = opener(origin)
			expect(await open(url, late)).toBeUndefined()
			expect(asked).toEqual([{ action: 'navigate', url }])
		}
	})

	it('takes a tab of its own when nobody waits and another site is open', async () => {
		const { open, asked } = opener('https://example.test')

		expect(await open(url, true)).toBeUndefined()

		expect(asked).toEqual([{ action: 'tabs', op: 'new', url }])
	})

	it('does not load the site again where it is open already, and selects its tab', async () => {
		for (const late of [false, true]) {
			const { open, asked } = opener(url)
			expect(await open(`${url}/app`, late)).toBeUndefined()
			expect(asked).toEqual([
				{ action: 'tabs', op: 'list' },
				{ action: 'tabs', op: 'select', tab: 't2' },
			])
		}
	})

	it('opens it for the reply that asked, to be kept', async () => {
		for (const [origin, late] of [
			[undefined, false],
			['https://example.test', true],
			[url, false],
		] as const) {
			const { open, told } = opener(origin)
			await open(url, late, 'turn-1')
			expect(told.length).toBeGreaterThan(0)
			for (const options of told) expect(options).toEqual({ turnId: 'turn-1', keep: true })
		}
	})

	it('opens nothing a rule denies, and says why', async () => {
		const { open, asked } = opener(undefined, 'denied by name (browser)')

		expect(await open(url, false)).toBe('denied by name (browser)')

		expect(asked).toEqual([])
	})
})
