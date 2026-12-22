/**
 * A tool server that did not answer no longer stops a conversation in an app that shows it: the
 * reply runs with what works, the app names what is missing, and the model is told those tools are
 * not there. A client that does not offer the capability keeps the refusal.
 */

export const TOOL_SERVERS_CAPABILITY = 'namzu/tool-servers'

/** Sent before each reply: the tool servers this conversation is working without, possibly none. */
export const TOOL_SERVERS_NOTIFICATION = 'namzu/session/tool-servers'

export interface ToolServersNotification {
	readonly sessionId: string
	readonly missing: readonly string[]
}

interface Sessionlike {
	readonly mcpFailed: readonly { readonly name: string }[]
	readonly pluginRemoteStatus?: () => { readonly failed: readonly { readonly name: string }[] }
}

/** The names of every tool server that is not connected, the person's own and a plugin's alike. */
export function missingToolServers(session: Sessionlike): string[] {
	const names = [...session.mcpFailed, ...(session.pluginRemoteStatus?.().failed ?? [])].map(
		(server) => server.name,
	)
	return [...new Set(names)].slice(0, 50)
}

/** What the model reads with this reply. Names only: a server's own words are not instructions. */
export function missingToolServersNote(names: readonly string[]): string | undefined {
	if (names.length === 0) return undefined
	const list = names.map((name) => JSON.stringify(name.slice(0, 100))).join(', ')
	return `These tool servers are not connected, so none of their tools are available in this reply: ${list}. Do not claim to have used them. If the request needs one, say which one is missing.`
}
