/** What a hook starts, in a line; apart from the report on all hooks, which a session need not load. */

import type { HookEntry } from './schema.js'

const MAX_RUNS_CHARS = 200

export const clip = (text: string, max = MAX_RUNS_CHARS): string => {
	const flat = text.replace(/\s+/g, ' ').trim()
	return flat.length > max ? `${flat.slice(0, max)}...` : flat
}

/** The address without credentials or a query, which can carry a token. */
function plainAddress(url: string): string {
	try {
		const parsed = new URL(url)
		return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
	} catch {
		return url.split(/[?#]/)[0] ?? url
	}
}

/** What an entry starts, in a line. */
export function describeHookRuns(entry: HookEntry): string {
	if (entry.type === 'http') return `POST ${plainAddress(entry.url)}`
	if (entry.type === 'prompt') {
		const first = entry.prompt.split(/\r?\n/).find((line) => line.trim().length > 0) ?? ''
		return clip(first)
	}
	if (entry.type === 'mcp_tool') return clip(`mcp: ${entry.server}/${entry.tool}`)
	return clip([entry.command, ...(entry.args ?? [])].join(' '))
}
