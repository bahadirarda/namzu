import { readFileSync } from 'node:fs'
import { type SpreadsheetCell, SpreadsheetError, readSpreadsheet } from '@namzu/sdk'
import ExcelJS from 'exceljs'
import type JSZip from 'jszip'
import {
	OfficeError,
	brokenPart,
	openZip,
	outputPath,
	readSpec,
	say,
	writeAtomic,
} from './common.js'

type Cell = string | number | boolean | null

interface SheetSpec {
	name: string
	columns?: { header: string; width?: number; format?: string }[]
	rows: Cell[][]
	freezeHeader?: boolean
}

interface SheetFileSpec {
	sheets: SheetSpec[]
}

// A function written in a file must work in older Excel too; these do not.
const NEWER_FUNCTIONS =
	/\b(XLOOKUP|XMATCH|FILTER|SORTBY|SORT|UNIQUE|SEQUENCE|LET|LAMBDA|TEXTSPLIT)\s*\(/i

function validate(spec: unknown): SheetFileSpec {
	const s = spec as SheetFileSpec
	if (!s || typeof s !== 'object' || !Array.isArray(s.sheets) || s.sheets.length === 0) {
		throw new OfficeError('The description needs a "sheets" list with at least one sheet.')
	}
	const seen = new Set<string>()
	for (const sheet of s.sheets) {
		if (
			typeof sheet.name !== 'string' ||
			sheet.name === '' ||
			/[\\/?*[\]:]/.test(sheet.name) ||
			sheet.name.length > 31
		) {
			throw new OfficeError(
				`Sheet name "${sheet.name}" is not allowed (up to 31 characters, none of \\ / ? * [ ] :).`,
			)
		}
		if (seen.has(sheet.name.toLowerCase()))
			throw new OfficeError(`Two sheets are named "${sheet.name}".`)
		seen.add(sheet.name.toLowerCase())
		if (!Array.isArray(sheet.rows)) throw new OfficeError(`Sheet "${sheet.name}" needs "rows".`)
		for (const row of sheet.rows) {
			for (const v of row) {
				if (typeof v === 'string' && v.startsWith('=') && NEWER_FUNCTIONS.test(v)) {
					throw new OfficeError(
						`Sheet "${sheet.name}": ${v} uses a function older Excel versions lack. Use INDEX/MATCH, SUMIF or similar.`,
					)
				}
			}
		}
	}
	return s
}

function toCell(v: Cell): ExcelJS.CellValue {
	if (typeof v === 'string' && v.startsWith('=') && v.length > 1)
		return { formula: v.slice(1) } as ExcelJS.CellFormulaValue
	return v
}

export async function buildSheet(specInput: unknown): Promise<Uint8Array> {
	const spec = validate(specInput)
	const wb = new ExcelJS.Workbook()
	wb.calcProperties.fullCalcOnLoad = true
	wb.creator = 'Namzu'
	for (const s of spec.sheets) {
		const ws = wb.addWorksheet(s.name)
		const cols = s.columns ?? []
		if (cols.length > 0) {
			ws.addRow(cols.map((c) => c.header))
			const head = ws.getRow(1)
			head.font = { bold: true }
			head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7E6E6' } }
			cols.forEach((c, i) => {
				const col = ws.getColumn(i + 1)
				col.width = c.width ?? Math.min(Math.max(c.header.length + 4, 12), 60)
				if (c.format) col.numFmt = c.format
			})
			if (s.freezeHeader !== false) ws.views = [{ state: 'frozen', ySplit: 1 }]
		}
		for (const row of s.rows) ws.addRow(row.map(toCell))
		if (cols.length > 0) ws.getRow(1).font = { bold: true }
	}
	return new Uint8Array(await wb.xlsx.writeBuffer())
}

/** Parts that a rewrite through the writer library does not carry over, named the way a person knows them. */
const LOST_PARTS: [RegExp, string][] = [
	[/^xl\/(charts|chartsheets)\//, 'charts'],
	[/^xl\/(pivotTables|pivotCache)\//, 'pivot tables'],
	[/^xl\/(slicers|slicerCaches|timelines)\//, 'slicers or timelines'],
	[/^xl\/externalLinks\//, 'links to other workbooks'],
	[/^xl\/(embeddings|activeX|ctrlProps)\//, 'embedded objects or form controls'],
	[/^xl\/(persons|threadedComments)\//, 'threaded comments'],
	[/^xl\/dialogsheets\//, 'dialog sheets'],
	[/^xl\/diagrams\//, 'diagrams'],
	[/^xl\/metadata\.xml$/, 'dynamic array data'],
	[/vbaProject\.bin$/, 'macros'],
	[/^customXml\//, 'custom data parts'],
]

/** What editing this workbook through the writer library would silently drop; empty when nothing. */
export function partsThatWouldBeLost(zip: JSZip): string[] {
	const names = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir)
	const lost = new Set<string>()
	for (const name of names) {
		for (const [pattern, label] of LOST_PARTS) if (pattern.test(name)) lost.add(label)
	}
	// A drawing that holds pictures is kept; one with shapes and no pictures is not.
	if (
		names.some((n) => /^xl\/drawings\/drawing\d+\.xml$/.test(n)) &&
		!names.some((n) => n.startsWith('xl/media/'))
	) {
		lost.add('drawings and shapes')
	}
	return [...lost]
}

async function load(path: string): Promise<ExcelJS.Workbook> {
	const zip = await openZip(path)
	const lost = partsThatWouldBeLost(zip)
	if (lost.length > 0) {
		throw new OfficeError(
			`Changing ${path} here would remove its ${lost.join(', ')}, so nothing was changed. Reading it works; to change it, use the program that made it, or change a copy that does not need those parts.`,
		)
	}
	const wb = new ExcelJS.Workbook()
	try {
		await wb.xlsx.readFile(path)
	} catch {
		throw new OfficeError(
			`${path} was written in a form this editor cannot rewrite without losing parts of it, so nothing was changed. Reading it works; to change it, use the program that made it.`,
		)
	}
	return wb
}

async function read(path: string) {
	let bytes: Buffer
	try {
		bytes = readFileSync(path)
	} catch {
		throw new OfficeError(`The file ${path} was not found.`)
	}
	try {
		return await readSpreadsheet(bytes)
	} catch (e) {
		if (e instanceof SpreadsheetError) throw new OfficeError(`${path}: ${e.message}`)
		throw e
	}
}

function show(cell: SpreadsheetCell | undefined): string {
	if (!cell) return ''
	const value = cell.value === null ? '' : String(cell.value)
	if (cell.notWorkedOut) {
		return cell.formula === undefined ? '(not worked out)' : `=${cell.formula} (not worked out)`
	}
	if (cell.formula === undefined) return value
	return `=${cell.formula} (${value}${cell.computed ? ', computed here' : ''})`
}

export async function readSheet(path: string): Promise<string[]> {
	const book = await read(path)
	const out: string[] = []
	for (const sheet of book.sheets) {
		out.push(`## ${sheet.name} (${sheet.rowCount} rows, ${sheet.columnCount} columns)`)
		const rows = new Map<number, Map<number, SpreadsheetCell>>()
		for (const cell of sheet.cells) {
			const row = rows.get(cell.row) ?? new Map<number, SpreadsheetCell>()
			row.set(cell.column, cell)
			rows.set(cell.row, row)
		}
		for (const [n, cells] of [...rows].sort(([a], [b]) => a - b)) {
			const last = Math.max(...cells.keys())
			const line: string[] = []
			for (let c = 1; c <= last; c++) line.push(show(cells.get(c)).replace(/[\t\r\n]+/g, ' '))
			out.push(`${n}\t${line.join('\t')}`)
		}
	}
	return out
}

/** Set one cell (`Sheet!B4` or `B4` on the first sheet); a value starting with = is a formula. */
export async function setCell(path: string, address: string, value: string): Promise<void> {
	const wb = await load(path)
	const bang = address.lastIndexOf('!')
	const sheetName = bang >= 0 ? address.slice(0, bang) : undefined
	const ref = bang >= 0 ? address.slice(bang + 1) : address
	const ws = sheetName ? wb.getWorksheet(sheetName) : wb.worksheets[0]
	if (!ws) throw new OfficeError(`There is no sheet "${sheetName}".`)
	if (!/^[A-Z]{1,3}[1-9]\d*$/i.test(ref))
		throw new OfficeError(`"${ref}" is not a cell address like B4.`)
	if (value.startsWith('=') && NEWER_FUNCTIONS.test(value)) {
		throw new OfficeError('That formula uses a function older Excel versions lack.')
	}
	const asNumber = value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined
	ws.getCell(ref).value = value.startsWith('=') ? toCell(value) : (asNumber ?? value)
	writeAtomic(path, new Uint8Array(await wb.xlsx.writeBuffer()))
}

export async function checkSheet(path: string): Promise<string> {
	const zip = await openZip(path)
	if (!zip.file('xl/workbook.xml')) throw new OfficeError(`${path} is not a spreadsheet.`)
	const bad = await brokenPart(zip)
	if (bad) throw new OfficeError(`${path} is damaged: ${bad} does not parse.`)
	const book = await read(path)
	let formulas = 0
	const problems: string[] = []
	const names = new Set(book.sheets.map((s) => s.name))
	for (const sheet of book.sheets) {
		for (const cell of sheet.cells) {
			if (cell.formula !== undefined) {
				formulas++
				for (const m of cell.formula.matchAll(/(?:'([^']+)'|([A-Za-z_][\w.]*))!/g)) {
					const ref = m[1] ?? m[2] ?? ''
					if (!names.has(ref))
						problems.push(
							`${sheet.name}!${cell.address} points at a sheet that does not exist: ${ref}`,
						)
				}
			}
			// A value this reader worked out itself is not held against the file: its own function
			// list is shorter than Excel's.
			if (cell.error !== undefined && !(cell.computed && cell.error === '#NAME?')) {
				problems.push(`${sheet.name}!${cell.address} shows ${cell.error}`)
			}
		}
	}
	if (problems.length > 0) throw new OfficeError(`${path} has problems:\n${problems.join('\n')}`)
	return `ok: ${path} opens, ${book.sheets.length} sheet${book.sheets.length === 1 ? '' : 's'}, ${formulas} formula${formulas === 1 ? '' : 's'}, no broken references (Excel works the formulas out when the file is opened)`
}

export async function main(argv: string[]): Promise<void> {
	const [cmd, a, b, c] = argv
	if (cmd === 'make') {
		const out = outputPath(b, '.xlsx')
		writeAtomic(out, await buildSheet(readSpec(a ?? '')))
		say(await checkSheet(out))
	} else if (cmd === 'read') {
		for (const line of await readSheet(a ?? '')) say(line)
	} else if (cmd === 'set') {
		await setCell(a ?? '', b ?? '', c ?? '')
		say(await checkSheet(a ?? ''))
	} else if (cmd === 'check') {
		say(await checkSheet(a ?? ''))
	} else {
		throw new OfficeError(
			'Use: make <description.json> <out.xlsx> | read <file.xlsx> | set <file.xlsx> <Sheet!B4> <value or =formula> | check <file.xlsx>',
		)
	}
}
