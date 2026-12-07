import { describe, expect, it } from 'vitest'
import { fileFormat, fileFormatLabel, fileKind, splitFileName } from './file-kind.js'

describe('fileKind', () => {
	it.each([
		['data/out.json', 'json'],
		['src\\app.TS', 'code'],
		['notes.md', 'text'],
		['table.csv', 'table'],
		['sheet.xlsx', 'table'],
		['shot.PNG', 'image'],
		['paper.pdf', 'document'],
		['deck.pptx', 'slides'],
		['page.html', 'web'],
		['bundle.tar', 'archive'],
		['clip.mp4', 'video'],
		['song.mp3', 'audio'],
		['Makefile', 'other'],
		['dir.d/Makefile', 'other'],
		['.gitignore', 'other'],
		['x.unknown', 'other'],
	])('%s is %s', (path, kind) => {
		expect(fileKind(path)).toBe(kind)
	})
})

describe('the office formats', () => {
	it('tells a PDF from a Word file, a sheet and a deck', () => {
		expect(fileFormat('a.pdf')).toBe('pdf')
		expect(fileFormat('a.DOCX')).toBe('word')
		expect(fileFormat('a.xlsx')).toBe('excel')
		expect(fileFormat('a.pptx')).toBe('powerpoint')
		expect(fileFormat('a.csv')).toBe('csv')
		expect(fileFormat('a.zip')).toBeUndefined()
	})
	it('writes the format so the type never rests on colour alone', () => {
		expect(fileFormatLabel('report.pdf')).toBe('PDF')
		expect(fileFormatLabel('sheet.XLSX')).toBe('XLSX')
		expect(fileFormatLabel('bundle.zip')).toBe('ZIP')
		expect(fileFormatLabel('Makefile')).toBeUndefined()
		expect(fileFormatLabel('x.unknown')).toBeUndefined()
	})
	it('keeps the extension when a long name is cut', () => {
		expect(splitFileName('quarterly-report-final.docx')).toEqual({
			stem: 'quarterly-report-final',
			ending: '.docx',
		})
		expect(splitFileName('Makefile')).toEqual({ stem: 'Makefile', ending: '' })
		expect(splitFileName('.gitignore')).toEqual({ stem: '.gitignore', ending: '' })
	})
})
