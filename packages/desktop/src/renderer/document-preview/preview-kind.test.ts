import { describe, expect, it } from 'vitest'
import { hasTableView, previewKindOf } from './preview-kind.js'

describe('what the file pane does with a file', () => {
	it('draws documents from their bytes', () => {
		expect(previewKindOf('a.pdf')).toEqual({ kind: 'document', format: 'pdf' })
		expect(previewKindOf('dir/a.DOCX')).toEqual({ kind: 'document', format: 'docx' })
		expect(previewKindOf('a.xlsx')).toEqual({ kind: 'document', format: 'xlsx' })
		expect(previewKindOf('a.pptx')).toEqual({ kind: 'document', format: 'pptx' })
	})
	it('offers a table beside the text of csv and tsv', () => {
		expect(previewKindOf('a.csv')).toEqual({ kind: 'table' })
		expect(hasTableView('a.tsv')).toBe(true)
		expect(hasTableView('a.pdf')).toBe(false)
	})
	it('leaves everything else alone, old Office files included', () => {
		for (const name of [
			'a.md',
			'a.ts',
			'a.png',
			'a.doc',
			'a.xls',
			'a.ppt',
			'Makefile',
			'a.docx.bak',
		])
			expect(previewKindOf(name)).toBeUndefined()
	})
})
