/**
 * The tool servers a conversation is working without. The desktop half of
 * `packages/cli/src/commands/desktop-tool-servers.ts`; the host sends it before each reply.
 */

export const TOOL_SERVERS_NOTIFICATION = 'namzu/session/tool-servers'

export function readToolServersNotice(
	value: unknown,
): { sessionId: string; missing: string[] } | undefined {
	if (!value || typeof value !== 'object') return undefined
	const { sessionId, missing } = value as { sessionId?: unknown; missing?: unknown }
	if (typeof sessionId !== 'string' || !Array.isArray(missing) || missing.length > 50)
		return undefined
	const names = missing.filter(
		(name): name is string => typeof name === 'string' && name.length > 0 && name.length <= 400,
	)
	return { sessionId, missing: names }
}
