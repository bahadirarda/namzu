import type { Citation } from '@namzu/sdk'

/**
 * What a reply's sources look like to a person: one numbered entry per page or document passage,
 * and a short row of pills that name them. Pure, so the order, the grouping and the copied text can
 * be checked without drawing anything.
 *
 * Numbers are never written into the reply's own words. They exist in the Sources list and in the
 * copied text, where a reader needs something to match a source against.
 */

export interface ReplySource {
	/** 1-based, in the order the Sources list shows them. */
	number: number
	kind: 'web' | 'document'
	/** The page's or document's name, or its site when it has none. */
	title: string
	/** The site, for a web source. */
	host?: string
	/** A web address that is safe to open; absent for a document. */
	url?: string
	/** "page 3" or "pages 3-4", for a document the provider paginated. */
	place?: string
	/** What the source said, when the provider quoted it. */
	passage?: string
}

/** A pill: one source, or the sources that share a site (the first one opens). */
export interface SourcePill {
	key: string
	label: string
	/** Every source the pill stands for; the first is the one a click opens. */
	sources: ReplySource[]
}

const MAX_URL = 8192

/** An address the app may open: http or https, no sign-in details, no control characters. */
export function safeSourceUrl(value: string | undefined): string | undefined {
	if (!value || value.length > MAX_URL) return undefined
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index)
		if (code < 32 || code === 127) return undefined
	}
	try {
		const url = new URL(value)
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
			return undefined
		return url.href
	} catch {
		return undefined
	}
}

function siteOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./i, '')
	} catch {
		return url
	}
}

function placeOf(citation: Citation): string | undefined {
	const { location } = citation
	if (location.kind !== 'page') return undefined
	return location.end > location.start
		? `pages ${location.start}-${location.end}`
		: `page ${location.start}`
}

/**
 * The sources of a reply, without repeats: a page cited twice is one entry, and so is the same
 * document passage. Web pages come first, in the order they were first cited, then documents.
 */
export function replySources(citations: readonly Citation[] | undefined): ReplySource[] {
	if (!citations?.length) return []
	const web = new Map<string, ReplySource>()
	const documents = new Map<string, ReplySource>()
	for (const citation of citations) {
		const url = citation.sourceKind === 'web' ? safeSourceUrl(citation.url) : undefined
		if (url) {
			const key = new URL(url).href
			const known = web.get(key)
			if (known) {
				if (!known.passage && citation.citedText) known.passage = citation.citedText
				continue
			}
			const host = siteOf(url)
			web.set(key, {
				number: 0,
				kind: 'web',
				title: citation.title?.trim() || host,
				host,
				url,
				...(citation.citedText ? { passage: citation.citedText } : {}),
			})
			continue
		}
		if (citation.sourceKind === 'web') continue
		const place = placeOf(citation)
		const name =
			citation.documentTitle?.trim() ||
			citation.title?.trim() ||
			`Document ${citation.documentIndex + 1}`
		const key = `${citation.documentIndex}\u0000${name}\u0000${place ?? citation.location.kind}`
		if (documents.has(key)) continue
		documents.set(key, {
			number: 0,
			kind: 'document',
			title: name,
			...(place ? { place } : {}),
			...(citation.citedText ? { passage: citation.citedText } : {}),
		})
	}
	return [...web.values(), ...documents.values()].map((source, index) => ({
		...source,
		number: index + 1,
	}))
}

/**
 * The pills for a reply's sources. Sources from one site fold into "site +n" (n is how many more);
 * a document passage is its own pill, named "title, page n".
 */
export function sourcePills(sources: readonly ReplySource[]): SourcePill[] {
	const pills: SourcePill[] = []
	const bySite = new Map<string, SourcePill>()
	for (const source of sources) {
		if (source.kind === 'web' && source.host) {
			const known = bySite.get(source.host)
			if (known) {
				known.sources.push(source)
				known.label = `${source.host} +${known.sources.length - 1}`
				continue
			}
			const pill: SourcePill = {
				key: `web:${source.host}`,
				label: source.host,
				sources: [source],
			}
			bySite.set(source.host, pill)
			pills.push(pill)
			continue
		}
		pills.push({
			key: `doc:${source.number}`,
			label: source.place ? `${source.title}, ${source.place}` : source.title,
			sources: [source],
		})
	}
	return pills
}

/** Whether a source is a link (the list shows these first and the rest after a divider). */
export const isLinked = (source: ReplySource): boolean => source.url !== undefined

/**
 * The reply as plain Markdown with its sources: the text, then a Sources list. A source with an
 * address is a link; one without is just its name, with the page where there is one.
 */
export function copyWithCitations(
	text: string,
	citations: readonly Citation[] | undefined,
): string {
	const sources = replySources(citations)
	if (sources.length === 0) return text
	const lines = sources.map((source) => {
		if (source.url) return `${source.number}. [${markdownLabel(source.title)}](${source.url})`
		return `${source.number}. ${source.place ? `${source.title}, ${source.place}` : source.title}`
	})
	return `${text.replace(/\s+$/, '')}\n\n## Sources\n\n${lines.join('\n')}\n`
}

function markdownLabel(value: string): string {
	return value.replace(/[[\]\\]/g, '\\$&').replace(/\s+/g, ' ')
}
