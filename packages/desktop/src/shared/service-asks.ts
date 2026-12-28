/**
 * The quiet line a conversation shows while a connected service asks the person something, and
 * after they answered. It stands until the next message.
 */

/** Who asks and what it says: the server's own words, shown and never acted on. */
export interface ServiceAsk {
	server: string
	message: string
}

export type ServiceAskLine = ServiceAsk & { id: string; answered: boolean }

const MAX_SERVER = 120
const MAX_MESSAGE = 300
const MAX_LINES = 8

function words(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined
	const line = value
		.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ')
		.trim()
		.slice(0, max)
	return line || undefined
}

/** What the host sent beside a question, or undefined when it is not a service asking. */
export function readServiceAsk(value: unknown): ServiceAsk | undefined {
	if (typeof value !== 'object' || value === null) return undefined
	const { server, message } = value as Record<string, unknown>
	const name = words(server, MAX_SERVER)
	return name ? { server: name, message: words(message, MAX_MESSAGE) ?? '' } : undefined
}

/** The lines with one more request open; asked again in the same words, its line opens again. */
export function serviceAsked(
	lines: readonly ServiceAskLine[] | undefined,
	id: string,
	ask: ServiceAsk,
): ServiceAskLine[] {
	const rest = (lines ?? []).filter(
		(line) =>
			line.id !== id &&
			!(line.answered && line.server === ask.server && line.message === ask.message),
	)
	return [...rest, { ...ask, id, answered: false }].slice(-MAX_LINES)
}

/** The lines with the named requests (or every one) no longer open. */
export function serviceAnswered(
	lines: readonly ServiceAskLine[] | undefined,
	id: string | undefined,
): ServiceAskLine[] | undefined {
	if (!lines?.some((line) => !line.answered && (!id || line.id === id))) return undefined
	return lines.map((line) => (!id || line.id === id ? { ...line, answered: true } : line))
}

export function serviceAskText(line: ServiceAskLine): string {
	const asked = line.answered ? 'requested' : 'requests'
	return `${line.server} ${asked} information${line.message ? `: ${line.message}` : ''}`
}
