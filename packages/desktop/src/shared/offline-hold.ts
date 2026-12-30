/**
 * Being offline, in plain words. The composer says it quietly; a message sent while the network
 * is gone is held (the draft stays in the box) and goes out when the connection is back, if nothing
 * about it changed meanwhile.
 */

export const OFFLINE_LINE = 'You are offline. Namzu will continue when the connection is back.'

/**
 * Whether a send waits for the connection. A model on this computer needs no network, so it is
 * never held.
 */
export function holdsSend(input: { online: boolean; providerVia?: string }): boolean {
	return !input.online && input.providerVia !== 'local'
}

export const HELD_LINE =
	'You are offline. This message is sent when the connection is back, unless you change it or leave.'

export const HOLD_DROPPED_LINE =
	'Not sent: the reply stopped, or this changed, while you were offline. It is still in the box; press Enter to send it.'

/**
 * What to do with a held send. It goes out only while the conversation in front is still the one it
 * was pressed in and `changed` says nothing it would take with it (words, attachments, model,
 * message settings) is different; anything else drops the hold and sends nothing. While its files are
 * read or changed (`filesKnown` is false) nobody can say what it would take, so it waits for them.
 */
export function releaseHeld(input: {
	online: boolean
	held: string | undefined
	draftOwner: string
	changed?: boolean
	filesKnown: boolean
}): 'send' | 'wait' | 'drop' | 'none' {
	if (input.held === undefined) return 'none'
	if (input.held !== input.draftOwner || input.changed) return 'drop'
	return input.online && input.filesKnown ? 'send' : 'wait'
}
