/**
 * How a development server's page gets into Namzu's own tab. It goes by the written permission
 * rules for the browser, as a `navigate` of the model's would, and takes no page from a tab that is
 * being worked in.
 */

import type { BrowserHost } from '@namzu/sdk'

export interface PageOpenerDeps {
	readonly host: () => Pick<BrowserHost, 'observe' | 'session'> | undefined
	/** Why a rule denies opening the address; undefined where none does. */
	readonly refusal: (call: {
		readonly action: 'navigate'
		readonly url: string
	}) => string | undefined
	readonly describe: (error: unknown) => string
}

/**
 * Opens `url`, or says why it could not. `late` marks an open that no call is waiting for: the
 * server answered after `start` had returned, and the tab may be in use by then. `turnId` is the
 * reply that asked for the page: its next call that names no tab means this one, and the tab is
 * not closed with the pages the reply only read.
 */
export function createPageOpener(
	deps: PageOpenerDeps,
): (url: string, late: boolean, turnId?: string) => Promise<string | undefined> {
	return async (url, late, turnId) => {
		const host = deps.host()
		if (!host) return 'there is no browser'
		const call = { action: 'navigate', url } as const
		const refused = deps.refusal(call)
		if (refused !== undefined) return refused
		const options = { keep: true, ...(turnId === undefined ? {} : { turnId }) }
		try {
			const shown = host.session?.().origin
			// The site is there already: loading it again would undo what is being done on it, so the
			// tab that shows it is only selected.
			if (shown === new URL(url).origin) {
				const { tabs } = await host.observe({ action: 'tabs', op: 'list' }, options)
				const held = tabs?.find((tab) => tab.active)
				if (held) await host.observe({ action: 'tabs', op: 'select', tab: held.tab }, options)
				return undefined
			}
			await host.observe(
				late && shown !== undefined ? { action: 'tabs', op: 'new', url } : call,
				options,
			)
			return undefined
		} catch (error) {
			return deps.describe(error)
		}
	}
}
