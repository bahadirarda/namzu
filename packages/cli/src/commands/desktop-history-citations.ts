import type { Citation, Message } from '@namzu/sdk'

/** A reply's sources are shown as a list: more than this is noise, not evidence. */
const MAX_SOURCES = 40
/**
 * One source may be cited at several passages of a reply; past this many citations, only one of a
 * source not yet kept is added.
 */
const MAX_CITATIONS = 120
/** The passage appears in a hover card, so a few lines are enough. */
const MAX_CITED_CHARS = 400

/**
 * The sources a saved reply carries, trimmed for the transcript Desktop reads.
 *
 * The saved message keeps every citation verbatim; this is the view sent over
 * the wire, so a reply that cites a whole book does not make the history
 * request heavy. A web source with an address that is not http(s) is left out,
 * so the app never receives a link it would have to refuse.
 *
 * The app's list is the only place a reply names these pages, so every source is
 * kept before any second citation of one: a later citation of a page already
 * kept goes only with the passage it marks in the reply.
 */
export function historyCitations(message: Message): Citation[] | undefined {
	if (message.role !== 'assistant' || !message.citations?.length) return undefined
	const out: Citation[] = []
	const sources = new Set<string>()
	const passages = new Set<string>()
	for (const citation of message.citations) {
		if (citation.url !== undefined && !/^https?:\/\//i.test(citation.url)) continue
		const source =
			citation.url ??
			JSON.stringify([citation.documentIndex, citation.documentTitle, citation.location])
		const known = sources.has(source)
		if (!known && sources.size >= MAX_SOURCES) continue
		if (known && out.length >= MAX_CITATIONS) continue
		const passage = `${source}\u0000${citation.answerOffset ?? ''}`
		if (passages.has(passage)) continue
		sources.add(source)
		passages.add(passage)
		out.push({
			...citation,
			// The passage of a source already sent is not said again.
			citedText: known
				? ''
				: citation.citedText.length > MAX_CITED_CHARS
					? `${citation.citedText.slice(0, MAX_CITED_CHARS - 1)}…`
					: citation.citedText,
		})
	}
	return out.length ? out : undefined
}
