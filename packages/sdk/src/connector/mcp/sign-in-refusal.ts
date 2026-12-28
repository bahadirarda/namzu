import type { ToolResult } from '../../types/tool/index.js'
import { MCPHttpStatusError } from './errors.js'

/** The `data.code` of a failed result that signing in to the server would mend. */
export const MCP_SIGN_IN_REQUIRED = 'mcp_sign_in_required'

/** What a tool that answers its own failures adds when the server refused for lack of a sign-in. */
export function signInRefusal(error: unknown): Pick<ToolResult, 'data'> | Record<string, never> {
	return error instanceof MCPHttpStatusError && error.status === 401
		? { data: { code: MCP_SIGN_IN_REQUIRED } }
		: {}
}
