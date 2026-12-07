import type { Citation, Message } from '@namzu/sdk'

/** A reply's sources are shown in a row and a list: more than this is noise, not evidence. */
const MAX_CITATIONS = 40
/** The passage appears in a hover card, so a few lines are enough. */
const MAX_CITED_CHARS = 400

/**
 * The sources a saved reply carries, trimmed for the transcript Desktop reads.
 *
 * The saved message keeps every citation verbatim; this is the view sent over
 * the wire, so a reply that cites a whole book does not make the history
 * request heavy. A web source with an address that is not http(s) is left out,
 * so the app never receives a link it would have to refuse.
 */
export function historyCitations(message: Message): Citation[] | undefined {
	if (message.role !== 'assistant' || !message.citations?.length) return undefined
	const out: Citation[] = []
	for (const citation of message.citations) {
		if (out.length >= MAX_CITATIONS) break
		if (citation.url !== undefined && !/^https?:\/\//i.test(citation.url)) continue
		out.push({
			...citation,
			citedText:
				citation.citedText.length > MAX_CITED_CHARS
					? `${citation.citedText.slice(0, MAX_CITED_CHARS - 1)}…`
					: citation.citedText,
		})
	}
	return out.length ? out : undefined
}
