import { describe, expect, it } from 'vitest'

import { createHostOutputDecoder, decodeHostOutput } from '../host-output.js'

const TURKISH = 'şığİöçü'

/** Bytes of `text` in one Windows single-byte page, through the WHATWG table in reverse. */
function encode(text: string, page: 'windows-1254' | 'cp857'): Buffer {
	const bytes: number[] = []
	const table =
		page === 'windows-1254'
			? Array.from({ length: 128 }, (_, i) =>
					new TextDecoder('windows-1254').decode(Buffer.from([0x80 + i])),
				)
			: Array.from(
					'\xc7\xfc\xe9\xe2\xe4\xe0\xe5\xe7\xea\xeb\xe8\xef\xee\u0131\xc4\xc5\xc9\xe6\xc6\xf4\xf6\xf2\xfb\xf9\u0130\xd6\xdc\xf8\xa3\xd8\u015e\u015f\xe1\xed\xf3\xfa\xf1\xd1\u011e\u011f',
				)
	for (const ch of text) {
		const code = ch.charCodeAt(0)
		if (code < 0x80) bytes.push(code)
		else {
			const at = table.indexOf(ch)
			if (at < 0) throw new Error(`no ${page} byte for ${ch}`)
			bytes.push(0x80 + at)
		}
	}
	return Buffer.from(bytes)
}

describe('the host output decoder on a Turkish Windows install', () => {
	const win = { platform: 'win32' as const, codePage: 857, ansiCodePage: 1254 }

	it('loses the dotless i when only the console page is known (the bug)', () => {
		const bytes = Buffer.concat([Buffer.from('Python bulunamad'), Buffer.from([0xfd])])
		// 0xFD is the dotless i in 1254 and a superscript two in 857.
		expect(
			decodeHostOutput(bytes, { platform: 'win32', codePage: 857, ansiCodePage: undefined }),
		).toBe('Python bulunamad\u00b2')
	})

	it('reads what the Store Python stub writes (ANSI 1254) with the ANSI page', () => {
		const bytes = Buffer.concat([Buffer.from('Python bulunamad'), Buffer.from([0xfd])])
		expect(decodeHostOutput(bytes, win)).toBe('Python bulunamadı')
		expect(decodeHostOutput(encode(TURKISH, 'windows-1254'), win)).toBe(TURKISH)
	})

	it('still reads console output (OEM 857) with the OEM page', () => {
		expect(decodeHostOutput(encode(TURKISH, 'cp857'), win)).toBe(TURKISH)
	})

	it('keeps a drawn table on the OEM page', () => {
		const bytes = Buffer.from([0xda, 0xc4, 0xc4, 0xbf, 0x0a])
		expect(decodeHostOutput(bytes, win)).toContain('\u2500\u2500')
	})

	it('reads UTF-8 as UTF-8, with a character split across chunks', () => {
		const bytes = Buffer.from(TURKISH)
		const decoder = createHostOutputDecoder(win)
		const text =
			decoder.write(bytes.subarray(0, 3)) + decoder.write(bytes.subarray(3)) + decoder.end()
		expect(text).toBe(TURKISH)
	})

	it('keeps its choice for the rest of the stream, across chunks', () => {
		const bytes = encode(`${TURKISH} ${TURKISH}`, 'windows-1254')
		const decoder = createHostOutputDecoder(win)
		const text =
			decoder.write(bytes.subarray(0, 5)) + decoder.write(bytes.subarray(5)) + decoder.end()
		expect(text).toBe(`${TURKISH} ${TURKISH}`)
	})
})
