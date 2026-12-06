import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SpreadsheetError, readSpreadsheet } from '../spreadsheet-read.js'
import type { Spreadsheet } from '../spreadsheet-read.js'

const fixture = (name: string): Buffer =>
	readFileSync(new URL(`../__fixtures__/spreadsheets/${name}`, import.meta.url))

const cell = (book: Spreadsheet, sheet: string, address: string) =>
	book.sheets.find((s) => s.name === sheet)?.cells.find((c) => c.address === address)

describe('reading any spreadsheet', () => {
	it('reads a workbook whose every element carries an x: prefix', async () => {
		const book = await readSpreadsheet(fixture('f1-prefixed.xlsx'))
		expect(book.sheets.map((s) => s.name)).toEqual(['Satışlar'])
		expect(cell(book, 'Satışlar', 'A2')?.value).toBe('Çay')
		expect(cell(book, 'Satışlar', 'D2')).toMatchObject({ value: 37.5, formula: 'B2*C2' })
		expect(cell(book, 'Satışlar', 'D4')?.value).toBe(53.5)
	})

	it('reads the strict namespace, with a date left as text it cannot know', async () => {
		const book = await readSpreadsheet(fixture('f2-strict.xlsx'))
		expect(cell(book, 'Strict', 'A2')?.value).toBe('Ali')
		expect(cell(book, 'Strict', 'C2')?.value).toBe(42.25)
	})

	it('keeps the workbook own styles it can: formats, merges, column widths, sheet names', async () => {
		const book = await readSpreadsheet(fixture('f3-styled.xlsx'))
		expect(book.sheets).toHaveLength(6)
		expect(book.sheets[0]?.name).toBe('Genel Bütçe Özeti 2024 Çeyrek')
		const sheet = book.sheets[0]
		expect(sheet?.merges).toEqual([{ from: { row: 1, column: 1 }, to: { row: 1, column: 5 } }])
		expect(sheet?.columnWidths[0]).toBeGreaterThan(10)
		const date = cell(book, 'Özet', 'B3')
		expect(date?.format).toBe('dd.mm.yyyy')
		expect(date?.text).toBe('15.03.2023')
		expect(cell(book, 'Özet', 'C3')?.text).toBe('12,345.68 ₺')
	})

	it('reads sheet names longer than 31 characters', async () => {
		const book = await readSpreadsheet(fixture('f3b-styled-names-over31.xlsx'))
		expect(book.sheets).toHaveLength(6)
		expect(book.sheets[0]?.name.length).toBeGreaterThan(31)
	})

	it('works out the formulas a file holds no value for, and says so', async () => {
		const cached = await readSpreadsheet(fixture('f4a-formulas-cached.xlsx'))
		const bare = await readSpreadsheet(fixture('f4b-formulas-nocache.xlsx'))
		const formulas = (b: Spreadsheet) => b.sheets.find((s) => s.name === 'Hesap')?.cells ?? []
		expect(formulas(cached)).toHaveLength(12)
		expect(formulas(cached).every((c) => c.computed === undefined)).toBe(true)
		expect(formulas(bare)).toHaveLength(12)
		for (const c of formulas(bare)) {
			expect(c.computed).toBe(true)
			const want = formulas(cached).find((o) => o.address === c.address)
			if (typeof want?.value === 'number') expect(c.value).toBeCloseTo(want.value, 2)
			else expect(c.value).toBe(want?.value)
		}
	})

	it('reads the old binary format and OpenDocument spreadsheets', async () => {
		for (const name of ['f6.xls', 'f6.ods']) {
			const book = await readSpreadsheet(fixture(name))
			expect(book.sheets[0]?.name).toBe('Sayfa1')
			expect(cell(book, 'Sayfa1', 'A2')?.value).toBe('Çay')
			expect(cell(book, 'Sayfa1', 'B3')?.value).toBe(5)
		}
	})

	it('does not expand entities or read files an entity names', async () => {
		const book = await readSpreadsheet(fixture('f7b-xxe.xlsx'))
		expect(cell(book, 'X', 'A1')?.value).toBe('&xxe;')
		expect(String(cell(book, 'X', 'B1')?.value).length).toBeLessThan(100)
	})

	it('leaves a worksheet cell beyond the window out but still counts it', async () => {
		const book = await readSpreadsheet(fixture('f3-styled.xlsx'), { maxRows: 2, maxColumns: 2 })
		const sheet = book.sheets[0]
		expect(sheet?.cells.every((c) => c.row <= 2 && c.column <= 2)).toBe(true)
		expect(sheet?.rowCount).toBe(5)
		expect(sheet?.columnCount).toBe(5)
	})
})

describe('a file that cannot be read says so plainly', () => {
	it('refuses a package that declares more than it may expand to', async () => {
		const bytes = Buffer.from(fixture('f1-prefixed.xlsx'))
		for (let i = 0; i + 46 < bytes.length; i++) {
			if (bytes.readUInt32LE(i) === 0x02014b50) bytes.writeUInt32LE(0x7fffffff, i + 24)
		}
		await expect(readSpreadsheet(bytes)).rejects.toThrow(/too large to read safely/)
	})

	it('refuses text that is not a spreadsheet, and a truncated package', async () => {
		await expect(readSpreadsheet(Buffer.from('a,b\n1,2\n'))).rejects.toThrow(SpreadsheetError)
		await expect(readSpreadsheet(Buffer.from('a,b\n1,2\n'))).rejects.toThrow(
			/not an Excel or OpenDocument/,
		)
		const bytes = fixture('f1-prefixed.xlsx')
		await expect(readSpreadsheet(bytes.subarray(0, 100))).rejects.toThrow(/damaged/)
	})
})
