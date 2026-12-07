import { describe, expect, it } from 'vitest'
import { checkPrintPages, printPageHtml } from './document-print-html.js'

const jpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

describe('what a print request may carry', () => {
	it('accepts page pictures with a size and passes the bytes on', () => {
		const out = checkPrintPages([{ bytes: jpeg(), width: 612, height: 792 }])
		expect(out).toEqual([{ bytes: jpeg(), width: 612, height: 792 }])
	})
	it('takes bytes that arrive as an ArrayBuffer', () => {
		const out = checkPrintPages([{ bytes: jpeg().buffer, width: 10, height: 10 }])
		expect(Array.isArray(out)).toBe(true)
	})
	it('refuses nothing to print, too many pages and bytes that are not a JPEG', () => {
		expect(typeof checkPrintPages([])).toBe('string')
		expect(typeof checkPrintPages('x')).toBe('string')
		expect(typeof checkPrintPages(Array.from({ length: 401 }, () => ({})))).toBe('string')
		expect(
			typeof checkPrintPages([{ bytes: new Uint8Array([1, 2, 3, 4]), width: 10, height: 10 }]),
		).toBe('string')
	})
	it('refuses a page without a believable size', () => {
		expect(typeof checkPrintPages([{ bytes: jpeg(), width: 0, height: 10 }])).toBe('string')
		expect(typeof checkPrintPages([{ bytes: jpeg(), width: 'a', height: 10 }])).toBe('string')
		expect(typeof checkPrintPages([{ bytes: jpeg(), width: 10, height: 1e9 }])).toBe('string')
	})
})

describe('the page the print job is made from', () => {
	it('has one picture per sheet, each on its own sheet, with no margins of its own', () => {
		const html = printPageHtml(3)
		expect(html.match(/<img /g)).toHaveLength(3)
		expect(html).toContain('page-3.jpg')
		expect(html).toContain('@page { margin: 0 }')
		expect(html).toContain('break-after: page')
	})
})
