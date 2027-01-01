import { describe, expect, it } from 'vitest'
import {
	formatReferenceDraft,
	lineReference,
	quoteReference,
	readReferenceDraft,
	referenceLabel,
	withReference,
} from './line-reference.js'

describe('line references', () => {
	it('normalises a reverse selection and caps 21 lines at 20 with a marker', () => {
		const lines = Array.from({ length: 22 }, (_, i) => `line ${i + 1}`)
		const reference = lineReference('a.txt', lines.join('\r\n'), { start: 22, end: 2 })
		expect(reference).toEqual({
			path: 'a.txt',
			start: 2,
			end: 22,
			excerpt: [...lines.slice(1, 21), '… (selection truncated)'].join('\n'),
		})
	})

	it('records the diff side and rejects a selection that crosses sides', () => {
		const comparison = { comparison: 'commit abc123', edit: 0 }
		const range = { start: 1, end: 1, side: 'deletions' } as const
		const reference = lineReference('a.txt', 'old content', range, comparison)
		expect(reference).toMatchObject({ side: 'old', excerpt: 'old content', ...comparison })
		expect(
			lineReference('a.txt', 'old content', { ...range, endSide: 'additions' }, comparison),
		).toBeUndefined()
	})

	it('round-trips the draft and leaves its excerpts fenced in the prompt', () => {
		const file = { path: 'ç:日本.txt', start: 1, end: 2, excerpt: '```\ntext' }
		const diff = {
			path: 'a.txt',
			start: 3,
			end: 3,
			excerpt: 'new text',
			side: 'new' as const,
			comparison: 'conversation reply 0',
			edit: 0,
		}
		const stored = formatReferenceDraft('Please review.', [file, diff])
		expect(stored).toContain('ç:日本.txt:1-2\n````\n```\ntext\n````')
		expect(stored).toContain('a.txt:3-3\n```\nnew text\n```')
		expect(readReferenceDraft(stored)).toEqual({ text: 'Please review.', references: [file, diff] })
		expect(readReferenceDraft('ordinary text\n\n```\ncode\n```')).toEqual({
			text: 'ordinary text\n\n```\ncode\n```',
			references: [],
		})
		expect(referenceLabel(diff)).toBe('a.txt:3-3 (new)')
	})
})

describe('what is added to a message', () => {
	const lines = { path: 'a.txt', start: 1, end: 1, excerpt: 'one' }
	const quote = quoteReference('a passage')

	it('goes behind the words, and once however often it is added', () => {
		const first = withReference('Please look.', lines) ?? ''
		const second = withReference(first, quote) ?? ''
		const again = withReference(second, lines) ?? ''
		expect(readReferenceDraft(again)).toEqual({ text: 'Please look.', references: [quote, lines] })
	})

	it('does not take the place of the same lines or passage with a comment', () => {
		for (const [plain, commented] of [
			[lines, { ...lines, note: 'why one?' }],
			[quote, { ...quote, note: 'why this?', nth: 1 }],
		] as const)
			expect(withReference(formatReferenceDraft('Words.', [commented]), plain)).toBeUndefined()
	})
})
