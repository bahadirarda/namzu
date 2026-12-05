import type { ProjectView } from '../shared/protocol.js'

export const connectFallbackText = 'Namzu could not connect to this folder.'

/**
 * What a reconnect left behind. A reconnect that ends in the same failed state does not throw: the
 * host stores the failure on the view. The caller keeps this text on screen instead of wiping it, so
 * the one diagnostic survives a repeated press.
 */
export function reconnectFailure(view: Pick<ProjectView, 'status' | 'error'>): string | null {
	if (view.status !== 'error') return null
	return view.error?.trim() || connectFallbackText
}
