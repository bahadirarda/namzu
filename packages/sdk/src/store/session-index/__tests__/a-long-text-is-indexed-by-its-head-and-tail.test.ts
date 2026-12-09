import { describe, expect, it } from 'vitest'

import type { SessionRecord } from '../../../types/session/records.js'
import {
	EVIDENCE_HEAD_CHARS,
	EVIDENCE_TAIL_CHARS,
	evidenceTexts,
	ftsMatchExpression,
} from '../fts.js'

const completed = (result: string) =>
	({
		type: 'tool_completed',
		toolName: 'lookup',
		isError: false,
		result,
	}) as unknown as SessionRecord

describe('what the evidence index keeps of a long text', () => {
	it('keeps a short text whole and a long one as its head and its tail', () => {
		expect(evidenceTexts(completed('short')).map((t) => t.text)).toEqual(['short'])

		const filler = 'x'.repeat(EVIDENCE_HEAD_CHARS + 50_000)
		const long = `HEAD-${filler}-MIDDLE-${filler}-TAIL`
		const parts = evidenceTexts(completed(long))
		expect(parts.map((t) => t.part)).toEqual([0, 1])
		expect(parts[0]?.text).toBe(long.slice(0, EVIDENCE_HEAD_CHARS))
		expect(parts[1]?.text).toBe(long.slice(-EVIDENCE_TAIL_CHARS))
		expect(parts.every((t) => t.toolName === 'lookup')).toBe(true)
	})

	it('never cuts a surrogate pair', () => {
		const text = `${'a'.repeat(EVIDENCE_HEAD_CHARS - 1)}😀${'b'.repeat(40_000)}😀${'c'.repeat(EVIDENCE_TAIL_CHARS - 1)}`
		for (const part of evidenceTexts(completed(text))) {
			expect(part.text).not.toMatch(/^[\uDC00-\uDFFF]/)
			expect(part.text).not.toMatch(/[\uD800-\uDBFF]$/)
		}
	})

	it('narrows a case-insensitive query on the same trigrams as a case-sensitive one', () => {
		expect(ftsMatchExpression({ query: 'ABC', caseSensitive: false })).toBe(
			ftsMatchExpression({ query: 'abc' }),
		)
	})
})
