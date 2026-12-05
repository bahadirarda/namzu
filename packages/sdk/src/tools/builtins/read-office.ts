import { inflateRawSync } from 'node:zlib'

/**
 * Text out of the Office packages `read` meets: Word (docx), Excel (xlsx),
 * PowerPoint (pptx) and OpenDocument text (odt). Each is a zip of XML files, so
 * a small zip reader and a tag walker are enough, and nothing is executed: a
 * macro-enabled file (docm, xlsm, pptm) is read as the same XML and its macros
 * are never looked at.
 */

/** Largest number of entries a package may declare. */
const MAX_ENTRIES = 5_000
/** Largest single entry once expanded. */
const MAX_ENTRY_BYTES = 32 * 1024 * 1024
/** Largest total of everything expanded during one read. */
const MAX_TOTAL_BYTES = 96 * 1024 * 1024
/** Rows of each sheet shown. */
export const XLSX_MAX_ROWS = 200
/** Columns of each sheet shown. */
const XLSX_MAX_COLUMNS = 100

export const OFFICE_EXTENSIONS = [
	'.docx',
	'.docm',
	'.xlsx',
	'.xlsm',
	'.pptx',
	'.pptm',
	'.odt',
] as const

/** Old binary Office formats and others `read` cannot open itself. */
export const LEGACY_DOCUMENT_EXTENSIONS = ['.doc', '.xls', '.ppt', '.rtf', '.epub', '.ods', '.odp']

export type OfficeRead =
	| { readonly ok: true; readonly text: string; readonly format: string }
	| { readonly ok: false; readonly message: string }

interface ZipEntry {
	readonly name: string
	readonly method: number
	readonly compressedSize: number
	readonly size: number
	readonly offset: number
}

class ZipError extends Error {}

class Zip {
	private readonly entries = new Map<string, ZipEntry>()
	private expanded = 0

	constructor(private readonly bytes: Buffer) {
		this.index()
	}

	names(): string[] {
		return [...this.entries.keys()]
	}

	has(name: string): boolean {
		return this.entries.has(name)
	}

	private index(): void {
		const { bytes } = this
		// The end-of-central-directory record is within 64 KiB + 22 bytes of the end.
		const floor = Math.max(0, bytes.length - 22 - 0xffff)
		let eocd = -1
		for (let at = bytes.length - 22; at >= floor; at -= 1) {
			if (bytes.readUInt32LE(at) === 0x06054b50) {
				eocd = at
				break
			}
		}
		if (eocd < 0) throw new ZipError('not a zip package (no central directory)')
		const count = bytes.readUInt16LE(eocd + 10)
		if (count > MAX_ENTRIES)
			throw new ZipError(`the package declares ${count} entries, more than the ${MAX_ENTRIES} read`)
		let at = bytes.readUInt32LE(eocd + 16)
		for (let i = 0; i < count; i += 1) {
			if (at + 46 > bytes.length || bytes.readUInt32LE(at) !== 0x02014b50)
				throw new ZipError('the central directory is damaged')
			const method = bytes.readUInt16LE(at + 10)
			const compressedSize = bytes.readUInt32LE(at + 20)
			const size = bytes.readUInt32LE(at + 24)
			const nameLength = bytes.readUInt16LE(at + 28)
			const extraLength = bytes.readUInt16LE(at + 30)
			const commentLength = bytes.readUInt16LE(at + 32)
			const offset = bytes.readUInt32LE(at + 42)
			const name = bytes.toString('utf8', at + 46, at + 46 + nameLength)
			this.entries.set(name, { name, method, compressedSize, size, offset })
			at += 46 + nameLength + extraLength + commentLength
		}
	}

	/** The expanded text of one entry, or undefined when it is not in the package. */
	text(name: string): string | undefined {
		const entry = this.entries.get(name)
		if (!entry) return undefined
		if (entry.size > MAX_ENTRY_BYTES)
			throw new ZipError(`${name} expands to ${entry.size} bytes, over the ${MAX_ENTRY_BYTES} read`)
		if (this.expanded + entry.size > MAX_TOTAL_BYTES)
			throw new ZipError('the package expands to more than the read allows')
		const { bytes } = this
		if (entry.offset + 30 > bytes.length || bytes.readUInt32LE(entry.offset) !== 0x04034b50)
			throw new ZipError(`${name} is damaged`)
		const start =
			entry.offset +
			30 +
			bytes.readUInt16LE(entry.offset + 26) +
			bytes.readUInt16LE(entry.offset + 28)
		const raw = bytes.subarray(start, start + entry.compressedSize)
		let out: Buffer
		if (entry.method === 0) out = raw
		else if (entry.method === 8) {
			try {
				// The declared size is not trusted: the inflater itself stops at the cap.
				out = inflateRawSync(raw, { maxOutputLength: Math.min(MAX_ENTRY_BYTES, entry.size + 1024) })
			} catch {
				throw new ZipError(`${name} is damaged or larger than it declares`)
			}
		} else throw new ZipError(`${name} uses an unsupported compression method`)
		this.expanded += out.length
		return out.toString('utf8').replace(/^﻿/u, '')
	}
}

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
}

function decodeXml(text: string): string {
	return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body: string) => {
		if (body.startsWith('#x')) return safeChar(Number.parseInt(body.slice(2), 16), whole)
		if (body.startsWith('#')) return safeChar(Number.parseInt(body.slice(1), 10), whole)
		return ENTITIES[body] ?? whole
	})
}

function safeChar(code: number, fallback: string): string {
	return Number.isSafeInteger(code) &&
		code > 0 &&
		code <= 0x10ffff &&
		!(code >= 0xd800 && code < 0xe000)
		? String.fromCodePoint(code)
		: fallback
}

function attribute(tag: string, name: string): string | undefined {
	const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)
	return match ? decodeXml(match[1] as string) : undefined
}

/**
 * Every `<tag ...>inner</tag>` in `xml`, found with `indexOf` so that a file
 * which opens tags it never closes costs one pass, not one pass per tag (a
 * lazy `[\\s\\S]*?` regex is quadratic on that input). The first tag with no
 * closing tag ends the walk.
 */
function* elements(xml: string, tag: string): Generator<{ open: string; inner: string }> {
	const opener = new RegExp(`<${tag}(?:\\s[^<>]*)?>`, 'g')
	const close = `</${tag}>`
	for (let found = opener.exec(xml); found !== null; found = opener.exec(xml)) {
		const bodyStart = found.index + found[0].length
		if (found[0].endsWith('/>')) {
			yield { open: found[0], inner: '' }
			continue
		}
		const end = xml.indexOf(close, bodyStart)
		if (end < 0) return
		yield { open: found[0], inner: xml.slice(bodyStart, end) }
		opener.lastIndex = end + close.length
	}
}

/** The concatenated text of every `<tag>...</tag>` (any prefix) inside `xml`. */
function runsText(xml: string, tag: string): string {
	let out = ''
	for (const element of elements(xml, tag)) out += decodeXml(element.inner)
	return out
}

// ----- Word ---------------------------------------------------------------

function headingLevel(style: string | undefined): number {
	if (!style) return 0
	if (/^Title$/i.test(style)) return 1
	const match = /^Heading\s*([1-9])$/i.exec(style)
	return match ? Number(match[1]) : 0
}

function docxText(zip: Zip): string {
	const xml = zip.text('word/document.xml')
	if (xml === undefined) throw new ZipError('word/document.xml is missing')
	const lines: string[] = []
	// Table cells are gathered into rows; a paragraph outside a table is a line.
	let row: string[] | undefined
	let cell: string[] = []
	const token = /<w:tr[\s>]|<\/w:tr>|<w:tc[\s>]|<\/w:tc>|<w:p(?:\s[^<>]*)?\/>|<w:p[\s>]/g
	for (let match = token.exec(xml); match !== null; match = token.exec(xml)) {
		let piece = match[0]
		if (piece.startsWith('<w:p') && !piece.endsWith('/>')) {
			const end = xml.indexOf('</w:p>', match.index)
			if (end < 0) break
			piece = xml.slice(match.index, end + 6)
			token.lastIndex = end + 6
		}
		if (piece.startsWith('<w:tr')) row = []
		else if (piece === '</w:tr>') {
			if (row) lines.push(row.join('\t'))
			row = undefined
		} else if (piece.startsWith('<w:tc')) cell = []
		else if (piece === '</w:tc>') row?.push(cell.join(' ').trim())
		else if (piece.startsWith('<w:p')) {
			const text = paragraphText(piece)
			if (row) {
				if (text) cell.push(text)
				continue
			}
			const level = headingLevel(/<w:pStyle\s+w:val="([^"]*)"/.exec(piece)?.[1])
			lines.push(level > 0 && text ? `${'#'.repeat(level)} ${text}` : text)
		}
	}
	return lines.join('\n')
}

function paragraphText(paragraph: string): string {
	let out = ''
	const token = /<w:t(?:\s[^<>]*)?>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g
	for (let match = token.exec(paragraph); match !== null; match = token.exec(paragraph)) {
		if (match[0].startsWith('<w:tab')) out += '\t'
		else if (match[0].startsWith('<w:br') || match[0].startsWith('<w:cr')) out += '\n'
		else {
			const start = match.index + match[0].length
			const end = paragraph.indexOf('</w:t>', start)
			if (end < 0) break
			out += decodeXml(paragraph.slice(start, end))
			token.lastIndex = end + 6
		}
	}
	return out
}

// ----- Excel --------------------------------------------------------------

function columnIndex(reference: string): number {
	const letters = /^[A-Z]+/i.exec(reference)?.[0].toUpperCase() ?? 'A'
	let index = 0
	for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
	return index - 1
}

function relationships(zip: Zip, path: string): Map<string, string> {
	const out = new Map<string, string>()
	const xml = zip.text(path)
	if (xml === undefined) return out
	for (const match of xml.matchAll(/<Relationship\s[^<>]*>/g)) {
		const id = attribute(match[0], 'Id')
		const target = attribute(match[0], 'Target')
		if (id && target) out.set(id, target)
	}
	return out
}

function resolveTarget(base: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1)
	const parts = base.split('/')
	parts.pop()
	for (const piece of target.split('/')) {
		if (piece === '..') parts.pop()
		else if (piece !== '.') parts.push(piece)
	}
	return parts.join('/')
}

function sharedStrings(zip: Zip): string[] {
	const xml = zip.text('xl/sharedStrings.xml')
	if (xml === undefined) return []
	const out: string[] = []
	for (const item of elements(xml, 'si')) {
		// Phonetic guides are not the cell's text.
		let body = ''
		let rest = item.inner
		for (let at = rest.indexOf('<rPh'); at >= 0; at = rest.indexOf('<rPh')) {
			const end = rest.indexOf('</rPh>', at)
			if (end < 0) break
			body += rest.slice(0, at)
			rest = rest.slice(end + 6)
		}
		out.push(runsText(body + rest, 't'))
	}
	return out
}

function xlsxText(zip: Zip): string {
	const workbook = zip.text('xl/workbook.xml')
	if (workbook === undefined) throw new ZipError('xl/workbook.xml is missing')
	const rels = relationships(zip, 'xl/_rels/workbook.xml.rels')
	const strings = sharedStrings(zip)
	const sections: string[] = []
	for (const sheet of workbook.matchAll(/<sheet\s[^<>]*>/g)) {
		const name = attribute(sheet[0], 'name') ?? 'Sheet'
		const id = attribute(sheet[0], 'r:id')
		const target = id ? rels.get(id) : undefined
		const path = target ? resolveTarget('xl/workbook.xml', target) : undefined
		const xml = path ? zip.text(path) : undefined
		if (xml === undefined) {
			sections.push(`## Sheet: ${name}\n(sheet data is missing from the package)`)
			continue
		}
		sections.push(sheetText(name, xml, strings))
	}
	return sections.join('\n\n')
}

function sheetText(name: string, xml: string, strings: readonly string[]): string {
	const lines: string[] = []
	let totalRows = 0
	let widest = 0
	for (const rowElement of elements(xml, 'row')) {
		const cells: string[] = []
		let any = false
		for (const cellElement of elements(rowElement.inner, 'c')) {
			const attrs = cellElement.open.slice(2, -1).replace(/\/$/, '')
			const index = columnIndex(attribute(attrs, 'r') ?? 'A')
			if (index >= XLSX_MAX_COLUMNS) {
				widest = Math.max(widest, index + 1)
				continue
			}
			const body = cellElement.inner
			const kind = attribute(attrs, 't')
			const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
			let value = ''
			if (kind === 's') value = raw === undefined ? '' : (strings[Number(raw)] ?? '')
			else if (kind === 'inlineStr') value = runsText(body, 't')
			else if (kind === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'
			else if (raw !== undefined) value = decodeXml(raw)
			// A formula shows the value it last computed, which is the `<v>` above.
			value = value.replace(/[\t\r\n]+/g, ' ')
			if (value !== '') any = true
			while (cells.length < index) cells.push('')
			cells[index] = value
			widest = Math.max(widest, index + 1)
		}
		if (!any) continue
		totalRows += 1
		if (lines.length < XLSX_MAX_ROWS) lines.push(cells.join('\t'))
	}
	const shown = lines.length
	const head = `## Sheet: ${name} (${totalRows} non-empty ${totalRows === 1 ? 'row' : 'rows'}, ${widest} ${widest === 1 ? 'column' : 'columns'})`
	const tail =
		totalRows > shown
			? `\n[Showing the first ${shown} rows of ${totalRows}. Use a shell command or a spreadsheet tool for the rest.]`
			: ''
	return `${head}\n${lines.join('\n')}${tail}`
}

// ----- PowerPoint ---------------------------------------------------------

function slideParagraphs(xml: string): string[] {
	const out: string[] = []
	for (const paragraph of elements(xml, 'a:p')) {
		let text = ''
		const inner = paragraph.inner
		const token = /<a:t(?:\s[^<>]*)?>|<a:br\s*\/>/g
		for (let piece = token.exec(inner); piece !== null; piece = token.exec(inner)) {
			if (piece[0].startsWith('<a:br')) {
				text += '\n'
				continue
			}
			const start = piece.index + piece[0].length
			const end = inner.indexOf('</a:t>', start)
			if (end < 0) break
			text += decodeXml(inner.slice(start, end))
			token.lastIndex = end + 6
		}
		if (text.trim() !== '') out.push(text)
	}
	return out
}

function pptxText(zip: Zip): string {
	const presentation = zip.text('ppt/presentation.xml')
	if (presentation === undefined) throw new ZipError('ppt/presentation.xml is missing')
	const rels = relationships(zip, 'ppt/_rels/presentation.xml.rels')
	let slides: string[] = []
	for (const id of presentation.matchAll(/<p:sldId\s[^<>]*>/g)) {
		const target = rels.get(attribute(id[0], 'r:id') ?? '')
		if (target) slides.push(resolveTarget('ppt/presentation.xml', target))
	}
	if (slides.length === 0)
		slides = zip
			.names()
			.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
			.sort((a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]))
	const out: string[] = []
	for (const [index, path] of slides.entries()) {
		const xml = zip.text(path)
		if (xml === undefined) continue
		const lines = [`## Slide ${index + 1}`, ...slideParagraphs(xml)]
		const slideRels = relationships(zip, path.replace(/([^/]+)$/, '_rels/$1.rels'))
		for (const target of slideRels.values()) {
			if (!/notesSlide/.test(target)) continue
			const notes = zip.text(resolveTarget(path, target))
			// The slide-number and slide-image placeholders hold no words of the speaker's.
			const spoken =
				notes === undefined ? [] : slideParagraphs(notes).filter((p) => !/^\d+$/.test(p.trim()))
			if (spoken.length > 0) lines.push('Notes:', ...spoken)
		}
		out.push(lines.join('\n'))
	}
	return out.join('\n\n')
}

// ----- OpenDocument text --------------------------------------------------

function odtText(zip: Zip): string {
	const xml = zip.text('content.xml')
	if (xml === undefined) throw new ZipError('content.xml is missing')
	const lines: string[] = []
	const opener = /<text:(h|p)(?:\s[^<>]*)?>/g
	for (let match = opener.exec(xml); match !== null; match = opener.exec(xml)) {
		const start = match.index + match[0].length
		const end = xml.indexOf(`</text:${match[1]}>`, start)
		if (end < 0) break
		opener.lastIndex = end
		const body = xml
			.slice(start, end)
			.replace(/<text:tab\s*\/>/g, '\t')
			.replace(/<text:line-break\s*\/>/g, '\n')
			.replace(/<text:s(?:\s+text:c="(\d+)")?\s*\/>/g, (_, n: string | undefined) =>
				' '.repeat(Math.min(Number(n ?? 1), 80)),
			)
			.replace(/<[^<>]*>/g, '')
		const text = decodeXml(body)
		const level =
			match[1] === 'h' ? Number(/text:outline-level="(\d+)"/.exec(match[0])?.[1] ?? 1) : 0
		lines.push(level > 0 && text ? `${'#'.repeat(Math.min(level, 6))} ${text}` : text)
	}
	return lines.join('\n')
}

/**
 * The text of an Office package, or why it could not be read. Never throws: a
 * package that is not a zip, is damaged or expands past the caps comes back as
 * a message.
 */
export function readOfficeText(bytes: Buffer, extension: string): OfficeRead {
	const ext = extension.toLowerCase()
	try {
		const zip = new Zip(bytes)
		switch (ext) {
			case '.docx':
			case '.docm':
				return { ok: true, text: docxText(zip), format: 'Word document' }
			case '.xlsx':
			case '.xlsm':
				return { ok: true, text: xlsxText(zip), format: 'Excel workbook' }
			case '.pptx':
			case '.pptm':
				return { ok: true, text: pptxText(zip), format: 'PowerPoint presentation' }
			case '.odt':
				return { ok: true, text: odtText(zip), format: 'OpenDocument text' }
			default:
				return { ok: false, message: `${ext} is not an Office format this tool reads.` }
		}
	} catch (error) {
		if (error instanceof ZipError)
			return {
				ok: false,
				message: `This ${ext.slice(1).toUpperCase()} file could not be read: ${error.message}.`,
			}
		throw error
	}
}

/** What a legacy or foreign document needs, as one message. */
export function describeLegacyDocument(
	extension: string,
	path: string,
	shellAvailable: boolean,
): string {
	const ext = extension.toLowerCase()
	const names: Record<string, string> = {
		'.doc': 'Word 97-2003 document',
		'.xls': 'Excel 97-2003 workbook',
		'.ppt': 'PowerPoint 97-2003 presentation',
		'.rtf': 'Rich Text Format document',
		'.epub': 'EPUB e-book',
		'.ods': 'OpenDocument spreadsheet',
		'.odp': 'OpenDocument presentation',
	}
	const target =
		ext === '.xls' || ext === '.ods' ? 'xlsx' : ext === '.ppt' || ext === '.odp' ? 'pptx' : 'docx'
	const head = `"${path}" is a ${names[ext] ?? `${ext} document`}, which this tool does not read directly.`
	if (!shellAvailable) return head
	return `${head} Convert it first, for example \`soffice --headless --convert-to ${target} --outdir <folder> "${path}"\`, then read the converted file.`
}
