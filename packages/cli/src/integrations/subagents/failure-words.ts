import { classifyInterruption, cleanVendorMessage } from '../../tui/plain-interruption.js'
import type { Interruption } from '../../tui/turn-interruption.js'

/**
 * Plain words for a child's failure. A refusal written for a host that embeds
 * the kernel (it names ids and log contracts) means nothing to a person
 * watching a row, so it is replaced by what happened and what to do; every
 * other message is kept as the child said it.
 */
const HISTORY_CONTRACT = /^A cached message\b/

/** Why an agent's turn paused, in a few words: what a row says after `Paused:`. */
export function pausedCause(event: Interruption & { readonly kind: 'paused' }): string {
	switch (classifyInterruption(event)) {
		case 'network':
			return 'could not reach the service'
		case 'server':
			return 'the service had an error'
		case 'rate_limit':
			return 'the service asked it to slow down'
		case 'usage_limit':
			return 'the usage limit is reached'
		default:
			return cleanVendorMessage(event.reason) ?? 'a request failed'
	}
}

export function plainChildFailure(text: string): string {
	const trimmed = text.trim()
	if (HISTORY_CONTRACT.test(trimmed))
		return 'It could not continue from the conversation it was given. Try the request again.'
	return trimmed
}
