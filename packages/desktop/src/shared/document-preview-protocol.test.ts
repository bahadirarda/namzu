import { describe, expect, it } from 'vitest'
import {
	VIEWER_FRAME_SANDBOX,
	VIEWER_POLICY,
	documentFormatOf,
	isOfficeFileOpenedElsewhere,
	readFromViewer,
	signatureMatches,
	sniffDocument,
} from './document-preview-protocol.js'

describe('which files are documents', () => {
	it('names the format from the extension, in any case', () => {
		expect(documentFormatOf('a/Report.DOCX')).toBe('docx')
		expect(documentFormatOf('sheet.xlsx')).toBe('xlsx')
		expect(documentFormatOf('deck.pptx')).toBe('pptx')
		expect(documentFormatOf('x.pdf')).toBe('pdf')
		expect(documentFormatOf('data.tsv')).toBe('csv')
		expect(documentFormatOf('notes.txt')).toBeUndefined()
		expect(documentFormatOf('.docx')).toBeUndefined()
		expect(documentFormatOf('docx')).toBeUndefined()
	})

	it('knows the older Office files that are only opened elsewhere', () => {
		for (const name of ['a.doc', 'a.ppt', 'a.xls', 'a.odt', 'a.rtf'])
			expect(isOfficeFileOpenedElsewhere(name)).toBe(true)
		expect(isOfficeFileOpenedElsewhere('a.docx')).toBe(false)
	})
})

describe('what the first bytes say', () => {
	const zip = Uint8Array.from([0x50, 0x4b, 3, 4, 0])
	const pdf = new TextEncoder().encode('%PDF-1.7\n')
	const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1])
	it('tells a package, a PDF and an old Office file apart', () => {
		expect(sniffDocument(zip)).toBe('zip')
		expect(sniffDocument(pdf)).toBe('pdf')
		expect(sniffDocument(ole)).toBe('ole')
		expect(sniffDocument(new TextEncoder().encode('a,b\n1,2'))).toBe('unknown')
		expect(sniffDocument(new Uint8Array())).toBe('unknown')
	})
	it('accepts a name only when the bytes agree with it', () => {
		expect(signatureMatches('docx', 'zip')).toBe(true)
		expect(signatureMatches('docx', 'pdf')).toBe(false)
		expect(signatureMatches('pdf', 'zip')).toBe(false)
		expect(signatureMatches('pdf', 'pdf')).toBe(true)
		expect(signatureMatches('xlsx', 'ole')).toBe(false)
		expect(signatureMatches('csv', 'unknown')).toBe(true)
		expect(signatureMatches('csv', 'zip')).toBe(false)
	})
})

describe('the page the documents are drawn in', () => {
	it('Owner decision: no allow-same-origin, and nothing else, on the frame', () => {
		expect(VIEWER_FRAME_SANDBOX).toBe('allow-scripts')
	})
	it('may fetch nothing and embed nothing', () => {
		const directive = (name: string) =>
			VIEWER_POLICY.split(';')
				.map((part) => part.trim())
				.find((part) => part.startsWith(`${name} `))
		expect(directive('default-src')).toBe("default-src 'none'")
		expect(directive('connect-src')).toBe("connect-src 'none'")
		expect(directive('frame-src')).toBe("frame-src 'none'")
		expect(directive('object-src')).toBe("object-src 'none'")
		expect(directive('img-src')).toBe('img-src data: blob:')
		expect(VIEWER_POLICY).not.toContain("'unsafe-eval'")
		expect(VIEWER_POLICY).not.toMatch(/https?:/)
	})
})

describe('what the page may send back', () => {
	it('reads the three messages and nothing else', () => {
		expect(readFromViewer({ type: 'ready' })).toEqual({ type: 'ready' })
		expect(readFromViewer({ type: 'shown', summary: '2 pages' })).toEqual({
			type: 'shown',
			summary: '2 pages',
		})
		expect(readFromViewer({ type: 'failed', reason: 'x' })).toEqual({ type: 'failed', reason: 'x' })
		expect(readFromViewer({ type: 'eval', code: '1' })).toBeUndefined()
		expect(readFromViewer('ready')).toBeUndefined()
		expect(readFromViewer(null)).toBeUndefined()
	})
	it('cuts long text', () => {
		const long = 'x'.repeat(5000)
		expect(
			(readFromViewer({ type: 'failed', reason: long }) as { reason: string }).reason,
		).toHaveLength(300)
	})
})

describe('the print message from the viewer page', () => {
	const page = { bytes: new ArrayBuffer(8), width: 612, height: 792 }
	it('passes pages with a size', () => {
		expect(readFromViewer({ type: 'print', pages: [page] })).toEqual({
			type: 'print',
			pages: [page],
		})
	})
	it('drops a message that is not a list of sized pictures', () => {
		expect(readFromViewer({ type: 'print', pages: 'x' })).toBeUndefined()
		expect(
			readFromViewer({ type: 'print', pages: [{ bytes: 'x', width: 1, height: 1 }] }),
		).toBeUndefined()
		expect(readFromViewer({ type: 'print', pages: [{ ...page, width: -1 }] })).toBeUndefined()
		expect(
			readFromViewer({ type: 'print', pages: Array.from({ length: 401 }, () => page) }),
		).toBeUndefined()
	})
})
