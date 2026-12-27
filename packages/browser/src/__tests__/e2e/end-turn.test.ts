import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PlaywrightBrowserHost } from '../../host.js'
import { notePersonInput, personUsedPage } from '../../page-scripts.js'
import { type FixtureServer, startFixtureServer } from './fixture-server.js'

/** Against a real Chromium and a local fixture server; opt in with NAMZU_BROWSER_E2E=1. */
const E2E = process.env.NAMZU_BROWSER_E2E === '1'

describe.skipIf(!E2E)('the end of a turn in a real browser', { timeout: 60_000 }, () => {
	let server: FixtureServer
	let home: string
	let host: PlaywrightBrowserHost

	beforeAll(async () => {
		server = await startFixtureServer()
		home = mkdtempSync(join(tmpdir(), 'namzu-browser-end-turn-'))
		host = new PlaywrightBrowserHost({
			home,
			plan: {
				engine: 'local',
				platform: 'linux',
				browser: 'chromium',
				headless: true,
				display: false,
				warnings: [],
			},
			profile: 'end-turn',
			sessionId: 'end-turn',
			sites: { [server.allowed]: 'act', '*': 'ask' },
		})
	})

	afterAll(async () => {
		await host?.dispose()
		await server?.close()
		rmSync(home, { recursive: true, force: true })
	})

	const at = (path: string) => `${server.allowed}${path}`
	const addresses = async (turnId: string) =>
		(await host.observe({ action: 'tabs', op: 'list' }, { turnId })).tabs?.map((tab) => tab.url)

	it('closes the pages it only read, the last one too, and opens a page for the next call', async () => {
		await host.observe({ action: 'navigate', url: at('/index.html') }, { turnId: 'a' })
		await host.observe({ action: 'tabs', op: 'new', url: at('/form.html') }, { turnId: 'a' })
		await host.observe({ action: 'tabs', op: 'new', url: at('/popup.html') }, { turnId: 'a' })
		expect(await addresses('a')).toHaveLength(3)

		await host.endTurn('a')

		// The browser stays for the next call: nothing is launched again and no page is left over.
		expect(host.running).toBe(true)
		const next = await host.observe({ action: 'navigate', url: at('/index.html') }, { turnId: 'b' })
		expect(next.snapshot?.page.url).toBe(at('/index.html'))
		expect(await addresses('b')).toEqual([at('/index.html')])
		await host.endTurn('b')
	})

	it('leaves a page that waits for the person to sign in', async () => {
		await host.observe({ action: 'tabs', op: 'new', url: at('/index.html') }, { turnId: 'c' })
		await host
			.observe({ action: 'tabs', op: 'new', url: at('/login.html') }, { turnId: 'c' })
			.catch(() => undefined)

		await host.endTurn('c')

		expect(await addresses('d')).toEqual([at('/login.html')])
	})

	it('tells an input of the browser’s own from one a script made', async () => {
		const browser = await chromium.launch({ headless: true })
		try {
			const page = await browser.newPage()
			await page.addInitScript(notePersonInput)
			await page.goto(at('/form.html'))
			await page.evaluate(() => document.body.click())
			await page.evaluate(() => scrollBy(0, 50))
			expect(await page.evaluate(personUsedPage)).toBe(false)
			await page.mouse.click(5, 5)
			expect(await page.evaluate(personUsedPage)).toBe(true)
		} finally {
			await browser.close()
		}
	})
})

/**
 * The host watches the person's hand only in a window someone can reach. A provider of its own
 * gives it that here without putting a window on anyone's screen.
 */
describe.skipIf(!E2E)(
	'the person’s hand across loads in a real browser',
	{ timeout: 60_000 },
	() => {
		let server: FixtureServer
		let browser: Browser
		let context: BrowserContext
		let host: PlaywrightBrowserHost

		beforeAll(async () => {
			server = await startFixtureServer()
			browser = await chromium.launch({ headless: true })
			host = new PlaywrightBrowserHost({
				sites: { '*': 'act' },
				provider: {
					id: 'seen',
					open: async () => {
						context = await browser.newContext()
						return { context, policy: 'route' }
					},
				},
			})
		})

		afterAll(async () => {
			await host?.dispose()
			await browser?.close()
			await server?.close()
		})

		const at = (path: string) => `${server.allowed}${path}`
		const load = (turnId: string, url: string) =>
			host.observe({ action: 'navigate', url }, { turnId })
		const addresses = () => context.pages().map((page) => page.url())

		it('keeps a tab the person pressed, though Namzu loaded it again', async () => {
			await load('a', at('/form.html'))
			await context.pages()[0]?.mouse.click(5, 5)
			await load('a', at('/index.html'))

			await host.endTurn('a')

			expect(addresses()).toEqual([at('/index.html')])
		})

		it('closes a tab where only a load of its own had failed', async () => {
			await host.observe({ action: 'tabs', op: 'new' }, { turnId: 'b' })
			const port = await closedPort()
			await expect(load('b', `http://127.0.0.1:${port}/`)).rejects.toThrow('Could not open')
			await load('b', at('/popup.html'))

			await host.endTurn('b')

			expect(addresses()).toEqual([at('/index.html')])
		})
	},
)

/** A port nothing listens on, so a load of it is refused. */
async function closedPort(): Promise<number> {
	const server = createServer()
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	const { port } = server.address() as AddressInfo
	await new Promise<void>((resolve) => server.close(() => resolve()))
	return port
}
