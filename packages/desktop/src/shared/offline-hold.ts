/**
 * Being offline, in plain words. The composer says it quietly; a message sent while the network
 * is gone is held (the draft stays in the box) and goes out when the connection is back.
 */

export const OFFLINE_LINE = 'You are offline. Namzu will continue when the connection is back.'

/**
 * Whether a send waits for the connection. A model on this computer needs no network, so it is
 * never held.
 */
export function holdsSend(input: { online: boolean; providerVia?: string }): boolean {
	return !input.online && input.providerVia !== 'local'
}

/** What to do when the network state changes: send the held message once, only for the open draft. */
export function releaseHeld(input: {
	online: boolean
	held: string | undefined
	draftOwner: string
}): 'send' | 'wait' | 'none' {
	if (input.held === undefined) return 'none'
	if (!input.online) return 'wait'
	return input.held === input.draftOwner ? 'send' : 'wait'
}
