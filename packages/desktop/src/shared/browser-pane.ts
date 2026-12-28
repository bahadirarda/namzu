/** What the renderer and the host say to each other about the Browser pane. */

/** The most tabs a conversation's Browser pane holds; a new one past it is refused. */
export const MAX_BROWSER_TABS = 8

/** The most tabs the agent holds in one conversation's pane; they never use up the person's own. */
export const MAX_AGENT_BROWSER_TABS = 4

/** Who opened a tab: the person, or the agent driving the page. */
export type BrowserTabOwner = 'person' | 'agent'

/** Who holds an agent's tab right now: the agent, or the person who took it over. */
export type BrowserTabControl = 'agent' | 'person'

/** A page width to lay a tab out as, whatever the pane's own width is. */
export interface BrowserDevice {
	width: number
	height: number
	/** Laid out as a touch device's browser does: the page's own viewport settings are honoured. */
	mobile: boolean
}

export const BROWSER_DEVICES: readonly (BrowserDevice & { id: string; label: string })[] = [
	{ id: 'phone', label: 'Phone', width: 390, height: 844, mobile: true },
	{ id: 'tablet', label: 'Tablet', width: 820, height: 1180, mobile: true },
	{ id: 'laptop', label: 'Laptop', width: 1280, height: 800, mobile: false },
]

/** The bounds of a custom size, in CSS pixels. */
export const BROWSER_DEVICE_MIN = 200
export const BROWSER_DEVICE_MAX = 4000

/** The zoom steps, as the factors a browser offers. */
export const BROWSER_ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

/**
 * Whether zoom applies to a tab: one the person opened, never one of Namzu's. A zoom belongs to the
 * page's address, so it would reach the other pages Namzu has open there, and would be kept.
 */
export function tabTakesViewSize(tab: { owner: BrowserTabOwner; agentRules?: boolean }): boolean {
	return tab.owner === 'person' && !tab.agentRules
}

/** Whether a page size applies, which stays in its tab: also to one of Namzu's the person holds. */
export function tabTakesPageSize(tab: {
	owner: BrowserTabOwner
	agentRules?: boolean
	control?: BrowserTabControl
}): boolean {
	return tabTakesViewSize(tab) || tab.control === 'person'
}

/** What a page asked for and was refused. */
export type BrowserRefusedMedia = 'camera' | 'microphone' | 'camera and microphone'

/** A file the person is saving from one of their own tabs. */
export interface BrowserDownload {
	id: string
	/** The file's name, without its folder. */
	name: string
	state: 'progressing' | 'done' | 'failed'
	received: number
	/** 0 when the server did not say how long the file is. */
	total: number
	/** Set on a finished file that landed in the downloads folder. */
	inDownloads?: boolean
}

/**
 * What a key does while the Browser pane has the keyboard. The tab keys are the ones the window
 * uses for its own tabs, so a person who changed them changes both.
 */
export type BrowserChord =
	| {
			do:
				| 'address'
				| 'new-tab'
				| 'close'
				| 'reopen'
				| 'reload'
				| 'hard-reload'
				| 'next'
				| 'previous'
	  }
	/** One-based; the ninth always means the last tab. */
	| { do: 'select'; number: number }

/** Why a tab has no page to show: it did not load, came back empty, or its process ended. */
export interface BrowserPageError {
	kind: 'unreachable' | 'not-found' | 'offline' | 'no-server' | 'empty' | 'crash'
	/** The host of the address, or the path of a file. */
	host: string
	/** Chromium's name for the failure, or the HTTP status of an empty page. */
	code?: string
}

export interface BrowserTabView {
	id: string
	/** The page's title, or its address while it has none. */
	title: string
	/** What the address bar shows: the whole local path of a file, or the web address. */
	address: string
	loading: boolean
	/** A restored page waiting for the person to activate it. */
	dormant?: boolean
	canGoBack: boolean
	canGoForward: boolean
	/** Who opened the tab; a tab the agent opened is marked in the strip. */
	owner: BrowserTabOwner
	/** Only on an agent's tab: `person` while the person has taken it over, and the agent is paused. */
	control?: BrowserTabControl
	/** Only on an agent's tab: true while the agent has a call on the page, so the strip can say so. */
	working?: boolean
	/** A person's tab in the space Namzu's pages use: opened by one of them, so it keeps their size. */
	agentRules?: boolean
	/** The page's zoom in percent, when it is not 100. */
	zoom?: number
	/** The page size the tab is laid out as, when not the pane's own. */
	device?: BrowserDevice
	/** While something is looked for: the words, how many places hold them and which one is shown. */
	found?: { text: string; count: number; at: number }
	/** A local page without web access asked for something from the web. */
	webRefused?: boolean
	/** Set while the tab has no page to show; gone as soon as one loads. */
	error?: BrowserPageError
	/** The page's own picture, as a `data:` address. */
	favicon?: string
	/** The page is making sound, muted or not. */
	audible?: boolean
	muted?: boolean
	/** The page asked for this and did not get it; gone with the next page. */
	refused?: BrowserRefusedMedia
}

/** A line of the list a held Back or Forward button shows. */
export interface BrowserHistoryItem {
	/** Where the entry stands in the tab's own list. */
	index: number
	title: string
	address: string
	favicon?: string
}

export interface BrowserPaneState {
	sessionId: string
	tabs: BrowserTabView[]
	active?: string
	/**
	 * An agent's tab the person should see now. Sent once, when it is asked for, and not part of the
	 * pane's state afterwards: a conversation opened later does not have the pane open by itself.
	 */
	show?: string
	/**
	 * A picture the person asked to have in their message: one a page holds, or an element they picked
	 * on it, which says where it came from in `context` (`page-context.ts`). Sent once, with the event
	 * that carries it, like `show`.
	 */
	image?: { name: string; bytes: Uint8Array; context?: string }
	/** The person is picking an element of the active page. */
	picking?: boolean
	/** A picture of the whole page, for the person to draw on. Sent once, like `image`. */
	drawOn?: { name: string; bytes: Uint8Array }
	/** The answer to `entries`; sent once, with that answer only. */
	entries?: BrowserHistoryItem[]
	/** Plain words when the last address was refused; cleared by the next one that works. */
	notice?: string
	/** The files saved, or being saved, from the person's tabs here, oldest first. */
	downloads?: BrowserDownload[]
	/**
	 * A picture of the active page, kept while a menu or dialog lies over the pane: the page itself is
	 * a view above the app's own page and would hide the menu, so it steps aside and this stands in.
	 */
	still?: string
}

export interface BrowserBounds {
	x: number
	y: number
	width: number
	height: number
}

export type BrowserPaneRequest =
	/** A page the conversation wrote: a path as the receipts name it, relative or absolute. */
	| { kind: 'open'; path: string; byNamzu?: true }
	/** Let a local page Namzu opened reach the web, and read it again. */
	| { kind: 'allow-web'; tabId: string }
	/** Close the notice that says something was not loaded. */
	| { kind: 'hide-web-notice'; tabId: string }
	| { kind: 'new'; address?: string }
	/** An address typed into the bar. */
	| { kind: 'go'; address: string }
	| { kind: 'select' | 'switch'; tabId: string }
	/** The window takes up a request to show an agent's tab (`BrowserPaneState.show`). */
	| { kind: 'present'; tabId: string }
	/** The person takes an agent's tab (the agent is paused) or hands it back. */
	| { kind: 'takeover'; tabId: string }
	| { kind: 'handback'; tabId: string }
	| { kind: 'close'; tabId: string }
	| { kind: 'back' }
	| { kind: 'forward' }
	/** The pages behind or ahead of the one a tab shows. */
	| { kind: 'entries'; tabId: string; direction: 'back' | 'forward' }
	/** Go to one of them. */
	| { kind: 'jump'; tabId: string; index: number }
	| { kind: 'reload'; hard?: boolean }
	| { kind: 'stop' }
	/** A key pressed while the pane, not its page, had the keyboard. */
	| { kind: 'key'; chord: BrowserChord }
	/** Open the tab the person closed last again. */
	| { kind: 'reopen' }
	/** Put a tab at another place in the strip. */
	| { kind: 'move'; tabId: string; to: number }
	| { kind: 'close-others'; tabId: string }
	/** Open the tab's address again in a tab of the person's beside it. */
	| { kind: 'duplicate'; tabId: string }
	| { kind: 'mute'; tabId: string; muted: boolean }
	/** Open a tab's web page in the computer's own browser. */
	| { kind: 'open-outside'; tabId: string }
	| { kind: 'copy-link' }
	/** Save a picture of the page to a file the person names. */
	| { kind: 'screenshot' }
	| { kind: 'print' }
	/** Stop a file being saved, show a saved one in its folder, or take its line away. */
	| { kind: 'download'; id: string; action: 'stop' | 'show' | 'remove' }
	| { kind: 'state' }
	| { kind: 'zoom'; step: 'in' | 'out' | 'reset' }
	/** Look for words in the active page; the same words again move on, an empty text ends it. */
	| { kind: 'find'; text: string; back?: boolean }
	/** Lay the active page out at a size of its own; null gives it the pane's again. */
	| { kind: 'device'; device: BrowserDevice | null }
	/** Where the active page is laid in the window, in CSS pixels; null takes it off the screen. */
	| { kind: 'place'; bounds: BrowserBounds | null }
	/** Something lies over the pane: take a picture of the page, then take the page off the screen. */
	| { kind: 'freeze' }
	/** Start or stop picking an element of the active page. */
	| { kind: 'pick'; on: boolean }
	/** A picture of the active page to draw on (`BrowserPaneState.drawOn`). */
	| { kind: 'page-picture' }

const text = (value: unknown, max: number): string => {
	if (typeof value !== 'string' || value.length > max) throw new Error('Invalid browser request.')
	return value
}

const CHORDS = [
	'address',
	'new-tab',
	'close',
	'reopen',
	'reload',
	'hard-reload',
	'next',
	'previous',
] as const

function readChord(value: unknown): BrowserChord {
	const chord = value as { do?: unknown; number?: unknown } | undefined
	if (chord?.do === 'select') {
		const { number } = chord
		if (typeof number === 'number' && Number.isInteger(number) && number >= 1 && number <= 9)
			return { do: 'select', number }
	}
	const found = CHORDS.find((name) => name === chord?.do)
	if (!found) throw new Error('Invalid browser request.')
	return { do: found }
}

/** Reads a request from the renderer, which is not trusted: anything else is refused. */
export function readBrowserRequest(value: unknown): BrowserPaneRequest {
	if (!value || typeof value !== 'object') throw new Error('Invalid browser request.')
	const request = value as Record<string, unknown>
	switch (request.kind) {
		case 'open':
			return {
				kind: 'open',
				path: text(request.path, 4096),
				...(request.byNamzu === true ? { byNamzu: true as const } : {}),
			}
		case 'allow-web':
		case 'hide-web-notice':
			return { kind: request.kind, tabId: text(request.tabId, 100) }
		case 'new':
			return request.address === undefined
				? { kind: 'new' }
				: { kind: 'new', address: text(request.address, 4096) }
		case 'go':
			return { kind: 'go', address: text(request.address, 4096) }
		case 'select':
		case 'switch':
		case 'present':
		case 'takeover':
		case 'handback':
		case 'close':
		case 'close-others':
		case 'duplicate':
		case 'open-outside':
			return { kind: request.kind, tabId: text(request.tabId, 100) }
		case 'reload':
			return request.hard === true ? { kind: 'reload', hard: true } : { kind: 'reload' }
		case 'key':
			return { kind: 'key', chord: readChord(request.chord) }
		case 'move': {
			if (!Number.isInteger(request.to)) throw new Error('Invalid browser request.')
			return { kind: 'move', tabId: text(request.tabId, 100), to: request.to as number }
		}
		case 'mute':
			return { kind: 'mute', tabId: text(request.tabId, 100), muted: request.muted === true }
		case 'download': {
			const { action } = request
			if (action !== 'stop' && action !== 'show' && action !== 'remove')
				throw new Error('Invalid browser request.')
			return { kind: 'download', id: text(request.id, 100), action }
		}
		case 'entries': {
			const { direction } = request
			if (direction !== 'back' && direction !== 'forward')
				throw new Error('Invalid browser request.')
			return { kind: 'entries', tabId: text(request.tabId, 100), direction }
		}
		case 'jump': {
			const { index } = request
			if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 10000)
				throw new Error('Invalid browser request.')
			return { kind: 'jump', tabId: text(request.tabId, 100), index }
		}
		case 'back':
		case 'forward':
		case 'stop':
		case 'reopen':
		case 'copy-link':
		case 'screenshot':
		case 'print':
		case 'state':
		case 'freeze':
		case 'page-picture':
			return { kind: request.kind }
		case 'pick':
			return { kind: 'pick', on: request.on === true }
		case 'zoom': {
			if (request.step !== 'in' && request.step !== 'out' && request.step !== 'reset')
				throw new Error('Invalid browser request.')
			return { kind: 'zoom', step: request.step }
		}
		case 'find':
			return {
				kind: 'find',
				text: text(request.text, 500),
				...(request.back === true ? { back: true } : {}),
			}
		case 'device': {
			if (request.device === null) return { kind: 'device', device: null }
			const device = request.device as Record<string, unknown> | undefined
			const side = (value: unknown): number => {
				if (
					typeof value !== 'number' ||
					!Number.isInteger(value) ||
					value < BROWSER_DEVICE_MIN ||
					value > BROWSER_DEVICE_MAX
				)
					throw new Error('Invalid browser request.')
				return value
			}
			return {
				kind: 'device',
				device: {
					width: side(device?.width),
					height: side(device?.height),
					mobile: device?.mobile === true,
				},
			}
		}
		case 'place': {
			if (request.bounds === null) return { kind: 'place', bounds: null }
			const bounds = request.bounds as Record<string, unknown> | undefined
			const numbers = ['x', 'y', 'width', 'height'].map((key) => bounds?.[key])
			if (
				!numbers.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 100000)
			)
				throw new Error('Invalid browser request.')
			const [x, y, width, height] = numbers as number[]
			return {
				kind: 'place',
				bounds: {
					x: x as number,
					y: y as number,
					width: width as number,
					height: height as number,
				},
			}
		}
		default:
			throw new Error('Invalid browser request.')
	}
}
