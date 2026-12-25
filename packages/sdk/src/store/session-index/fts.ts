import type { SessionRecord } from '../../types/session/records.js'
import { evidenceTokenMatcher, isEvidenceToken } from '../../utils/evidence-tokens.js'
import { compactedToolMetadata } from '../evidence/compaction-provenance.js'

/**
 * Evidence search over the session logs: which text a record contributes,
 * and what counts as a match.
 *
 * The text sources and the match rules are today's evidence search
 * (`store/evidence`): a tool result, an assistant message's text, and the
 * messages a compaction shed; literal substring or whole-token matching,
 * case-sensitive by default, no regex operators, no ranking. `evidence_fts`
 * (FTS5, trigram tokenizer) only narrows the candidates. Every candidate is
 * checked here, so the SQLite index and the scan index return the same hits.
 */

/** One searchable text part of one record. */
export interface EvidenceText {
	/** The part's position among the record's text parts. */
	readonly part: number
	/** `tool_completed`, `message_completed`, or `compaction_shed:<role|summary>`. */
	readonly source: string
	readonly text: string
	readonly toolName?: string
	readonly isError?: boolean
}

function plainObject(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
}

const LOW_SURROGATE = /[\uDC00-\uDFFF]/

const ROLES = new Set(['system', 'user', 'assistant', 'tool'])

interface ShedText {
	source: string
	text: string
	toolName?: string
	isError?: boolean
}

/**
 * The texts of shed messages, in today's order: every plain-string message
 * first, then the text blocks of tool messages. Binary blocks are never text.
 * A tool message's texts carry its tool name and error flag, as today's
 * compaction text does.
 */
function shedTexts(messages: unknown): ShedText[] {
	if (!Array.isArray(messages)) return []
	const strings: ShedText[] = []
	const blocks: ShedText[] = []
	const metadata = compactedToolMetadata(messages)
	for (const [index, value] of messages.entries()) {
		const message = plainObject(value)
		if (!message || typeof message.role !== 'string' || !ROLES.has(message.role)) continue
		const role = message.role
		// A recorded context entry is the host's own earlier look at the
		// repository, memory or evidence; indexing it would let a search find
		// its own earlier answer as if it were something said in the session.
		const source = plainObject(message.source)
		if (source?.type === 'runtime-context' && source.kind === 'turn-context') continue
		const tool = metadata[index]
		if (typeof message.content === 'string') {
			const summary =
				role === 'system' && plainObject(message.source)?.type === 'compaction-summary'
			strings.push({
				source: `compaction_shed:${summary ? 'summary' : role}`,
				text: message.content,
				...tool,
			})
		} else if (role === 'tool' && Array.isArray(message.content)) {
			for (const block of message.content) {
				const part = plainObject(block)
				if (part?.type === 'text' && typeof part.text === 'string') {
					blocks.push({ source: 'compaction_shed:tool', text: part.text, ...tool })
				}
			}
		}
	}
	return strings.concat(blocks)
}

/**
 * How much of one long text the index keeps: its first and its last
 * characters, each as a part of its own so a query never matches across the
 * cut. A tool result, a message and a shed message can each be tens of
 * thousands of characters, the index stores every one of them next to its
 * trigrams, and the text in the middle of a long output is what a model was
 * least likely to be shown (the log keeps all of it; this only bounds what a
 * search can find). Applied here, where both index backends take their text
 * from, so they still return the same hits.
 */
export const EVIDENCE_HEAD_CHARS = 16_384
export const EVIDENCE_TAIL_CHARS = 4_096

/** `text` as one part, or as its head and tail parts when it is longer than the two together. */
function boundedParts(text: string): string[] {
	if (text.length <= EVIDENCE_HEAD_CHARS + EVIDENCE_TAIL_CHARS) return [text]
	let headEnd = EVIDENCE_HEAD_CHARS
	let tailStart = text.length - EVIDENCE_TAIL_CHARS
	// Never cut a surrogate pair in two.
	if (LOW_SURROGATE.test(text[headEnd] ?? '')) headEnd--
	if (LOW_SURROGATE.test(text[tailStart] ?? '')) tailStart++
	return [text.slice(0, headEnd), text.slice(tailStart)]
}

/** `texts` with each long one cut to its head and tail, numbered in order. */
function bounded(texts: readonly Omit<EvidenceText, 'part'>[]): EvidenceText[] {
	const out: EvidenceText[] = []
	for (const entry of texts) {
		for (const text of boundedParts(entry.text)) out.push({ ...entry, text, part: out.length })
	}
	return out
}

/** The searchable text parts of one record; empty for a record that carries none. */
export function evidenceTexts(record: SessionRecord): EvidenceText[] {
	switch (record.type) {
		case 'tool_completed':
			return typeof record.result === 'string'
				? bounded([
						{
							source: 'tool_completed',
							text: record.result,
							toolName: record.toolName,
							isError: record.isError,
						},
					])
				: []
		case 'message_completed':
			return typeof record.content === 'string'
				? bounded([{ source: 'message_completed', text: record.content }])
				: []
		case 'compaction_shed':
			return bounded(shedTexts(record.messages))
		default:
			return []
	}
}

/** What to look for. Exactly today's evidence-search options. */
export interface EvidenceQuery {
	/** A literal string. An empty query (or none) matches every part. */
	readonly query?: string
	/** One to sixteen literal terms, matched as alternatives. Exclusive with `query`. */
	readonly terms?: readonly string[]
	/** `literal` (the default) matches substrings; `token` matches whole letter/number/underscore tokens. */
	readonly matchMode?: 'literal' | 'token'
	/** Defaults to true. */
	readonly caseSensitive?: boolean
	/**
	 * Ignore accents, the difference between the dotted and dotless i, and how long a run of white
	 * space is, in the query and the text alike. Every part is then checked, without narrowing.
	 * Defaults to false.
	 */
	readonly foldText?: boolean
}

/** Where the first match in a text is, and the excerpt around it (UTF-16 positions). */
export interface EvidenceMatch {
	readonly hit: number
	readonly start: number
	readonly end: number
}

export class EvidenceQueryError extends Error {
	override readonly name = 'EvidenceQueryError'
}

function queryTerms(query: EvidenceQuery): readonly string[] {
	if (query.terms !== undefined && query.query !== undefined) {
		throw new EvidenceQueryError('Supply either a literal query or literal terms, not both.')
	}
	if (query.terms !== undefined) {
		if (query.terms.length === 0 || query.terms.length > 16) {
			throw new EvidenceQueryError('Supply between one and sixteen terms.')
		}
		for (const term of query.terms) {
			if (term.trim().length === 0 || term.length > 256) {
				throw new EvidenceQueryError('Each term is nonblank and at most 256 characters.')
			}
		}
		return [...new Set(query.terms)]
	}
	return [query.query ?? '']
}

const foldLetters = (text: string): string =>
	text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')

const foldEvidence = (text: string): string => foldLetters(text).replace(/\s+/g, ' ')

/** The place in `text` whose folding begins at `at` of the folded text. */
function unfoldedPosition(text: string, at: number): number {
	let length = 0
	let position = 0
	let spaced = false
	for (const letter of text) {
		const space = /\s/.test(letter)
		const size = space ? (spaced ? 0 : 1) : foldLetters(letter).length
		if (length + size > at) break
		length += size
		position += letter.length
		spaced = space
	}
	return position
}

/**
 * The matcher for a query: the first hit in a text and the excerpt a result
 * shows for it (up to 120 characters before the hit, 512 in all, never
 * splitting a surrogate pair), or `undefined` when the text does not match.
 */
export function evidenceMatcher(query: EvidenceQuery): (text: string) => EvidenceMatch | undefined {
	const terms = query.foldText ? queryTerms(query).map(foldEvidence) : queryTerms(query)
	const caseSensitive = query.caseSensitive ?? true
	const single = query.terms === undefined
	let find: (text: string) => number
	if (query.matchMode === 'token') {
		if (!terms.every(isEvidenceToken)) {
			throw new EvidenceQueryError(
				'Token search requires nonempty letter/number/underscore tokens.',
			)
		}
		const match = evidenceTokenMatcher(terms, caseSensitive)
		find = (text) => match(text, 0)?.index ?? -1
	} else if (caseSensitive && single) {
		const needle = terms[0] ?? ''
		find = (text) => text.indexOf(needle)
	} else {
		const expression = new RegExp(
			terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
			caseSensitive ? 'g' : 'giu',
		)
		find = (text) => {
			expression.lastIndex = 0
			return expression.exec(text)?.index ?? -1
		}
	}
	if (query.foldText) {
		const findFolded = find
		find = (text) => {
			const at = findFolded(foldEvidence(text))
			return at <= 0 ? at : unfoldedPosition(text, at)
		}
	}
	return (text) => {
		const hit = find(text)
		if (hit < 0) return undefined
		let start = Math.max(0, hit - 120)
		if (start > 0 && LOW_SURROGATE.test(text[start] ?? '')) start--
		let end = Math.min(text.length, start + 512)
		if (end < text.length && LOW_SURROGATE.test(text[end] ?? '')) end--
		return { hit, start, end }
	}
}

/**
 * Characters that a case-insensitive JavaScript match folds onto an ASCII
 * letter although SQLite's folding may not (U+212A KELVIN SIGN onto `k`,
 * U+017F LONG S onto `s`). A case-insensitive term containing `k` or `s`
 * therefore gets no FTS narrowing, so the narrowing can never drop a hit.
 */
const FOLDS_FROM_NON_ASCII = /[ks]/i
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/

/** Most trigrams one term contributes to the narrowing; a longer term is narrowed by its first ones. */
const MAX_TRIGRAMS_PER_TERM = 24

/**
 * The FTS5 `MATCH` expression that narrows the candidates for a query, or
 * `undefined` when narrowing could drop a hit and every part must be checked.
 *
 * The index keeps no token positions (`detail = none`, a third of what a
 * positional trigram index weighs), so a quoted multi-character string, which
 * is a phrase, cannot be asked of it. A term is asked as the trigrams it is
 * made of instead, each its own one-token string joined by AND: a text that
 * holds the term holds every one of them, so the result is a superset of the
 * literal and token matches, and every candidate is checked against its text
 * anyway. The trigram tokenizer folds ASCII case, so the narrowing is the same
 * for a case-sensitive and a case-insensitive query.
 */
export function ftsMatchExpression(query: EvidenceQuery): string | undefined {
	// The index holds the text as it was written, so a folded query cannot be narrowed by it.
	if (query.foldText) return undefined
	const terms = queryTerms(query)
	const caseSensitive = query.caseSensitive ?? true
	for (const term of terms) {
		if (term.length < 3 || !PRINTABLE_ASCII.test(term)) return undefined
		if (!caseSensitive && FOLDS_FROM_NON_ASCII.test(term)) return undefined
	}
	return terms
		.map((term) => {
			const grams = new Set<string>()
			for (let at = 0; at + 3 <= term.length && grams.size < MAX_TRIGRAMS_PER_TERM; at++) {
				grams.add(term.slice(at, at + 3).toLowerCase())
			}
			return `(${[...grams].map((gram) => `"${gram.replace(/"/g, '""')}"`).join(' AND ')})`
		})
		.join(' OR ')
}
