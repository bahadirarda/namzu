import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEPRECATION_NOTICE, OfficeError, run, writeAtomic } from './common.js'
import { replaceInParts } from './common.js'
import { buildSheet, checkSheet, partsThatWouldBeLost, readSheet, setCell } from './sheet.js'
import { buildSlides, checkSlides, readSlides } from './slides.js'
import { buildWord, checkWord, readWord } from './word.js'

/** A workbook another program wrote; the generator sits next to them in the SDK. */
const foreign = (name: string): string =>
	fileURLToPath(
		new URL(`../../../sdk/src/tools/builtins/__fixtures__/spreadsheets/${name}`, import.meta.url),
	)

let dir: string
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'office-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('writing a file', () => {
	it('says plainly when the folder is missing, and leaves nothing behind', () => {
		expect(() => writeAtomic(join(dir, 'nope', 'a.docx'), new Uint8Array([1]))).toThrow(
			/folder for .* does not exist/,
		)
	})
})

describe('a Word file', () => {
	it('is made, read back, edited in place and checked', async () => {
		const path = join(dir, 'a.docx')
		writeAtomic(
			path,
			await buildWord({
				title: 'Plan',
				blocks: [
					{ type: 'heading', text: 'Özet' },
					{ type: 'paragraph', text: 'Bu **önemli** bir belge' },
					{ type: 'table', header: ['A', 'B'], rows: [['1', '2']] },
				],
			}),
		)
		expect(readFileSync(path).subarray(0, 2).toString()).toBe('PK')
		expect(await readWord(path)).toContain('Bu önemli bir belge')
		const n = await replaceInParts(path, /^word\/document\.xml$/, 'w', 'belge', 'rapor')
		expect(n).toBe(1)
		expect(await readWord(path)).toContain('Bu önemli bir rapor')
		expect(await checkWord(path)).toMatch(/^ok: .*1 tables/)
	})

	it('makes the title as large as asked, and refuses a size nobody could read', async () => {
		const { default: JSZip } = await import('jszip')
		const zip = await JSZip.loadAsync(
			await buildWord({ title: 'Büyük', titleSize: 40, blocks: [] }),
		)
		const xml = await zip.file('word/document.xml')?.async('string')
		expect(xml).toMatch(/<w:sz w:val="80"\/>/)
		await expect(buildWord({ title: 'x', titleSize: 3, blocks: [] })).rejects.toThrow(/titleSize/)
	})

	it('refuses a table whose rows differ in width, in plain words', async () => {
		await expect(
			buildWord({ blocks: [{ type: 'table', header: ['A', 'B'], rows: [['1']] }] }),
		).rejects.toThrow(/every row needs 2 cells/)
	})

	it('says so when a file is not an Office file', async () => {
		const path = join(dir, 'x.docx')
		writeFileSync(path, 'plain text')
		await expect(checkWord(path)).rejects.toBeInstanceOf(OfficeError)
	})
})

describe('a spreadsheet', () => {
	it('asks Excel to work the formulas out when the file is opened', async () => {
		const { default: JSZip } = await import('jszip')
		const zip = await JSZip.loadAsync(
			await buildSheet({ sheets: [{ name: 'A', rows: [[1, 2, '=A1+B1']] }] }),
		)
		expect(await zip.file('xl/workbook.xml')?.async('string')).toMatch(/fullCalcOnLoad="1"/)
	})

	it('keeps formulas, changes one cell and checks references', async () => {
		const path = join(dir, 'a.xlsx')
		writeAtomic(
			path,
			await buildSheet({
				sheets: [
					{
						name: 'Gider',
						columns: [{ header: 'Kalem' }, { header: 'Tutar' }],
						rows: [
							['Kira', 1000],
							['Su', 50],
							['Toplam', '=SUM(B2:B3)'],
						],
					},
				],
			}),
		)
		expect(await checkSheet(path)).toMatch(/1 formula/)
		await setCell(path, 'Gider!B3', '75')
		const lines = await readSheet(path)
		expect(lines).toContain('3\tSu\t75')
		expect(lines.some((l) => l.includes('=SUM(B2:B3)'))).toBe(true)
	})

	it('refuses functions older Excel lacks and bad sheet names', async () => {
		await expect(
			buildSheet({ sheets: [{ name: 'A', rows: [['=XLOOKUP(1,A1:A2,B1:B2)']] }] }),
		).rejects.toThrow(/older Excel/)
		await expect(buildSheet({ sheets: [{ name: 'a/b', rows: [] }] })).rejects.toThrow(/not allowed/)
	})

	it('reads a workbook another program wrote with an x: prefix on every element', async () => {
		const lines = await readSheet(foreign('f1-prefixed.xlsx'))
		expect(lines[0]).toBe('## Satışlar (4 rows, 4 columns)')
		expect(lines).toContain('2\tÇay\t3\t12.5\t=B2*C2 (37.5)')
		expect(await checkSheet(foreign('f1-prefixed.xlsx'))).toMatch(/1 sheet, 3 formulas/)
	})

	it('reads the old binary format and OpenDocument spreadsheets', async () => {
		for (const name of ['f6.xls', 'f6.ods']) {
			expect(await readSheet(foreign(name))).toContain('2\tÇay\t3')
		}
	})

	it('works out a formula the file holds no value for, and says so', async () => {
		const lines = await readSheet(foreign('f4b-formulas-nocache.xlsx'))
		expect(lines).toContain('1\t=SUM(Veri!B2:B4) (60, computed here)')
		expect(lines).toContain('12\t=XLOOKUP("Ayşe",Veri!A2:A4,Veri!B2:B4) (30, computed here)')
		const cached = await readSheet(foreign('f4a-formulas-cached.xlsx'))
		expect(cached).toContain('1\t=SUM(Veri!B2:B4) (60)')
	})

	it('says which formula it could not work out, and holds nothing against the file', async () => {
		const path = join(dir, 'subtotal.xlsx')
		writeFileSync(
			path,
			await buildSheet({ sheets: [{ name: 'A', rows: [[2], ['=SUBTOTAL(9,A1)']] }] }),
		)
		expect(await readSheet(path)).toContain('2\t=SUBTOTAL(9,A1) (not worked out)')
		expect(await checkSheet(path)).toMatch(/^ok: /)
	})

	it('says plainly when the file cannot be read', async () => {
		const path = join(dir, 'broken.xlsx')
		writeFileSync(path, 'not a workbook')
		await expect(readSheet(path)).rejects.toThrow(/not an Excel or OpenDocument spreadsheet/)
		await expect(readSheet(join(dir, 'missing.xlsx'))).rejects.toThrow(/was not found/)
	})

	it('refuses to change a workbook whose charts and custom data a rewrite would drop', async () => {
		const path = join(dir, 'foreign.xlsx')
		writeFileSync(path, readFileSync(foreign('f8-foreign-parts.xlsx')))
		const before = readFileSync(path)
		await expect(setCell(path, 'A2', 'x')).rejects.toThrow(/remove its charts.*custom data parts/)
		expect(readFileSync(path).equals(before)).toBe(true)
		const { default: JSZip } = await import('jszip')
		expect(partsThatWouldBeLost(await JSZip.loadAsync(before))).toContain('charts')
	})

	it('refuses to rewrite a prefixed workbook rather than fail with a stack', async () => {
		const path = join(dir, 'prefixed.xlsx')
		writeFileSync(path, readFileSync(foreign('f1-prefixed.xlsx')))
		await expect(setCell(path, 'A2', 'x')).rejects.toThrow(/cannot rewrite without losing parts/)
	})

	it('finds a formula that points at a missing sheet', async () => {
		const path = join(dir, 'b.xlsx')
		writeAtomic(path, await buildSheet({ sheets: [{ name: 'A', rows: [['=Missing!A1']] }] }))
		await expect(checkSheet(path)).rejects.toThrow(/does not exist: Missing/)
	})
})

describe('a presentation', () => {
	it('is made with each layout, read back and edited in place', async () => {
		const path = join(dir, 'a.pptx')
		writeAtomic(
			path,
			await buildSlides({
				slides: [
					{ layout: 'title', title: 'Merhaba', subtitle: 'Alt' },
					{ title: 'Maddeler', bullets: ['a', 'b'], notes: 'not' },
					{ layout: 'text', title: 'Metin', text: 'uzun metin' },
					{ layout: 'table', title: 'Tablo', header: ['x', 'y'], rows: [['1', '2']] },
				],
			}),
		)
		expect(await checkSlides(path)).toBe(`ok: ${path} opens, 4 slides`)
		const n = await replaceInParts(path, /^ppt\/slides\/slide\d+\.xml$/, 'a', 'Maddeler', 'Liste')
		expect(n).toBe(1)
		expect(await readSlides(path)).toContain('Liste')
	})

	it('refuses a slide with no title', async () => {
		await expect(buildSlides({ slides: [{ bullets: ['a'] }] })).rejects.toThrow(/needs a title/)
	})
})

describe('the retired helpers', () => {
	it('print the deprecation notice to stderr at start and still run', async () => {
		const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
		let ran = false
		await run(async () => {
			ran = true
		})
		const written = err.mock.calls.map((c) => String(c[0])).join('')
		err.mockRestore()
		expect(ran).toBe(true)
		expect(written).toContain(DEPRECATION_NOTICE)
		expect(DEPRECATION_NOTICE).toBe(
			'Deprecated: this Namzu document helper is retired and will be removed in the next major release. Use python with python-docx, openpyxl or python-pptx; the document skill shows how.',
		)
	})
})
