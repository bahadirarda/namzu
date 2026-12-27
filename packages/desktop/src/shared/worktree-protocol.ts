/**
 * The words the app and the engine must agree on for a move into a worktree that the model asked
 * for. The engine says the reply that asked has ended; the app makes the move the person can make,
 * then starts the turn that goes on there by sending this prompt. The engine writes that turn's
 * message itself, and nothing the person typed is sent again. Pinned equal to the engine's own
 * constants by the desktop contract.
 */
export const WORKTREE_REQUESTED_NOTIFICATION = 'namzu/conversations/worktree-requested'
export const WORKTREE_WAKE_PREFIX = '\u0001worktree-moved'

/** The conversation a request is about; anything else is dropped. */
export function readWorktreeRequested(value: unknown): { sessionId: string } | undefined {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
	const { sessionId } = value as Record<string, unknown>
	return typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : undefined
}
