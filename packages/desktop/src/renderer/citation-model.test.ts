import type { Citation } from '@namzu/sdk'
import { expect, it } from 'vitest'
import { copyWithCitations, replySources, safeSourceUrl, sourcePills } from './citation-model.js'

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

it('folds sources of one site into "site +n" and keeps a document passage on its own pill', () => {
	const pills = sourcePills(
		replySources([
			web('https://example.org/a', 'A'),
			web('https://example.org/b', 'B'),
			web('https://example.org/c', 'C'),
			web('https://other.test/z', 'Z'),
			page('lease.pdf', 3, 4),
		]),
	)
	expect(pills.map((p) => p.label)).toEqual([
		'example.org +2',
		'other.test',
		'lease.pdf, pages 3-4',
	])
	expect(pills[0]?.sources).toHaveLength(3)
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
