import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { makePptx, makeXlsx } from './__fixtures__/make-documents.js'
import { readPptx } from './pptx-reader.js'
import { cutNote } from './sheet-data.js'
import {
	MAX_COLUMNS,
	MAX_ROWS,
	columnLabel,
	delimiterFor,
	parseDelimited,
	toBook,
} from './table-model.js'
import { cellRef, readXlsx } from './xlsx-reader.js'
import type { XmlParser } from './xml.js'
import { MAX_ENTRIES, ViewerRefusal, openZip, resolvePart } from './zip.js'

const parse: XmlParser = (text) =>
	new DOMParser().parseFromString(text, 'text/xml') as unknown as Document

const sheetFile = (name: string) =>
	new Uint8Array(
		readFileSync(fileURLToPath(new URL(`./__fixtures__/sheets/${name}`, import.meta.url))),
	)

/** Rewrites the uncompressed size a package's central directory declares for one entry. */
function declareUncompressedSize(bytes: Uint8Array, name: string, size: number): void {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const wanted = new TextEncoder().encode(name)
	for (let at = 0; at + 46 <= bytes.length; at += 1) {
		if (view.getUint32(at, true) !== 0x02014b50) continue
		const nameLength = view.getUint16(at + 28, true)
		const found = bytes.subarray(at + 46, at + 46 + nameLength)
		if (found.length === wanted.length && found.every((byte, i) => byte === wanted[i])) {
			view.setUint32(at + 24, size, true)
			return
		}
	}
	throw new Error(`no central directory entry for ${name}`)
}

/** A one-sheet workbook whose sheet XML is the text given. */
async function oneSheet(sheetXml: string, extra: Record<string, string> = {}): Promise<Uint8Array> {
	const zip = new JSZip()
	const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
	const ct = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
	zip.file(
		'[Content_Types].xml',
		`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${ct}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${ct}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${ct}.styles+xml"/></Types>`,
	)
	zip.file(
		'_rels/.rels',
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
	)
	zip.file(
		'xl/workbook.xml',
		`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="Big" sheetId="1" r:id="rId1"/></sheets></workbook>`,
	)
	zip.file(
		'xl/_rels/workbook.xml.rels',
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
	)
	zip.file('xl/worksheets/sheet1.xml', sheetXml)
	zip.file(
		'xl/styles.xml',
		'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="1"><xf fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>',
	)
	for (const [path, text] of Object.entries(extra)) zip.file(path, text)
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

describe('the spreadsheet reader', () => {
	it('reads sheets, shared, rich and inline strings, numbers, formulas and number formats', async () => {
		const { workbook } = await readXlsx(await makeXlsx(), parse)
		const names = workbook.sheetOrder.map((id) => workbook.sheets[id]?.name)
		expect(names).toEqual(['Sales', 'Notes'])
		const sales = workbook.sheets[workbook.sheetOrder[0] as string]
		expect(sales?.cellData[0]?.[0]).toMatchObject({ v: 'Region', t: 1 })
		expect(sales?.cellData[1]?.[1]).toMatchObject({ v: 120, t: 2 })
		// A rich string is one cell; a formula keeps its text and the result the file stored.
		expect(sales?.cellData[2]?.[0]).toMatchObject({ v: 'South' })
		expect(sales?.cellData[1]?.[3]).toMatchObject({ f: '=B2*2', v: 240 })
		// A date stays its number with the file's own format, so the grid shows it the way the file does.
		const date = sales?.cellData[1]?.[2]
		expect(date?.v).toBe(45292)
		expect(workbook.styles[date?.s as string]?.n?.pattern).toMatch(/y/i)
		expect(workbook.sheets[workbook.sheetOrder[1] as string]?.cellData[1]?.[0]?.v).toBe(
			'Second sheet content',
		)
	})

	it('reads a workbook that puts a prefix on every element', async () => {
		const { workbook } = await readXlsx(sheetFile('f1-prefixed.xlsx'), parse)
		const sheet = workbook.sheets[workbook.sheetOrder[0] as string]
		expect(sheet?.name).toBe('Satışlar')
		expect(sheet?.cellData[0]?.[0]?.v).toBe('Ürün')
		expect(sheet?.cellData[1]?.[3]).toMatchObject({ f: '=B2*C2', v: 37.5 })
		// The style table is read through the prefix too: column C is currency with a border.
		expect(workbook.styles[sheet?.cellData[1]?.[2]?.s as string]?.n?.pattern).toContain('₺')
		expect(sheet?.columnData[0]?.w).toBeGreaterThan(100)
	})

	it("carries the workbook's own styles, merges, widths and frozen header", async () => {
		const { workbook } = await readXlsx(sheetFile('f3-styled.xlsx'), parse)
		expect(workbook.sheetOrder).toHaveLength(6)
		const first = workbook.sheets[workbook.sheetOrder[0] as string]
		// Full names, even past the length a spreadsheet app allows ('&' stays an ampersand).
		expect(workbook.sheets[workbook.sheetOrder[4] as string]?.name).toBe('Transferler & Mahsuplar')
		expect(first?.mergeData).toEqual([{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 4 }])
		expect(first?.freeze).toEqual({ xSplit: 0, ySplit: 1, startRow: 1, startColumn: 0 })
		expect(first?.columnData[0]?.w).toBe(108)
		const title = workbook.styles[first?.cellData[0]?.[0]?.s as string]
		expect(title).toMatchObject({
			bg: { rgb: '#1F4E78' },
			cl: { rgb: '#FFFFFF' },
			bl: 1,
			fs: 14,
			ht: 2,
		})
		// A styled cell with no value still carries its fill, so a merged banner is painted whole.
		expect(first?.cellData[0]?.[3]?.s).toBeDefined()
		const money = workbook.styles[first?.cellData[2]?.[2]?.s as string]
		expect(money?.bd?.b).toEqual({ s: 7, cl: { rgb: '#FF0000' } })
		expect(money?.bd?.l).toEqual({ s: 1, cl: { rgb: '#000000' } })
		expect(workbook.styles[first?.cellData[2]?.[1]?.s as string]?.n?.pattern).toBe('dd.mm.yyyy')
		const note = workbook.styles[first?.cellData[2]?.[3]?.s as string]
		expect(note).toMatchObject({ it: 1, cl: { rgb: '#C00000' }, bg: { rgb: '#FFF2CC' } })
	})

	it('keeps formulas that carry no stored result, so the grid can compute them', async () => {
		const { workbook } = await readXlsx(sheetFile('f4b-formulas-nocache.xlsx'), parse)
		const sheet = workbook.sheets[workbook.sheetOrder[1] as string]
		const cells = Object.values(sheet?.cellData ?? {}).map((row) => row[0])
		expect(cells).toHaveLength(12)
		expect(cells.every((cell) => cell?.f?.startsWith('=') && cell.v === undefined)).toBe(true)
		// Function names written for newer apps lose the marker the file adds to them.
		expect(cells[10]?.f).toBe('=CONCAT(Veri!A2,"-",Veri!C2)')
		expect(cells[11]?.f).toBe('=XLOOKUP("Ayşe",Veri!A2:A4,Veri!B2:B4)')
	})

	it('resolves theme colours with their tint, and lets a dark page keep its own text colour', async () => {
		const styles =
			'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/></font><font><color rgb="FF000000"/></font></fonts>' +
			'<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
			'<fill><patternFill patternType="solid"><fgColor theme="4" tint="0.5"/></patternFill></fill></fills>' +
			'<borders count="1"><border/></borders><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0"/>' +
			'<xf fontId="1" fillId="2" borderId="0"/></cellXfs></styleSheet>'
		const theme =
			'<a:theme xmlns:a="x"><a:themeElements><a:clrScheme name="t"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme></a:themeElements></a:theme>'
		const bytes = await oneSheet(
			'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" s="1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>',
			{ 'xl/styles.xml': styles, 'xl/theme/theme1.xml': theme },
		)
		const light = await readXlsx(bytes, parse)
		const lightStyle =
			light.workbook.styles[light.workbook.sheets['sheet-0']?.cellData[0]?.[0]?.s as string]
		// Accent 1 lightened by half: the shade the app calls "lighter 50%".
		expect(lightStyle?.bg?.rgb).toBe('#A2B8E2')
		expect(lightStyle?.cl).toEqual({ rgb: '#000000' })
		const dark = await readXlsx(bytes, parse, { dark: true })
		const darkStyle =
			dark.workbook.styles[dark.workbook.sheets['sheet-0']?.cellData[0]?.[0]?.s as string]
		expect(darkStyle?.cl).toBeUndefined()
		expect(darkStyle?.bg?.rgb).toBe('#A2B8E2')
	})

	it('cuts a sheet to the grid limits and says how big it really is', async () => {
		// The cut depends on how many rows and columns the sheet declares, not on how full they are:
		// one cell per row, with the first row three wide, proves it with a third of the cells.
		const rows = Array.from({ length: MAX_ROWS + 50 }, (_, row) => {
			const width = row === 0 ? 3 : 1
			const cells = Array.from(
				{ length: width },
				(_, col) => `<c r="${columnLabel(col)}${row + 1}"><v>${row * 3 + col}</v></c>`,
			).join('')
			return `<row r="${row + 1}">${cells}</row>`
		}).join('')
		const book = await readXlsx(
			await oneSheet(
				`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
			),
			parse,
		)
		const sheet = book.workbook.sheets['sheet-0']
		expect(Object.keys(sheet?.cellData ?? {})).toHaveLength(MAX_ROWS)
		expect(book.cuts[0]).toMatchObject({ rows: MAX_ROWS + 50, columns: 3, cut: true })
		expect(cutNote(book.cuts)).toContain('50,050 rows')
		const wide = Array.from(
			{ length: MAX_COLUMNS + 20 },
			(_, col) => `<c r="${columnLabel(col)}1"><v>${col}</v></c>`,
		).join('')
		const cut = await readXlsx(
			await oneSheet(
				`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${wide}</row></sheetData></worksheet>`,
			),
			parse,
		)
		expect(Object.keys(cut.workbook.sheets['sheet-0']?.cellData[0] ?? {})).toHaveLength(MAX_COLUMNS)
		expect(cut.cuts[0]?.cut).toBe(true)
	})

	it('refuses a part that unpacks far larger than the package is', async () => {
		// The reader judges a part by the size its header declares, before it
		// unpacks anything. So the fixture only has to declare a huge size: a
		// small part whose central-directory header is rewritten, instead of
		// deflating tens of megabytes just to throw them away.
		const bytes = await oneSheet('<worksheet/>', { 'xl/big.bin': '\0'.repeat(1024) })
		declareUncompressedSize(bytes, 'xl/big.bin', 65 * 1024 * 1024)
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
		const text = Array.from({ length: MAX_ROWS + 500 }, () => 'a,b,c').join('\n')
		const tall = parseDelimited(text, ',')
		expect(tall.rows).toHaveLength(MAX_ROWS)
		expect(tall.rowCount).toBe(MAX_ROWS + 500)
		const wide = parseDelimited(Array.from({ length: 250 }, (_, n) => n).join(','), ',')
		expect(wide.rows[0]).toHaveLength(MAX_COLUMNS)
		expect(wide.columnCount).toBe(250)
	})
	it('becomes a grid workbook that keeps every value as the text it was', () => {
		const book = toBook(parseDelimited('id,qty\n007,3', ','), 'orders.csv')
		const sheet = book.workbook.sheets['sheet-0']
		expect(sheet?.cellData[1]?.[0]).toEqual({ v: '007', t: 1 })
		expect(book.cuts[0]).toMatchObject({ rows: 2, columns: 2, cut: false })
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
