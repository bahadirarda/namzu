import { withCitedAddresses } from '../reply-sources.js'
import type { Message } from '../types/message/index.js'
import type { ChatCompletionParams } from '../types/provider/index.js'

/**
 * A request with the addresses its history cites where the model it goes to can read them.
 *
 * A reply that model wrote is left alone: its driver sends it back as it was, citations and all. Any
 * other reply goes out as its text, and a host that lists a reply's sources itself
 * (`webSearch.sourcesListedByHost`) keeps their addresses out of that text, so the copy that is sent
 * names them. Stored history is not changed.
 */
export function withCitedAddressesFor(
	params: ChatCompletionParams,
	providerId: string,
): ChatCompletionParams {
	const route = params.providerRoute ?? { providerId, model: params.model, chainIndex: 0 }
	let changed = false
	const messages = params.messages.map((message): Message => {
		if (message.role !== 'assistant' || !message.content || !message.citations?.length)
			return message
		const { source } = message
		if (
			source?.providerId === route.providerId &&
			source.model === route.model &&
			source.chainIndex === route.chainIndex
		)
			return message
		const content = withCitedAddresses(
			message.content,
			message.citations.flatMap((citation) => citation.url ?? []),
		)
		if (content === message.content) return message
		changed = true
		return { ...message, content }
	})
	return changed ? { ...params, messages } : params
}
