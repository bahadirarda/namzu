/** The server and the tool a connected server's tool name spells, as words. */
export function connectorCall(name: string): { server: string; tool: string } | undefined {
	// `mcp__<server>__<tool>`, or the same behind a plugin's name.
	const parts = name.split('__')
	const at = parts[0] === 'mcp' ? 0 : parts[1] === 'mcp' ? 1 : -1
	if (at < 0 || parts.length < at + 3) return undefined
	const words = (text: string) => text.replace(/_+/g, ' ').trim()
	const server = words(parts[at + 1] ?? '')
	const tool = words(parts.at(-1) ?? '')
	return server && tool ? { server, tool } : undefined
}

/** The arguments of such a call as the host sent them; anything else has none to show. */
export function connectorInput(
	name: string,
	input: unknown,
): Readonly<Record<string, unknown>> | undefined {
	if (!connectorCall(name)) return undefined
	if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
	return Object.keys(input).length > 0 ? (input as Record<string, unknown>) : undefined
}
