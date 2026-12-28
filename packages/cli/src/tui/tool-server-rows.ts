/**
 * What the transcript says about a tool server, in a person's words.
 *
 * Servers connect in the background, so each one is reported on its own, when
 * it has connected or has failed. The failure text the connection layer keeps
 * is for logs and headless runs (it names a deadline in milliseconds); here a
 * timeout is "did not answer in time".
 */

import type { ConnectedMcpServer, FailedMcpServer } from '../integrations/mcp/servers.js'
import { mcpNeedsSignIn } from '../integrations/mcp/sign-in-need.js'
import { plural } from './person-terms.js'
import { terminalDisplayText } from './terminal-display.js'

/** What `/mcp` does to a server, besides showing it. */
const CONTROL_VERBS = ['reconnect', 'login', 'enable', 'disable', 'skills'] as const
export type McpControlVerb = (typeof CONTROL_VERBS)[number]

export function mcpControlVerb(word: string | undefined): McpControlVerb | undefined {
	return CONTROL_VERBS.find((verb) => verb === word)
}

export function mcpControlUsage(verb: McpControlVerb): string {
	return verb === 'skills'
		? 'Usage: /mcp skills <server> on|off'
		: `Usage: /mcp ${verb} <server|all>`
}

/** What to do about one failed server, in one sentence. */
export function toolServerNextStep(name: string, reason: string): string {
	return mcpNeedsSignIn(reason)
		? `Sign in with /mcp login ${name}.`
		: `/mcp reconnect ${name} tries again.`
}

/** The reason a server is unavailable, as one plain sentence. */
export function plainToolServerReason(reason: string): string {
	const flat = terminalDisplayText(reason).replace(/\s+/g, ' ').trim()
	if (isToolServerTimeout(flat)) return 'It did not answer in time.'
	if (flat === '') return 'No reason was given.'
	return /[.!?]$/.test(flat) ? flat : `${flat}.`
}

/** A deadline the connection layer measured in milliseconds, said without the number. */
export const isToolServerTimeout = (reason: string): boolean =>
	/did not answer within \d+\s*ms/i.test(reason)

export interface ToolServerRow {
	readonly level: 'notice' | 'warning'
	readonly text: string
}

/** The row for one server that has settled, or `undefined` while it is still being reached. */
export function toolServerRow(
	name: string,
	status: {
		readonly connected: readonly ConnectedMcpServer[]
		readonly failed: readonly FailedMcpServer[]
	},
): ToolServerRow | undefined {
	const label = terminalDisplayText(name)
	const connected = status.connected.find((server) => server.name === name)
	if (connected) {
		return {
			level: 'notice',
			text: `Tool server ${label} · ${plural(connected.toolCount, 'tool')}`,
		}
	}
	const failed = status.failed.find((server) => server.name === name)
	if (failed) {
		return {
			level: 'warning',
			text: `Tool server ${label} is not available. ${mcpNeedsSignIn(failed.reason) ? '' : `${plainToolServerReason(failed.reason)} `}${toolServerNextStep(label, failed.reason)}`,
		}
	}
	return undefined
}

/** Include the name warnings alongside the settled server's status. */
export function toolServerRows(
	name: string,
	status: Parameters<typeof toolServerRow>[1],
): readonly ToolServerRow[] {
	const row = toolServerRow(name, status)
	if (!row) return []
	const warnings = status.connected.find((server) => server.name === name)?.nameWarnings ?? []
	return [row, ...warnings.map((text): ToolServerRow => ({ level: 'warning', text }))]
}
