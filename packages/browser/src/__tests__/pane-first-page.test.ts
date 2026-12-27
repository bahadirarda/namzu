import {
	type Browser,
	type BrowserContext,
	type ConnectOverCDPTransport,
	chromium,
} from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import { LocalProvider } from '../context-providers.js'
import { PlaywrightBrowserHost } from '../host.js'
import type { PaneChannel } from '../pane-channel.js'
import { createPaneProvider } from '../pane-provider.js'

afterEach(() => vi.restoreAllMocks())

function fakeContext(pages: unknown[]) {
	return {
		pages: () => pages,
		newPage: vi.fn(),
		on: vi.fn(),
		browser: () => undefined,
		route: async () => undefined,
		addInitScript: async () => undefined,
		setDefaultTimeout: vi.fn(),
		setDefaultNavigationTimeout: vi.fn(),
	}
}

function blankPage() {
	return {
		url: () => 'about:blank',
		isClosed: () => false,
		title: async () => '',
		on: vi.fn(),
		evaluate: async () => undefined,
	}
}

/** A pane that opens nothing at connecting, and refuses the first tab asked of it with `code`. */
function host(code: string | undefined, open: unknown[] = []) {
	const stop = () => () => undefined
	const openTab = vi.fn(async (): Promise<never> => {
		throw Object.assign(new Error('There is no window.'), code ? { data: { code } } : {})
	})
	const channel: PaneChannel = {
		listTabs: async () => [],
		personTabs: async () => ({ showing: true, tabs: [] }),
		useTab: async (tabId) => ({ tabId }),
		openTab,
		cdp: async () => ({}),
		onClose: stop,
		onEvent: stop,
		onTabAdded: stop,
		onTabClosed: stop,
		close: async () => undefined,
	}
	const pane = fakeContext(open)
	const detach = vi.fn()
	vi.spyOn(chromium, 'connectOverCDP').mockImplementation(async (endpoint) => {
		const transport = endpoint as unknown as ConnectOverCDPTransport
		pane.newPage.mockImplementation(
			() =>
				new Promise((_resolve, reject) => {
					transport.onmessage = (message) => {
						const reply = message as { error?: { message: string } }
						reject(new Error(`Protocol error (Target.createTarget): ${reply.error?.message}`))
					}
					transport.send({ id: 1, method: 'Target.createTarget', params: {} })
				}),
		)
		return {
			contexts: () => [pane],
			close: async () => {
				detach()
				transport.close()
			},
		} as unknown as Browser
	})
	const own = fakeContext([blankPage()])
	own.newPage.mockResolvedValue(blankPage())
	const launched = vi
		.spyOn(LocalProvider.prototype, 'open')
		.mockResolvedValue({ context: own as unknown as BrowserContext, policy: 'route' })
	return {
		host: new PlaywrightBrowserHost({
			platform: 'linux',
			env: {},
			engine: 'local',
			preferredProvider: createPaneProvider(channel),
		}),
		openTab,
		detach,
		launched,
	}
}

it('opens its own browser when the pane cannot open the first tab', async () => {
	const pane = host('no-window')
	const result = await pane.host.observe({ action: 'tabs', op: 'new' })
	expect(result).toMatchObject({
		message:
			'The Browser pane could not be used (There is no window.), so Namzu opened its own browser.',
		paneFallback: { reason: 'no-window' },
	})
	expect(pane.openTab).toHaveBeenCalledOnce()
	expect(pane.detach).toHaveBeenCalledOnce()
	expect(pane.launched).toHaveBeenCalledOnce()
	expect(pane.host.where).toBe('own')
})

it('leaves a refusal that carries no code of the pane with the pane', async () => {
	const pane = host(undefined)
	await expect(pane.host.observe({ action: 'tabs', op: 'new' })).rejects.toThrow(
		'There is no window.',
	)
	expect(pane.launched).not.toHaveBeenCalled()
	expect(pane.host.where).toBe('pane')
})

it('stays with the pane once a page of it was used', async () => {
	const pane = host('no-window', [blankPage()])
	await expect(pane.host.observe({ action: 'tabs', op: 'new' })).rejects.toThrow(
		'There is no window.',
	)
	expect(pane.openTab).toHaveBeenCalledOnce()
	expect(pane.launched).not.toHaveBeenCalled()
})
