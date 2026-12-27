import type { Browser, BrowserContext, Page } from 'playwright-core'
import {
	type BrowserContextProvider,
	type OpenedBrowserContext,
	type PaneAccess,
	type ProviderServices,
	firstLine,
	quoteShort,
} from './context-providers.js'
import { BrowserUnavailableError } from './errors.js'
import type { PaneChannel } from './pane-channel.js'
import {
	type PaneTransport,
	type PaneTransportOptions,
	createPaneTransport,
} from './pane-transport.js'

const panesWithoutTabCreation = new WeakSet<BrowserContext>()

/** Whether opening an address must use one of the pane's existing tabs. */
export function paneReusesTabs(context: BrowserContext): boolean {
	return panesWithoutTabCreation.has(context)
}

export interface PaneProviderOptions extends PaneTransportOptions {
	/** Where Playwright keeps browser artifacts. Default: none are kept. */
	readonly artifactsDir?: string
	/** How long connecting may take. Default 30 000. */
	readonly connectTimeoutMs?: number
}

/**
 * The tabs of an app's browser pane as one browser context. Connects
 * Playwright to a {@link PaneChannel} through {@link createPaneTransport} and
 * returns the default context. The embedder (the app that owns the pane)
 * enforces landing rules as well, so `policy` is `external`.
 */
export class PaneProvider implements BrowserContextProvider {
	readonly id = 'pane'

	constructor(
		private readonly channel: PaneChannel,
		private readonly options: PaneProviderOptions = {},
	) {}

	get personTabs(): boolean {
		return this.channel.personTabs !== undefined && this.channel.useTab !== undefined
	}

	async open(services?: ProviderServices): Promise<OpenedBrowserContext> {
		const { chromium } = await import('playwright-core')
		const transport = createPaneTransport(this.channel, this.options)
		let browser: Browser
		try {
			browser = await chromium.connectOverCDP(transport, {
				noDefaults: true,
				timeout: this.options.connectTimeoutMs ?? 30_000,
				...(this.options.artifactsDir ? { artifactsDir: this.options.artifactsDir } : {}),
			})
		} catch (error) {
			transport.close()
			const cause = transport.openError() ?? error
			throw Object.assign(
				new BrowserUnavailableError(`The browser pane could not be driven: ${firstLine(cause)}`),
				{ cause },
			)
		}
		const context: BrowserContext | undefined = browser.contexts()[0]
		if (!context) {
			await browser.close().catch(() => undefined)
			throw new BrowserUnavailableError('The browser pane offered no tab to drive.')
		}
		const channel = this.channel
		if (!channel.openTab) panesWithoutTabCreation.add(context)
		const stopListening = channel.onDownloadRefused?.((name) => {
			services?.note(
				`A download of ${quoteShort(name)} was cancelled: the browser does not download files.`,
			)
		})
		const pane = paneAccess(channel, transport, context, this.options.connectTimeoutMs ?? 30_000)
		return {
			context,
			policy: 'external',
			...(pane ? { pane } : {}),
			tabError: () => transport.openError(),
			connection: {
				// Leaving the pane means letting go of its tabs; they stay open for the person.
				detach: async () => {
					stopListening?.()
					await browser.close().catch(() => undefined)
				},
				close: async () => {
					stopListening?.()
					await browser.close().catch(() => undefined)
					await channel.close().catch(() => undefined)
				},
			},
		}
	}
}

/** The pane's list and the pages behind it; undefined where the person's tabs are not offered. */
function paneAccess(
	channel: PaneChannel,
	transport: PaneTransport,
	context: BrowserContext,
	timeoutMs: number,
): PaneAccess | undefined {
	const list = channel.personTabs?.bind(channel)
	const use = channel.useTab?.bind(channel)
	const take = transport.take?.bind(transport)
	if (!list || !use || !take) return undefined
	const targetIds = new WeakMap<Page, string>()
	const targetIdOf = async (page: Page): Promise<string | undefined> => {
		const known = targetIds.get(page)
		if (known !== undefined) return known
		try {
			const session = await context.newCDPSession(page)
			try {
				const { targetInfo } = await session.send('Target.getTargetInfo')
				targetIds.set(page, targetInfo.targetId)
				return targetInfo.targetId
			} finally {
				await session.detach().catch(() => undefined)
			}
		} catch {
			return undefined
		}
	}
	return {
		list,
		async open(tabId) {
			const tab = await use(tabId)
			const targetId = await take(tab.tabId)
			const deadline = Date.now() + timeoutMs
			for (;;) {
				// Listening before looking, so a page that arrives in between is not waited for twice.
				const arrived = context
					.waitForEvent('page', { timeout: Math.max(1, deadline - Date.now()) })
					.catch(() => undefined)
				for (const page of context.pages()) {
					if (!page.isClosed() && (await targetIdOf(page)) === targetId) return page
				}
				if (Date.now() >= deadline) throw new Error('The tab did not answer.')
				await arrived
			}
		},
		async tabIdOf(page) {
			const targetId = await targetIdOf(page)
			return transport.targets().find((t) => t.targetId === targetId)?.tabId
		},
	}
}

/** A provider for the host over a pane channel. */
export function createPaneProvider(
	channel: PaneChannel,
	options: PaneProviderOptions = {},
): PaneProvider {
	return new PaneProvider(channel, options)
}
