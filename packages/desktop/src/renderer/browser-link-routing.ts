import type { BrowserTabView } from '../shared/browser-pane.js'

export interface LinkClick {
	ctrlKey: boolean
	metaKey: boolean
	button: number
}

export function decideBrowserLink(
	click: LinkClick | undefined,
	openLinksInBrowser: boolean,
	atCap: boolean,
	hasMatch: boolean,
): 'external' | 'newTab' | 'switchTab' {
	const reverse = !!click && (click.ctrlKey || click.metaKey || click.button === 1)
	if (openLinksInBrowser === reverse) return 'external'
	if (hasMatch) return 'switchTab'
	return atCap ? 'external' : 'newTab'
}

/** Whether an address names a server on this computer: `localhost`, a loopback address or all-zero. */
export function isLocalAddress(address: string): boolean {
	let host: string
	try {
		host = new URL(address).hostname.toLowerCase().replace(/\.$/, '')
	} catch {
		return false
	}
	if (host === 'localhost' || host.endsWith('.localhost')) return true
	// The last form is a loopback address of the old kind written the new way.
	return (
		host === '[::1]' ||
		host === '0.0.0.0' ||
		/^127(\.\d+){3}$/.test(host) ||
		/^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)
	)
}

/** Whether a link goes to the built-in browser: local addresses have a choice of their own. */
export function linkOpensInBrowser(address: string, web: boolean, local: boolean): boolean {
	return isLocalAddress(address) ? local : web
}

function linkAddress(address: string): string | undefined {
	try {
		const url = new URL(address)
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
		url.hash = ''
		url.pathname = url.pathname.replace(/\/+$/, '')
		return url.href
	} catch {
		return undefined
	}
}

export function matchingPersonTab(tabs: readonly BrowserTabView[], url: string) {
	const address = linkAddress(url)
	if (address === undefined) return undefined
	return tabs.find((tab) => tab.owner === 'person' && linkAddress(tab.address) === address)
}
