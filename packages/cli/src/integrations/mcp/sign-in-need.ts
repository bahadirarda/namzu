/** Whether a server failed because it asks who is calling. */
export function mcpNeedsSignIn(reason: string): boolean {
	return /HTTP 401\b|authorization required|authentication required/i.test(reason)
}
