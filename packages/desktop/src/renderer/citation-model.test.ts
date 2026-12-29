import type { Citation } from '@namzu/sdk'
import { expect, it } from 'vitest'
import {
	citationMarks,
	copyWithCitations,
	replySources,
	safeSourceUrl,
	shownReplyText,
	sourcePills,
} from './citation-model.js'

const web = (url: string, title?: string, citedText = 'passage'): Citation => ({
	citedText,
	documentIndex: 0,
	sourceKind: 'web',
	url,
	...(title ? { title } : {}),
	location: { kind: 'web' },
})
const page = (name: string | undefined, start: number, end = start): Citation => ({
	citedText: 'the term is five years',
	documentIndex: 0,
	...(name ? { documentTitle: name } : {}),
	location: { kind: 'page', start, end },
})

it('numbers sources by first appearance, links first, and drops repeats', () => {
	const sources = replySources([
		page('lease.pdf', 3),
		web('https://www.example.org/a', 'First'),
		web('https://other.test/b', 'Second'),
		web('https://www.example.org/a', 'First'),
		page('lease.pdf', 3),
	])
	expect(sources.map((s) => [s.number, s.title])).toEqual([
		[1, 'First'],
		[2, 'Second'],
		[3, 'lease.pdf'],
	])
	expect(sources[0]?.host).toBe('example.org')
})

it('names a web source by its site when the provider gave no title', () => {
	expect(replySources([web('https://docs.example.org/x')])[0]?.title).toBe('docs.example.org')
})

it('refuses an address that is not plain http or https', () => {
	expect(safeSourceUrl('javascript:alert(1)')).toBeUndefined()
	expect(safeSourceUrl('https://user:pw@example.org/')).toBeUndefined()
	expect(safeSourceUrl('https://example.org/a\nb')).toBeUndefined()
	expect(safeSourceUrl('https://example.org/a')).toBe('https://example.org/a')
	expect(replySources([web('file:///etc/passwd', 'x')])).toEqual([])
})

it('gives one or two sources at a place a pill each, and more one pill that counts the rest', () => {
	const sources = replySources([
		web('https://example.org/a', 'A'),
		web('https://example.org/b', 'B'),
		web('https://other.test/z', 'Z'),
		page('lease.pdf', 3, 4),
	])
	expect(sourcePills(sources.slice(0, 2)).map((pill) => pill.label)).toEqual([
		'example.org',
		'example.org',
	])
	expect(sourcePills(sources.slice(2)).map((pill) => pill.label)).toEqual([
		'other.test',
		'lease.pdf, pages 3-4',
	])
	const [grouped, ...others] = sourcePills(sources)
	expect(others).toEqual([])
	expect(grouped?.label).toBe('example.org +3')
	expect(grouped?.sources).toHaveLength(4)
})

it('marks each passage with the numbers of the pages it rests on, a page once a place', () => {
	const at = (citation: Citation, answerOffset: number) => ({ ...citation, answerOffset })
	expect(
		citationMarks([
			at(web('https://other.test/b'), 40),
			at(web('https://example.org/a'), 6),
			at(web('https://example.org/a', undefined, 'again'), 6),
			at(web('https://other.test/b'), 6),
			web('https://example.org/c'),
		]),
	).toEqual([
		{ at: 6, numbers: [2, 1] },
		{ at: 40, numbers: [1] },
	])
	expect(citationMarks([web('https://example.org/a')])).toEqual([])
})

it('a document with no name is called by its position', () => {
	expect(replySources([page(undefined, 1)])[0]?.title).toBe('Document 1')
})

it('copies the reply with a Sources list: links for pages, plain names without an address', () => {
	const text = copyWithCitations('It opens at nine.', [
		web('https://example.org/park', 'Park [hours]'),
		page('lease.pdf', 3),
	])
	expect(text).toBe(
		'It opens at nine.\n\n## Sources\n\n1. [Park \\[hours\\]](https://example.org/park)\n2. lease.pdf, page 3\n',
	)
})

it('copies the reply unchanged when there is nothing to cite', () => {
	expect(copyWithCitations('Plain.', undefined)).toBe('Plain.')
	expect(copyWithCitations('Plain.', [])).toBe('Plain.')
})

it('leaves a closing list of the cited addresses out of what is shown and copied with sources', () => {
	const cited = [web('https://example.org/a', 'A'), web('https://other.test/b', 'B')]
	const written = 'Two things.\n\nSources:\n- https://example.org/a\n- https://other.test/b'
	expect(shownReplyText(written, cited)).toBe('Two things.')
	expect(shownReplyText(written, undefined)).toBe(written)
	expect(copyWithCitations(written, cited)).toBe(
		'Two things.\n\n## Sources\n\n1. [A](https://example.org/a)\n2. [B](https://other.test/b)\n',
	)
})
