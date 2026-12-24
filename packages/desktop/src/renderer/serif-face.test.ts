import { describe, expect, it } from 'vitest'
import { serifFaceCovers } from './serif-face.js'

// A project folder can be named with any characters. The name is drawn in the serif face only when
// every character is in that face; one character outside it keeps the whole name in the interface
// face.

describe('serifFaceCovers', () => {
	it('draws plain ASCII names', () => {
		for (const name of ['harbor-api', 'Namzu', 'my_project.v2', 'app 2024', 'a']) {
			expect(serifFaceCovers(name), name).toBe(true)
		}
	})

	it('draws Turkish names, dotted and dotless i included', () => {
		for (const name of ['çağrı-işleme', 'IŞIK', 'İstanbul', 'ığdır', 'ÖĞRENCİ', 'şükrü']) {
			expect(serifFaceCovers(name), name).toBe(true)
		}
	})

	it('keeps a name with a Cyrillic or CJK character in the interface face', () => {
		for (const name of ['проект', 'harbor-проект', '日本語', 'api-中', 'aЖ']) {
			expect(serifFaceCovers(name), name).toBe(false)
		}
	})

	it('keeps a name with an emoji in the interface face', () => {
		for (const name of ['rocket 🚀', '😀', 'a\u{1F680}b']) {
			expect(serifFaceCovers(name), name).toBe(false)
		}
	})

	it('judges a letter and its combining mark as the composed letter', () => {
		// Base letter plus a combining cedilla is the composed letter the face has.
		expect(serifFaceCovers('c\u0327ag\u0306ri')).toBe(true)
		// A joiner the face has no glyph for keeps the name out.
		expect(serifFaceCovers('a\u200Db')).toBe(false)
	})

	it('keeps an empty name, and control characters, out', () => {
		expect(serifFaceCovers('')).toBe(false)
		expect(serifFaceCovers('line\nbreak')).toBe(false)
		expect(serifFaceCovers('tab\there')).toBe(false)
	})
})
