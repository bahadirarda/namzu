/**
 * At most one computer-use setup prompt per session.
 *
 * Two questions can come up around the first screen step: the fast-model suggestion (before the
 * step) and the decision-model offer (after the turn). Whichever is shown first in a session owns
 * it; the other waits for a later session under its own rules. Both the terminal and Desktop read
 * this one place, so they agree.
 */

export type SetupPromptKind = 'fast-model' | 'decision-offer'

/** Sessions kept; the oldest claims fall away first. */
const MAX_SESSIONS = 500
const claims = new Map<string, SetupPromptKind>()

/**
 * Takes the session's one prompt for `kind`. True when the prompt may be shown: nothing else was
 * shown in this session (or this kind already holds it). False when the other kind got there first.
 * Without a session id there is nothing to share, so the prompt is allowed.
 */
export function claimSetupPrompt(sessionId: string | undefined, kind: SetupPromptKind): boolean {
	if (!sessionId) return true
	const held = claims.get(sessionId)
	if (held !== undefined) return held === kind
	claims.set(sessionId, kind)
	if (claims.size > MAX_SESSIONS) {
		const oldest = claims.keys().next().value
		if (oldest !== undefined) claims.delete(oldest)
	}
	return true
}

/** Whether the other kind already holds this session's prompt (no claim is made). */
export function setupPromptTakenByOther(
	sessionId: string | undefined,
	kind: SetupPromptKind,
): boolean {
	if (!sessionId) return false
	const held = claims.get(sessionId)
	return held !== undefined && held !== kind
}

/** For tests: forget every claim. */
export function resetSetupPromptClaims(): void {
	claims.clear()
}
