import type { BrowserContext } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { PlaywrightBrowserHost } from '../host.js'

const frame = {}

function request(url: string, { document = false, status = 0 } = {}) {
	let failure: string | undefined
	let answered = status
	return {
		method: () => 'GET',
		url: () => url,
		resourceType: () => (document ? 'document' : 'fetch'),
		existingResponse: () => (answered ? { status: () => answered } : null),
		failure: () => (failure ? { errorText: failure } : null),
		isNavigationRequest: () => document,
		redirectedFrom: () => null,
		frame: () => frame,
		answer(code: number) {
			answered = code
			return { request: () => this, status: () => code, frame: () => frame, headers: () => ({}) }
		},
		fail(text: string) {
			failure = text
			return this
		},
	}
}

/** A page a provider hands over, whose events and document the test drives. */
function setup(before: ReturnType<typeof request>[] = []) {
	const listeners = new Map<string, (value: unknown) => void>()
	const shown = { document: 'first' }
	const written: { errors: Error[]; messages: unknown[] } = { errors: [], messages: [] }
	const page = {
		url: () => 'https://allowed.test/',
		isClosed: () => false,
		title: async () => 'Page',
		mainFrame: () => frame,
		on: (event: string, listener: (value: unknown) => void) => {
			listeners.set(event, listener)
		},
		evaluate: async () => undefined,
		requests: async () => before,
		pageErrors: async () => written.errors,
		consoleMessages: async () => written.messages,
		context: () => ({
			newCDPSession: async () => ({
				send: async () => ({ frameTree: { frame: { loaderId: shown.document } } }),
			}),
		}),
	}
	const context = {
		pages: () => [page],
		on: () => undefined,
		browser: () => undefined,
		route: async () => undefined,
		addInitScript: async () => undefined,
		setDefaultTimeout: () => undefined,
		setDefaultNavigationTimeout: () => undefined,
	} as unknown as BrowserContext
	const host = new PlaywrightBrowserHost({
		env: {},
		platform: 'linux',
		sites: { 'https://allowed.test': 'act' },
		provider: { id: 'fake', open: async () => ({ context, policy: 'route' as const }) },
	})
	return {
		shown,
		written,
		emit: (event: string, value: unknown) => listeners.get(event)?.(value),
		async network() {
			return (await host.observe({ action: 'read_network' })).network ?? []
		},
		async console() {
			return (await host.observe({ action: 'read_console' })).console ?? []
		},
	}
}

describe('the page log', () => {
	it('lists each request with its status or failure, and starts over at the next document', async () => {
		const tab = setup()
		await tab.network()
		tab.emit('request', request('https://allowed.test/', { document: true }))
		const missing = request('https://allowed.test/missing')
		tab.emit('request', missing)
		tab.emit('response', missing.answer(404))
		const refused = request('https://allowed.test/refused')
		tab.emit('request', refused)
		tab.emit('requestfailed', refused.fail('net::ERR_CONNECTION_REFUSED'))

		expect(await tab.network()).toMatchObject([
			{ url: 'https://allowed.test/' },
			{ url: 'https://allowed.test/missing', status: 404 },
			{ url: 'https://allowed.test/refused', failure: 'net::ERR_CONNECTION_REFUSED' },
		])

		tab.emit('request', request('https://allowed.test/next', { document: true }))
		expect((await tab.network()).map((entry) => entry.url)).toEqual(['https://allowed.test/next'])
	})

	it('gives up successes first when full, and takes one back that fails after all', async () => {
		const tab = setup()
		await tab.network()
		tab.emit('request', request('https://allowed.test/broken', { status: 500 }))
		const early = request('https://allowed.test/early', { status: 200 })
		tab.emit('request', early)
		for (let i = 0; i < 250; i += 1) {
			tab.emit('request', request(`https://allowed.test/${i}`, { status: 200 }))
		}
		const full = await tab.network()
		expect(full).toHaveLength(200)
		expect(full[0]?.url).toBe('https://allowed.test/broken')
		expect(full.map((entry) => entry.url)).not.toContain('https://allowed.test/early')

		tab.emit('requestfailed', early.fail('net::ERR_CONTENT_LENGTH_MISMATCH'))
		expect((await tab.network()).at(-1)).toMatchObject({
			url: 'https://allowed.test/early',
			failure: 'net::ERR_CONTENT_LENGTH_MISMATCH',
		})
	})

	it('holds what was asked for before the page was announced', async () => {
		const tab = setup([request('https://allowed.test/', { document: true, status: 200 })])
		expect(await tab.network()).toMatchObject([{ url: 'https://allowed.test/', status: 200 }])
	})

	it('drops the earlier requests when another document is shown with no request heard', async () => {
		const tab = setup()
		await tab.network()
		tab.emit('request', request('https://allowed.test/old'))
		expect(await tab.network()).toHaveLength(1)

		tab.shown.document = 'second'
		expect(await tab.network()).toEqual([])
	})

	it('reads uncaught errors before console messages, and cuts long text', async () => {
		const tab = setup()
		tab.written.errors = [Object.assign(new Error('boom'), { stack: 'Error: boom' })]
		tab.written.messages = [
			{
				type: () => 'log',
				text: () => 'x'.repeat(5000),
				location: () => ({ url: 'https://allowed.test/app.js', lineNumber: 7 }),
			},
		]
		const [first, second] = await tab.console()
		expect(first).toEqual({ level: 'error', text: 'Uncaught Error: boom' })
		expect(second).toMatchObject({ level: 'log', source: 'https://allowed.test/app.js', line: 7 })
		expect(second?.text).toHaveLength(2000)
	})
})
