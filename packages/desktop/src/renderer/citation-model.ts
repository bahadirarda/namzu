import type { Citation } from '@namzu/sdk'
import { withoutListedSources } from '@namzu/sdk/reply-sources'

/**
 * What a reply's sources look like to a person: one numbered entry per page or document passage in
 * the list under the reply, and a small pill at the passage each one supports. Pure, so the order,
 * the grouping and the copied text can be checked without drawing anything.
 *
 * Numbers are never written into the reply's own words. They exist in the Sources list and in the
 * copied text, where a reader needs something to match a source against.
 */

export interface ReplySource {
	/** The page, or the document passage: what makes two citations the same source. */
	key: string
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

/** A pill: one source, or several cited at one place (the first one opens). */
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

const documentName = (citation: Citation): string =>
	citation.documentTitle?.trim() ||
	citation.title?.trim() ||
	`Document ${citation.documentIndex + 1}`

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
				key,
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
		const name = documentName(citation)
		const key = sourceKey(citation) as string
		if (documents.has(key)) continue
		documents.set(key, {
			key,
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

const pillName = (source: ReplySource): string =>
	source.kind === 'web' && source.host
		? source.host
		: source.place
			? `${source.title}, ${source.place}`
			: source.title

/**
 * The pills at one place in a reply: one or two sources each get their own, three or more share one
 * that names the first and counts the rest.
 */
export function sourcePills(sources: readonly ReplySource[]): SourcePill[] {
	const [first] = sources
	if (!first) return []
	if (sources.length < 3)
		return sources.map((source) => ({
			key: `source:${source.number}`,
			label: pillName(source),
			sources: [source],
		}))
	return [
		{
			key: `source:${first.number}`,
			label: `${pillName(first)} +${sources.length - 1}`,
			sources: [...sources],
		},
	]
}

/** A place in a reply's text and the numbers of the sources its passage rests on. */
export interface CitationMark {
	at: number
	numbers: number[]
}

/** How a source is told apart from another: the page, or the document passage. */
function sourceKey(citation: Citation): string | undefined {
	if (citation.sourceKind === 'web') return safeSourceUrl(citation.url)
	return `${citation.documentIndex}\u0000${documentName(citation)}\u0000${placeOf(citation) ?? citation.location.kind}`
}

/**
 * Where the reply's text takes its pills, in text order. A citation that does not say which passage
 * it is for has none: its source is in the list under the reply all the same.
 */
export function citationMarks(citations: readonly Citation[] | undefined): CitationMark[] {
	if (!citations?.length) return []
	const numbers = new Map<string, number>()
	for (const source of replySources(citations)) numbers.set(source.key, source.number)
	const marks = new Map<number, number[]>()
	for (const citation of citations) {
		const at = citation.answerOffset
		const key = sourceKey(citation)
		const number = key === undefined ? undefined : numbers.get(key)
		if (at === undefined || number === undefined) continue
		const here = marks.get(at) ?? []
		if (!here.includes(number)) marks.set(at, [...here, number])
	}
	return [...marks].sort(([a], [b]) => a - b).map(([at, here]) => ({ at, numbers: here }))
}

/**
 * The reply's text as it is read where its sources are listed under it: a closing list that only
 * repeats the addresses of that list is left out. The stored reply is not changed.
 */
export function shownReplyText(text: string, citations: readonly Citation[] | undefined): string {
	if (!citations?.length) return text
	return withoutListedSources(
		text,
		replySources(citations).flatMap((source) => source.url ?? []),
	)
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
	const said = shownReplyText(text, citations)
	const lines = sources.map((source) => {
		if (source.url) return `${source.number}. [${markdownLabel(source.title)}](${source.url})`
		return `${source.number}. ${source.place ? `${source.title}, ${source.place}` : source.title}`
	})
	return `${said.replace(/\s+$/, '')}\n\n## Sources\n\n${lines.join('\n')}\n`
}

function markdownLabel(value: string): string {
	return value.replace(/[[\]\\]/g, '\\$&').replace(/\s+/g, ' ')
}
