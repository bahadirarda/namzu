import { DOMParser } from '@xmldom/xmldom'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { makePptx, makeXlsx } from './__fixtures__/make-documents.js'
import { readPptx } from './pptx-reader.js'
import { MAX_COLUMNS, MAX_ROWS, columnLabel, delimiterFor, parseDelimited } from './table-model.js'
import { cellRef, readXlsx } from './xlsx-reader.js'
import type { XmlParser } from './xml.js'
import { MAX_ENTRIES, ViewerRefusal, openZip, resolvePart } from './zip.js'

const parse: XmlParser = (text) =>
	new DOMParser().parseFromString(text, 'text/xml') as unknown as Document

describe('the spreadsheet reader', () => {
	it('reads sheets, shared, rich and inline strings, numbers and dates', async () => {
		const book = await readXlsx(await makeXlsx(), parse)
		expect(book.sheets.map((sheet) => sheet.name)).toEqual(['Sales', 'Notes'])
		const sales = book.sheets[0]
		expect(sales?.rows[0]).toEqual(['Region', 'Total', 'Date', 'Double'])
		expect(sales?.rows[1]).toEqual(['North', '120', '2024-01-01', '240'])
		// A rich string is one cell; a float shows without binary noise; a time of day is kept.
		expect(sales?.rows[2]).toEqual(['South', '98.5', '2024-02-01', '197'])
		expect(sales?.rows[3]).toEqual(['East', '0.1', '2024-03-01 12:00', '25.6%'])
		expect(book.sheets[1]?.rows[1]).toEqual(['Second sheet content'])
		expect(sales?.rowCount).toBe(4)
		expect(sales?.columnCount).toBe(4)
	})

	it('cuts a sheet to 1,000 rows and 50 columns and says how big it really is', async () => {
		const rows = Array.from({ length: 1200 }, (_, row) => {
			const cells = Array.from(
				{ length: 60 },
				(_, col) =>
					`<c r="${columnLabel(col)}${row + 1}" t="inlineStr"><is><t>${row}-${col}</t></is></c>`,
			).join('')
			return `<row r="${row + 1}">${cells}</row>`
		}).join('')
		const zip = new JSZip()
		zip.file(
			'xl/workbook.xml',
			'<workbook xmlns:r="x"><sheets><sheet name="Big" r:id="rId1"/></sheets></workbook>',
		)
		zip.file(
			'xl/_rels/workbook.xml.rels',
			'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
		)
		zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${rows}</sheetData></worksheet>`)
		const book = await readXlsx(await zip.generateAsync({ type: 'uint8array' }), parse)
		const sheet = book.sheets[0]
		expect(sheet?.rows).toHaveLength(MAX_ROWS)
		expect(sheet?.rows[0]).toHaveLength(MAX_COLUMNS)
		expect(sheet?.rowCount).toBe(1200)
		expect(sheet?.columnCount).toBe(60)
		expect(sheet?.rows[999]?.[49]).toBe('999-49')
	})

	it('refuses a part that unpacks far larger than the package is', async () => {
		const zip = new JSZip()
		zip.file(
			'xl/workbook.xml',
			'<workbook xmlns:r="x"><sheets><sheet name="B" r:id="rId1"/></sheets></workbook>',
		)
		zip.file(
			'xl/_rels/workbook.xml.rels',
			'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
		)
		zip.file('xl/worksheets/sheet1.xml', new Uint8Array(21 * 1024 * 1024))
		const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
		expect(bytes.length).toBeLessThan(200_000)
		await expect(readXlsx(bytes, parse)).rejects.toBeInstanceOf(ViewerRefusal)
	})

	it('refuses a package with too many entries', async () => {
		const zip = new JSZip()
		for (let index = 0; index <= MAX_ENTRIES; index += 1) zip.file(`f${index}.txt`, 'x')
		await expect(openZip(await zip.generateAsync({ type: 'uint8array' }))).rejects.toBeInstanceOf(
			ViewerRefusal,
		)
	})

	it('says plainly when it is not a spreadsheet or not a package', async () => {
		const zip = new JSZip()
		zip.file('hello.txt', 'x')
		await expect(readXlsx(await zip.generateAsync({ type: 'uint8array' }), parse)).rejects.toThrow(
			'not a spreadsheet',
		)
		await expect(readXlsx(new TextEncoder().encode('not a zip'), parse)).rejects.toThrow('damaged')
	})

	it('reads cell references', () => {
		expect(cellRef('A1')).toEqual({ column: 0, row: 0 })
		expect(cellRef('AA10')).toEqual({ column: 26, row: 9 })
		expect(cellRef('nope')).toBeUndefined()
	})
})

describe('the presentation reader', () => {
	it('reads slides in the order the file lists them, with text, sizes and bullets', async () => {
		const deck = await readPptx(await makePptx(), parse)
		expect(deck.width).toBe(9144000)
		expect(deck.slides).toHaveLength(3)
		const first = deck.slides[0]?.items.find((item) => item.kind === 'text')
		expect(first).toMatchObject({ kind: 'text', title: true })
		if (first?.kind === 'text') {
			expect(first.paragraphs[0]?.runs[0]).toMatchObject({
				text: 'Launch plan',
				size: 44,
				bold: true,
			})
			expect(first.paragraphs[0]?.align).toBe('center')
		}
		const bullets = deck.slides[1]?.items.filter((item) => item.kind === 'text')[1]
		if (bullets?.kind === 'text') {
			expect(bullets.paragraphs.map((p) => p.runs[0]?.text)).toEqual([
				'Faster start',
				'Cleaner files',
				'Better previews',
			])
			expect(bullets.paragraphs[0]?.bullet).toBe('•')
		}
	})

	it('resolves a picture to data held in the file', async () => {
		const deck = await readPptx(await makePptx(), parse)
		const picture = deck.slides[2]?.items.find((item) => item.kind === 'picture')
		expect(picture).toMatchObject({ kind: 'picture', alt: 'An orange banner' })
		if (picture?.kind === 'picture')
			expect(picture.src.startsWith('data:image/png;base64,')).toBe(true)
	})

	it('tolerates a missing relationship, a missing layout and a missing picture', async () => {
		const zip = await JSZip.loadAsync(await makePptx())
		zip.remove('ppt/slides/_rels/slide3.xml.rels')
		zip.remove('ppt/media/image1.png')
		const deck = await readPptx(await zip.generateAsync({ type: 'uint8array' }), parse)
		expect(deck.slides).toHaveLength(3)
		expect(deck.slides[2]?.items.some((item) => item.kind === 'picture')).toBe(false)
	})

	it('draws nothing that leaves the file: an external picture is not read', async () => {
		const zip = await JSZip.loadAsync(await makePptx())
		zip.file(
			'ppt/slides/_rels/slide3.xml.rels',
			'<Relationships><Relationship Id="rId2" Type="image" Target="http://example.invalid/x.png" TargetMode="External"/></Relationships>',
		)
		const deck = await readPptx(await zip.generateAsync({ type: 'uint8array' }), parse)
		expect(deck.slides[2]?.items.some((item) => item.kind === 'picture')).toBe(false)
	})

	it('says plainly when it is not a presentation', async () => {
		const zip = new JSZip()
		zip.file('a.txt', 'x')
		await expect(readPptx(await zip.generateAsync({ type: 'uint8array' }), parse)).rejects.toThrow(
			'not a presentation',
		)
	})
})

describe('delimited text', () => {
	it('reads quotes, doubled quotes, embedded line breaks and both line endings', () => {
		const sheet = parseDelimited('a,b\r\n"x, y","say ""hi"""\n"two\nlines",3\n', ',')
		expect(sheet.rows).toEqual([
			['a', 'b'],
			['x, y', 'say "hi"'],
			['two\nlines', '3'],
		])
		expect(sheet.rowCount).toBe(3)
	})
	it('cuts at the limits and reports the real size', () => {
		const text = Array.from({ length: 1500 }, () =>
			Array.from({ length: 70 }, (_, n) => n).join(','),
		).join('\n')
		const sheet = parseDelimited(text, ',')
		expect(sheet.rows).toHaveLength(MAX_ROWS)
		expect(sheet.rows[0]).toHaveLength(MAX_COLUMNS)
		expect(sheet.rowCount).toBe(1500)
		expect(sheet.columnCount).toBe(70)
	})
	it('chooses the delimiter from the name, then from the first line', () => {
		expect(delimiterFor('a.tsv', 'a,b')).toBe('\t')
		expect(delimiterFor('a.csv', 'a;b;c\n1;2;3')).toBe(';')
		expect(delimiterFor('a.csv', 'a,b,c')).toBe(',')
		expect(delimiterFor('a.csv', 'a\tb\tc')).toBe('\t')
	})
	it('labels columns like a spreadsheet', () => {
		expect([0, 25, 26, 27, 701, 702].map(columnLabel)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
	})
})

describe('package paths', () => {
	it('resolves a relationship target against its folder', () => {
		expect(resolvePart('ppt/slides', '../media/a.png')).toBe('ppt/media/a.png')
		expect(resolvePart('xl', 'worksheets/sheet1.xml')).toBe('xl/worksheets/sheet1.xml')
		expect(resolvePart('xl', '/xl/sharedStrings.xml')).toBe('xl/sharedStrings.xml')
		expect(resolvePart('a', '../../../../x')).toBe('x')
	})
})
