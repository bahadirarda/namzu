import ExcelJS from 'exceljs'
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

async function load(path: string): Promise<ExcelJS.Workbook> {
	await openZip(path)
	const wb = new ExcelJS.Workbook()
	try {
		await wb.xlsx.readFile(path)
	} catch (e) {
		throw new OfficeError(`${path} could not be read as a spreadsheet: ${(e as Error).message}`)
	}
	return wb
}

function show(v: ExcelJS.CellValue): string {
	if (v === null || v === undefined) return ''
	if (typeof v === 'object') {
		if ('formula' in v)
			return `=${v.formula}${v.result !== undefined ? ` (${String(v.result)})` : ''}`
		if ('richText' in v) return v.richText.map((r) => r.text).join('')
		if (v instanceof Date) return v.toISOString().slice(0, 10)
		if ('text' in v) return String(v.text)
		if ('error' in v) return String(v.error)
	}
	return String(v)
}

export async function readSheet(path: string): Promise<string[]> {
	const wb = await load(path)
	const out: string[] = []
	wb.eachSheet((ws) => {
		out.push(`## ${ws.name} (${ws.rowCount} rows, ${ws.columnCount} columns)`)
		ws.eachRow({ includeEmpty: false }, (row, n) => {
			out.push(`${n}\t${(row.values as ExcelJS.CellValue[]).slice(1).map(show).join('\t')}`)
		})
	})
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
	const wb = await load(path)
	let formulas = 0
	const problems: string[] = []
	const names = new Set(wb.worksheets.map((w) => w.name))
	wb.eachSheet((ws) => {
		ws.eachRow((row) => {
			row.eachCell((cell) => {
				const v = cell.value
				if (v && typeof v === 'object' && 'formula' in v) {
					formulas++
					for (const m of (v.formula ?? '').matchAll(/(?:'([^']+)'|([A-Za-z_][\w.]*))!/g)) {
						const ref = m[1] ?? m[2] ?? ''
						if (!names.has(ref))
							problems.push(
								`${ws.name}!${cell.address} points at a sheet that does not exist: ${ref}`,
							)
					}
					if (typeof v.result === 'string' && v.result.startsWith('#'))
						problems.push(`${ws.name}!${cell.address} shows ${v.result}`)
				} else if (v && typeof v === 'object' && 'error' in v) {
					problems.push(`${ws.name}!${cell.address} shows ${String(v.error)}`)
				}
			})
		})
	})
	if (problems.length > 0) throw new OfficeError(`${path} has problems:\n${problems.join('\n')}`)
	return `ok: ${path} opens, ${wb.worksheets.length} sheet${wb.worksheets.length === 1 ? '' : 's'}, ${formulas} formula${formulas === 1 ? '' : 's'}, no broken references (Excel works the formulas out when the file is opened)`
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
