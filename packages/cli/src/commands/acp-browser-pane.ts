/**
 * The agent's browser in the desktop application's Browser pane, from the engine's side.
 *
 * Under `namzu acp --desktop` the application can own the pages the agent works in: a tab of its
 * own Browser pane, which the person watches and can sign in to. The application tells the engine so
 * at `initialize` by naming the capability below; the engine then builds the agent's browser host
 * over a {@link PaneChannel} that speaks to the application on the connection it already has, and
 * the host drives the pane's tab with the same code that drives its own browser. Nothing here opens
 * a port: every protocol command is one request to the application and one answer.
 *
 * Requests the engine sends (the application answers):
 *
 * - `namzu/browser/pane/open` `{ sessionId, rules? }` returns `{ tabId, targetInfo }`: the
 *   conversation's agent tab, opened or found. `rules` is the site rule set (`allow`/`deny` host
 *   patterns) the application enforces under the engine's own.
 * - `namzu/browser/pane/new-tab` `{ sessionId, tabId?, url? }` opens an additional agent tab
 *   when the app advertised `namzu/browser-pane/new-tab`.
 * - `namzu/browser/pane/cdp` `{ sessionId, tabId, method, params?, cdpSessionId? }` returns the
 *   protocol result, or an error whose message is plain words.
 * - `namzu/browser/pane/close` `{ sessionId, tabId? }`: close one tab a page opened. With
 *   `release: true` and no tab it only lets go: the debuggers detach and the tabs stay open.
 * - `namzu/browser/pane/tabs` `{ sessionId }` returns `{ showing, tabs: [{ tabId, owner, front,
 *   loaded, origin }] }`: every tab of the conversation's pane, attaching and opening nothing.
 * - `namzu/browser/pane/use-tab` `{ sessionId, tabId }` returns `{ tabId, targetInfo }`: a tab the
 *   person opened, taken up for reading. These two are asked only of an app that advertised
 *   `namzu/browser-pane/person-tabs`.
 *
 * Notifications the application sends (the engine serves these as methods):
 *
 * - `namzu/browser/pane/event` `{ sessionId, kind, tabId, ... }`: a page event (`cdp`, with
 *   `method`, `params` and the child `cdpSessionId`), a tab a page opened (`tab-added`), a tab that
 *   is gone (`tab-closed`), a file a tab offered that the application did not save
 *   (`download-refused`, with its `name`) or whose debugger was taken away (`detached`).
 * - `namzu/browser/pane/state` `{ sessionId, tabId, state }`: `agent` or `person` holds the tab.
 *
 * An application that did not name the capability is never asked anything, and the host opens its
 * own browser as it always did.
 */
import type { PaneChannel, PaneEvent, PaneListedTab, PaneListing, PaneTabRef } from '@namzu/browser'
import type { BrowserSitesConfig } from '../permissions/browser-sites.js'

/** What the application names in `initialize` when it can host the agent's browser. */
export const BROWSER_PANE_CAPABILITY = 'namzu/browser-pane'
export const BROWSER_PANE_NEW_TAB_CAPABILITY = 'namzu/browser-pane/new-tab'
/** The app lists the tabs the person opened and lets them be read, nothing more. */
export const BROWSER_PANE_PERSON_TABS_CAPABILITY = 'namzu/browser-pane/person-tabs'

export const BROWSER_PANE_METHODS = {
	open: 'namzu/browser/pane/open',
	newTab: 'namzu/browser/pane/new-tab',
	cdp: 'namzu/browser/pane/cdp',
	close: 'namzu/browser/pane/close',
	tabs: 'namzu/browser/pane/tabs',
	useTab: 'namzu/browser/pane/use-tab',
	event: 'namzu/browser/pane/event',
	state: 'namzu/browser/pane/state',
} as const

/** The methods the engine serves for the application to call, as the application probes for them. */
export const BROWSER_PANE_SERVED_METHODS: readonly string[] = [
	BROWSER_PANE_METHODS.event,
	BROWSER_PANE_METHODS.state,
]

/** The connection to the application, as far as this needs it. */
export interface PaneConnection {
	/** The application named `capability` at `initialize`. */
	offers(capability: string): boolean
	/** One request to the application and its answer; rejects with the application's own words. */
	ask(method: string, params: Record<string, unknown>): Promise<unknown>
}

export interface PaneRules {
	readonly allow?: readonly string[]
	readonly deny?: readonly string[]
}

export type PaneControl = 'agent' | 'person'

/** A channel to the pane for one conversation, with what the application said about who holds the tab. */
export interface AcpPaneChannel extends PaneChannel {
	/** Who holds the agent's tab now, as the application last said. */
	control(): PaneControl
}

export interface AcpPaneLink {
	/** The application can host the agent's browser. */
	available(): boolean
	/** The application lets the tabs the person opened be listed and read. */
	personTabs(): boolean
	/** A channel for one conversation. Its tabs open on the first `listTabs`. */
	channel(sessionId: string, rules?: PaneRules): AcpPaneChannel
	/** Served to the application: its events and state changes. */
	readonly extensions: Readonly<Record<string, (params: Record<string, unknown>) => unknown>>
	/** The connection is gone: every channel reports it and no further request is made. */
	close(reason?: string): void
}

const text = (value: unknown): string | undefined =>
	typeof value === 'string' && value !== '' && value.length <= 400 ? value : undefined

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

export function createAcpPaneLink(connection: PaneConnection): AcpPaneLink {
	const channels = new Set<Channel>()
	let closed: string | undefined

	class Channel implements AcpPaneChannel {
		private readonly events = new Set<(event: PaneEvent) => void>()
		private readonly added = new Set<(tab: PaneTabRef) => void>()
		private readonly gone = new Set<(tabId: string) => void>()
		private readonly closes = new Set<(reason?: string) => void>()
		private readonly refused = new Set<(name: string) => void>()
		private opened: Promise<void> | undefined
		readonly openTab?: NonNullable<PaneChannel['openTab']>
		readonly personTabs?: NonNullable<PaneChannel['personTabs']>
		readonly useTab?: NonNullable<PaneChannel['useTab']>
		/** The person's tabs taken up for reading; they are not the agent's to list or close. */
		private readonly persons = new Set<string>()
		private primary: string | undefined
		private readonly tabs = new Set<string>()
		private holder: PaneControl = 'agent'
		private done = false

		constructor(
			readonly sessionId: string,
			private readonly rules: PaneRules | undefined,
		) {
			if (connection.offers(BROWSER_PANE_PERSON_TABS_CAPABILITY)) {
				this.personTabs = async () => readListing(await this.ask(BROWSER_PANE_METHODS.tabs, {}))
				this.useTab = async (tabId) => {
					const reply = await this.ask(BROWSER_PANE_METHODS.useTab, { tabId })
					const used = text(object(reply)?.tabId)
					if (!used) throw new Error('The Browser pane did not name the tab.')
					this.persons.add(used)
					return { tabId: used }
				}
			}
			if (connection.offers(BROWSER_PANE_NEW_TAB_CAPABILITY)) {
				this.openTab = async (url) => {
					await this.listTabs()
					// Where connecting opens no tab, the first one the agent wants is its opening.
					if (this.tabs.size === 0) return { tabId: await this.open() }
					const reply = await this.ask(BROWSER_PANE_METHODS.newTab, {
						...(this.primary ? { tabId: this.primary } : {}),
						...(url !== undefined ? { url } : {}),
						...this.shared(),
					})
					const tabId = text(object(reply)?.tabId)
					if (!tabId) throw new Error('The Browser pane did not name the new tab.')
					this.tabs.add(tabId)
					return { tabId }
				}
			}
		}

		control(): PaneControl {
			return this.holder
		}

		/**
		 * Over an app whose tabs of the person's are read and used, a tab of the agent's keeps their
		 * sign-ins: it is one browser to them, as the pane shows it.
		 */
		private shared(): { shared?: true } {
			return this.personTabs ? { shared: true } : {}
		}

		private ask(method: string, params: Record<string, unknown>): Promise<unknown> {
			if (this.done || closed !== undefined)
				return Promise.reject(new Error('The Browser pane is not connected.'))
			// Registered on first use: a host built and never started asks nothing, and is never
			// delivered to or kept in the set.
			channels.add(this)
			return connection
				.ask(method, { sessionId: this.sessionId, ...params })
				.catch((error: unknown) => {
					const code = text(object(object(error)?.data)?.code)
					if (!code || !(error instanceof Error)) throw error
					throw Object.assign(new Error(`${error.message} (${code})`, { cause: error }), {
						data: { code },
					})
				})
		}

		async listTabs(): Promise<readonly PaneTabRef[]> {
			if (this.done || closed !== undefined) throw new Error('The Browser pane is not connected.')
			// Over an app that lets the person's tabs be read, connecting opens nothing: reading
			// one of theirs must not put a tab of the agent's beside it. Tabs the agent already has
			// are taken up again, and a pane that cannot be listed is refused here, at connecting.
			if (!this.personTabs) await this.open()
			else if (this.tabs.size === 0) {
				const listed = await this.personTabs()
				if (listed.tabs.some((tab) => tab.owner === 'agent')) await this.open()
			}
			return [...this.tabs].map((tabId) => ({ tabId }))
		}

		/** The conversation's agent tab, opened or found. */
		private async open(): Promise<string> {
			// The tab opens once; a later list is the tabs known now, in the order they were seen.
			// Rules are always said when the channel has a set, an empty one included, so an open
			// replaces the stricter rules an earlier engine left on the app's side.
			this.opened ??= this.ask(BROWSER_PANE_METHODS.open, {
				...(this.rules !== undefined ? { rules: this.rules } : {}),
				...this.shared(),
			})
				.then((reply) => {
					const tabId = text(object(reply)?.tabId)
					if (!tabId) throw new Error('The Browser pane did not name the tab it opened.')
					this.primary = tabId
					this.tabs.add(tabId)
				})
				.catch((error: unknown) => {
					this.opened = undefined
					throw error
				})
			await this.opened
			if (this.done || closed !== undefined) throw new Error('The Browser pane is not connected.')
			return this.primary ?? ''
		}

		async cdp(
			tabId: string,
			method: string,
			params?: object,
			sessionId?: string,
		): Promise<unknown> {
			// An act names the sites it may not take the person's tab to.
			const sent =
				method === 'Namzu.act' && this.rules !== undefined
					? { ...params, sites: this.rules }
					: params
			const reply = await this.ask(BROWSER_PANE_METHODS.cdp, {
				tabId,
				method,
				...(sent !== undefined ? { params: sent } : {}),
				...(sessionId !== undefined ? { cdpSessionId: sessionId } : {}),
			})
			// The application answers `{ result }`; a bare result is read as it is.
			const answer = object(reply)
			return answer && 'result' in answer ? answer.result : reply
		}

		onEvent(listener: (event: PaneEvent) => void): () => void {
			this.events.add(listener)
			return () => this.events.delete(listener)
		}

		onTabAdded(listener: (tab: PaneTabRef) => void): () => void {
			this.added.add(listener)
			return () => this.added.delete(listener)
		}

		onTabClosed(listener: (tabId: string) => void): () => void {
			this.gone.add(listener)
			return () => this.gone.delete(listener)
		}

		onDownloadRefused(listener: (name: string) => void): () => void {
			this.refused.add(listener)
			return () => this.refused.delete(listener)
		}

		onClose(listener: (reason?: string) => void): () => void {
			this.closes.add(listener)
			return () => this.closes.delete(listener)
		}

		// Over an app without the person's tabs the first tab stays: it is the one the conversation
		// always has, and the host has nowhere to go if it is closed. With them, the agent closes
		// each of its own once it is done, and another is opened when one is wanted.
		async closeTab(tabId: string): Promise<void> {
			if (tabId === this.primary && !this.personTabs)
				throw new Error(
					'The Browser pane keeps this conversation’s first tab open. Open another address in it instead.',
				)
			await this.ask(BROWSER_PANE_METHODS.close, { tabId })
			if (tabId === this.primary) {
				this.primary = undefined
				this.opened = undefined
				this.holder = 'agent'
			}
			this.forget(tabId)
		}

		async close(): Promise<void> {
			if (this.done) return
			const wasOpen =
				(this.opened !== undefined || this.tabs.size > 0 || this.persons.size > 0) &&
				closed === undefined
			this.done = true
			channels.delete(this)
			// This lets go of the conversation's tabs; it does not close them. The person may be
			// signed in on one, and a tab leaves only when the conversation ends or they close it.
			if (wasOpen)
				await connection
					.ask(BROWSER_PANE_METHODS.close, {
						sessionId: this.sessionId,
						release: true,
					})
					.catch(() => undefined)
		}

		// ---- What the application says ----------------------------------------------------------

		forget(tabId: string): void {
			const person = this.persons.delete(tabId)
			if (!this.tabs.delete(tabId) && !person) return
			for (const listener of [...this.gone]) listener(tabId)
		}

		receive(body: Record<string, unknown>): void {
			if (this.done) return
			const tabId = text(body.tabId)
			if (!tabId) return
			switch (body.kind) {
				case 'cdp': {
					const method = text(body.method)
					if (!method) return
					const sessionId = text(body.cdpSessionId)
					const event: PaneEvent = {
						tabId,
						method,
						...(body.params !== undefined ? { params: body.params } : {}),
						...(sessionId ? { sessionId } : {}),
					}
					for (const listener of [...this.events]) listener(event)
					return
				}
				case 'tab-added':
					if (this.tabs.has(tabId)) return
					this.tabs.add(tabId)
					for (const listener of [...this.added]) listener({ tabId })
					return
				case 'tab-closed':
					if (tabId === this.primary) {
						this.primary = undefined
						this.opened = undefined
						this.holder = 'agent'
					}
					this.forget(tabId)
					return
				case 'download-refused': {
					const name = text(body.name) ?? 'a file'
					for (const listener of [...this.refused]) listener(name)
					return
				}
				case 'detached':
					this.forget(tabId)
			}
		}

		setControl(state: PaneControl): void {
			this.holder = state
		}

		fail(reason: string | undefined): void {
			if (this.done) return
			this.done = true
			channels.delete(this)
			for (const listener of [...this.closes]) listener(reason)
		}
	}

	const forSession = (params: Record<string, unknown>): Channel[] => {
		const id = text(params.sessionId)
		return id ? [...channels].filter((channel) => channel.sessionId === id) : []
	}

	return {
		available: () => closed === undefined && connection.offers(BROWSER_PANE_CAPABILITY),
		personTabs: () => connection.offers(BROWSER_PANE_PERSON_TABS_CAPABILITY),
		channel: (sessionId, rules) => new Channel(sessionId, rules),
		extensions: {
			[BROWSER_PANE_METHODS.event]: (params) => {
				for (const channel of forSession(params)) channel.receive(params)
				return null
			},
			[BROWSER_PANE_METHODS.state]: (params) => {
				const state =
					params.state === 'person' ? 'person' : params.state === 'agent' ? 'agent' : undefined
				if (state) for (const channel of forSession(params)) channel.setControl(state)
				return null
			},
		},
		close: (reason) => {
			if (closed !== undefined) return
			closed = reason ?? 'The connection to the app closed.'
			for (const channel of [...channels]) channel.fail(closed)
		},
	}
}

/** The app's list, keeping only what is well formed. */
function readListing(reply: unknown): PaneListing {
	const body = object(reply)
	const listed = Array.isArray(body?.tabs) ? body.tabs.slice(0, 64) : []
	return {
		showing: body?.showing === true,
		tabs: listed.flatMap((entry: unknown): PaneListedTab[] => {
			const tab = object(entry)
			const tabId = text(tab?.tabId)
			if (!tab || !tabId || (tab.owner !== 'person' && tab.owner !== 'agent')) return []
			return [
				{
					tabId,
					owner: tab.owner,
					front: tab.front === true,
					loaded: tab.loaded !== false,
					origin: typeof tab.origin === 'string' ? tab.origin.slice(0, 400) : '',
				},
			]
		}),
	}
}

// ---- Site rules ---------------------------------------------------------------------------------

/** The host a site key names (`https://*.example.com:8443` is `*.example.com`), or undefined. */
function hostOfKey(key: string): string | undefined {
	const match = /^https?:\/\/((?:\*\.)?[^:/]+)(?::(?:\*|\d+))?$/.exec(key)
	return match?.[1]?.toLowerCase()
}

/**
 * `browser.sites` as the application's second layer reads it: host patterns to refuse and, when the
 * default level is `deny`, hosts to allow. The engine's own gate stays the first layer and does the
 * per-site asking; this only keeps a faulty engine from reaching a site the rules close. A port in a
 * key is dropped (a `deny` then covers the whole host, a stricter reading). Returns `undefined` when
 * a key cannot be said as a host pattern: the pane is then not used, and the engine's own browser,
 * which enforces every key as written, runs instead.
 */
export function paneSiteRules(sites: BrowserSitesConfig): PaneRules | undefined {
	const deny = new Set<string>()
	const allow = new Set<string>()
	let defaultLevel = 'ask'
	for (const [key, level] of Object.entries(sites)) {
		if (key === '*') {
			defaultLevel = level
			continue
		}
		const host = hostOfKey(key)
		if (!host) return undefined
		if (level === 'deny') deny.add(host)
		else allow.add(host)
	}
	if (defaultLevel === 'deny') {
		return allow.size > 0
			? { allow: [...allow], ...(deny.size ? { deny: [...deny] } : {}) }
			: { deny: ['*'] }
	}
	return deny.size > 0 ? { deny: [...deny] } : {}
}
