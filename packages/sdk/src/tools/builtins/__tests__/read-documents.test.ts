import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { utils, write } from '@e965/xlsx'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultBlock } from '../../../types/message/index.js'
import type { ToolContext, ToolResult } from '../../../types/tool/index.js'
import { makePdf } from '../__fixtures__/make-pdf.js'
import { ReadFileTool } from '../read-file.js'
import { readOfficeText } from '../read-office.js'

function makeContext(workingDirectory: string): ToolContext {
	return {
		sessionId: '0190a5b2-7c3d-7e4f-8a9b-0c1d2e3f4a5b' as ToolContext['sessionId'],
		turnId: '4adf3fdd-2823-4640-be0a-5d21fe28b6d2' as ToolContext['turnId'],
		workingDirectory,
		abortSignal: new AbortController().signal,
		env: {},
		log: () => {},
	}
}

function dirWith(files: Record<string, string | Buffer>): string {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-read-docs-'))
	for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
	return dir
}

function blocks(result: ToolResult): readonly ToolResultBlock[] {
	return result.content as readonly ToolResultBlock[]
}

/** A zip with deflated (or stored) entries; the checksum is left zero, the reader does not use it. */
function zip(entries: Record<string, string>, options: { declaredSize?: number } = {}): Buffer {
	const locals: Buffer[] = []
	const central: Buffer[] = []
	let offset = 0
	for (const [name, text] of Object.entries(entries)) {
		const raw = Buffer.from(text, 'utf8')
		const packed = deflateRawSync(raw)
		const nameBytes = Buffer.from(name, 'utf8')
		const size = options.declaredSize ?? raw.length
		const local = Buffer.alloc(30)
		local.writeUInt32LE(0x04034b50, 0)
		local.writeUInt16LE(8, 8)
		local.writeUInt32LE(packed.length, 18)
		local.writeUInt32LE(size, 22)
		local.writeUInt16LE(nameBytes.length, 26)
		const head = Buffer.alloc(46)
		head.writeUInt32LE(0x02014b50, 0)
		head.writeUInt16LE(8, 10)
		head.writeUInt32LE(packed.length, 20)
		head.writeUInt32LE(size, 24)
		head.writeUInt16LE(nameBytes.length, 28)
		head.writeUInt32LE(offset, 42)
		locals.push(local, nameBytes, packed)
		central.push(head, nameBytes)
		offset += 30 + nameBytes.length + packed.length
	}
	const directory = Buffer.concat(central)
	const end = Buffer.alloc(22)
	end.writeUInt32LE(0x06054b50, 0)
	end.writeUInt16LE(Object.keys(entries).length, 8)
	end.writeUInt16LE(Object.keys(entries).length, 10)
	end.writeUInt32LE(directory.length, 12)
	end.writeUInt32LE(offset, 16)
	return Buffer.concat([...locals, directory, end])
}

const DOCX = zip({
	'word/document.xml': `<?xml version="1.0"?><w:document><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Quarterly report</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Revenue grew </w:t></w:r><w:r><w:t>12 &amp; 3 percent.</w:t></w:r></w:p>
<w:p/>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Sales</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>North</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>40</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>Tab</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>separated</w:t></w:r></w:p>
</w:body></w:document>`,
})

function sheet(rows: number): string {
	let body = ''
	for (let r = 1; r <= rows; r += 1)
		body += `<row r="${r}"><c r="A${r}" t="s"><v>${r === 1 ? 0 : 1}</v></c><c r="C${r}"><f>A1*2</f><v>${r * 2}</v></c></row>`
	return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const XLSX = (rows: number): Buffer =>
	zip({
		'[Content_Types].xml':
			'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
		'_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Totals &amp; more" sheetId="1" r:id="rId1"/><sheet name="Empty" sheetId="2" r:id="rId2"/></sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
		'xl/sharedStrings.xml': `<sst xmlns="${MAIN}"><si><t>Name</t></si><si><r><t>Al</t></r><r><t>pha</t></r><rPh><t>ignored</t></rPh></si></sst>`,
		'xl/worksheets/sheet1.xml': sheet(rows),
		'xl/worksheets/sheet2.xml': `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`,
	})

const PPTX = zip({
	'ppt/presentation.xml':
		'<p:presentation><p:sldIdLst><p:sldId id="1" r:id="rId2"/><p:sldId id="2" r:id="rId1"/></p:sldIdLst></p:presentation>',
	'ppt/_rels/presentation.xml.rels':
		'<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>',
	'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Closing</a:t></a:r></a:p></p:sld>',
	'ppt/slides/slide2.xml':
		'<p:sld><a:p><a:r><a:t>Opening</a:t></a:r></a:p><a:p><a:r><a:t>Point A</a:t></a:r></a:p></p:sld>',
	'ppt/slides/_rels/slide2.xml.rels':
		'<Relationships><Relationship Id="rId1" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
	'ppt/notesSlides/notesSlide1.xml':
		'<p:notes><a:p><a:r><a:t>Say hello first</a:t></a:r></a:p><a:p><a:r><a:t>2</a:t></a:r></a:p></p:notes>',
})

const ODT = zip({
	'content.xml':
		'<office:document-content><text:h text:outline-level="2">Title</text:h><text:p>Hello<text:s text:c="2"/>there</text:p></office:document-content>',
})

describe('read of an Office document', () => {
	// A lazy `[\\s\\S]*?` regex is quadratic on tags that are opened and never closed;
	// the walk must be one pass. A regression here shows as the test timing out.
	it.each([
		['.docx', 'word/document.xml', `<w:document>${'<w:p>'.repeat(200_000)}`],
		['.docx', 'word/document.xml', `<w:document><w:p>${'<w:t>x'.repeat(200_000)}`],
		['.odt', 'content.xml', `<office:text>${'<text:p>'.repeat(200_000)}`],
		[
			'.pptx',
			'ppt/presentation.xml',
			'<p:presentation><p:sldIdLst><p:sldId r:id="r1"/></p:sldIdLst>',
		],
	])('reads a %s whose tags are never closed without hanging', async (extension, name, xml) => {
		const result = await readOfficeText(zip({ [name]: xml }), extension)
		expect(result.ok === true || result.message.length > 0).toBe(true)
	})

	it('reads a Word document: headings, paragraphs, entities, tabs and table rows', async () => {
		const dir = dirWith({ 'report.docx': DOCX })
		const result = await ReadFileTool.execute({ path: 'report.docx' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('# Quarterly report')
		expect(result.output).toContain('Revenue grew 12 & 3 percent.')
		expect(result.output).toContain('Region\tSales')
		expect(result.output).toContain('North\t40')
		expect(result.output).toContain('Tab\tseparated')
		expect(result.data).toMatchObject({ office: true })
	})

	it('reads a macro-enabled Word file as text only', async () => {
		const result = await readOfficeText(DOCX, '.docm')
		expect(result.ok && result.text).toContain('Quarterly report')
	})

	it('reads each sheet with its name, shared strings, cached formula values and counts', async () => {
		const dir = dirWith({ 'book.xlsx': XLSX(3) })
		const result = await ReadFileTool.execute({ path: 'book.xlsx' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('## Sheet: Totals & more (3 non-empty rows, 3 columns)')
		expect(result.output).toContain('Name\t\t2')
		expect(result.output).toContain('Alpha\t\t4')
		expect(result.output).not.toContain('ignored')
		expect(result.output).toContain('## Sheet: Empty (0 non-empty rows, 0 columns)')
	})

	it('reads a workbook another app wrote, an old binary workbook and a formula with no stored value', async () => {
		const spreadsheet = (name: string) =>
			readFileSync(new URL(`../__fixtures__/spreadsheets/${name}`, import.meta.url))
		const dir = dirWith({
			'prefixed.xlsx': spreadsheet('f1-prefixed.xlsx'),
			'old.xls': spreadsheet('f6.xls'),
			'bare.xlsx': spreadsheet('f4b-formulas-nocache.xlsx'),
		})
		const prefixed = await ReadFileTool.execute({ path: 'prefixed.xlsx' }, makeContext(dir))
		expect(prefixed.output).toContain('Çay\t3\t12.5\t37.5')
		const old = await ReadFileTool.execute({ path: 'old.xls' }, makeContext(dir))
		expect(old.success).toBe(true)
		expect(old.output).toContain('Çay\t3')
		const bare = await ReadFileTool.execute({ path: 'bare.xlsx' }, makeContext(dir))
		expect(bare.output).toContain('60*')
		expect(bare.output).toContain('worked out here')
	})

	it('says which cells it could not work out, so that they do not read as empty', async () => {
		const book = utils.book_new()
		const sheet = { '!ref': 'A1:B1', A1: { t: 'n', v: 2 }, B1: { t: 'z', f: 'SUBTOTAL(9,A1)' } }
		utils.book_append_sheet(book, sheet, 'S')
		const dir = dirWith({ 'total.xlsx': write(book, { type: 'buffer', bookType: 'xlsx' }) })
		const result = await ReadFileTool.execute({ path: 'total.xlsx' }, makeContext(dir))
		expect(result.output).toContain('2\t(not worked out)')
		expect(result.output).not.toContain('worked out here')
	})

	it('says plainly when a workbook cannot be read', async () => {
		const result = await readOfficeText(Buffer.from('PK\u0003\u0004 not really a package'), '.xlsx')
		expect(result.ok).toBe(false)
	})

	it('shows the first 200 rows of a sheet and says how many there are', async () => {
		const result = await readOfficeText(XLSX(500), '.xlsx')
		expect(result.ok).toBe(true)
		const text = result.ok ? result.text : ''
		expect(text).toContain('500 non-empty rows')
		expect(text).toContain('Showing the first 200 rows of 500')
		expect(text.split('\n').filter((line) => line.startsWith('Alpha')).length).toBe(199)
	})

	it('reads slides in presentation order, with notes and without the slide number', async () => {
		const result = await readOfficeText(PPTX, '.pptx')
		expect(result.ok).toBe(true)
		const text = result.ok ? result.text : ''
		expect(text.indexOf('## Slide 1\nOpening')).toBeGreaterThanOrEqual(0)
		expect(text.indexOf('Closing')).toBeGreaterThan(text.indexOf('Opening'))
		expect(text).toContain('Notes:\nSay hello first')
		expect(text).not.toContain('\n2\n')
	})

	it('reads OpenDocument text', async () => {
		const result = await readOfficeText(ODT, '.odt')
		expect(result.ok && result.text).toBe('## Title\nHello  there')
	})

	it('refuses a package that expands past its declared size', async () => {
		const bomb = zip({ 'word/document.xml': 'a'.repeat(200_000) }, { declaredSize: 10 })
		const result = await readOfficeText(bomb, '.docx')
		expect(result.ok).toBe(false)
		expect(result.ok ? '' : result.message).toContain('damaged or larger than it declares')
	})

	it('refuses a package that declares an entry beyond the size cap', async () => {
		const bomb = zip({ 'word/document.xml': 'x' }, { declaredSize: 0x7fffffff })
		const result = await readOfficeText(bomb, '.docx')
		expect(result.ok).toBe(false)
		expect(result.ok ? '' : result.message).toContain('expands to')
	})

	it('says so when a document holds no text', async () => {
		const dir = dirWith({
			'blank.docx': zip({ 'word/document.xml': '<w:document><w:body/></w:document>' }),
		})
		const result = await ReadFileTool.execute({ path: 'blank.docx' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('has no text to show')
	})

	it('windows a long document with offset and limit like any text', async () => {
		const paragraphs = Array.from(
			{ length: 50 },
			(_, i) => `<w:p><w:r><w:t>line ${i + 1}</w:t></w:r></w:p>`,
		).join('')
		const dir = dirWith({
			'long.docx': zip({
				'word/document.xml': `<w:document><w:body>${paragraphs}</w:body></w:document>`,
			}),
		})
		const result = await ReadFileTool.execute(
			{ path: 'long.docx', offset: 10, limit: 2 },
			makeContext(dir),
		)
		expect(result.success).toBe(true)
		expect(result.output).toContain('line 10')
		expect(result.output).toContain('line 11')
		expect(result.output).not.toContain('line 12')
	})
})

describe('read of a file that is not text', () => {
	it('says a one-byte non-UTF-8 file is not text instead of throwing', async () => {
		const dir = dirWith({ 'one.bin': Buffer.from([0xff]) })
		const result = await ReadFileTool.execute({ path: 'one.bin' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('not readable as text')
	})

	it('names a HEIC picture and how to convert it', async () => {
		const heic = Buffer.concat([
			Buffer.from([0, 0, 0, 24]),
			Buffer.from('ftypheic'),
			Buffer.alloc(40),
		])
		const dir = dirWith({ 'IMG_1.heic': heic })
		const result = await ReadFileTool.execute({ path: 'IMG_1.heic' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('HEIC')
		expect(result.output).toContain('sips')
	})

	it.each([
		['a.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0xff, 0xfe]), 'unzip -l'],
		['a.gz', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0xff, 0xfe]), 'gzip -dc'],
		['a.7z', Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4, 0xff, 0xfe]), '7z l'],
		['a.exe', Buffer.from([0x4d, 0x5a, 0x90, 0, 0xff, 0xfe, 0xfd]), 'Windows executable'],
	])('names %s by its bytes and gives the listing command', async (name, bytes, expected) => {
		const dir = dirWith({ [name]: bytes })
		const result = await ReadFileTool.execute({ path: name }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain(expected)
		expect(result.data).toMatchObject({ binary: true })
	})

	it('keeps a text file named .png, .docx or .gif as text', async () => {
		const dir = dirWith({ 'a.png': 'just words', 'b.docx': 'plain text', 'c.gif': 'not a gif' })
		for (const name of ['a.png', 'b.docx', 'c.gif']) {
			const result = await ReadFileTool.execute({ path: name }, makeContext(dir))
			expect(result.success).toBe(true)
			expect(result.output).toContain('→')
		}
	})
})

describe('read of a GIF and a large JPEG', () => {
	const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

	it('returns a GIF as an image/gif part', async () => {
		const dir = dirWith({ 'dot.gif': GIF })
		const result = await ReadFileTool.execute({ path: 'dot.gif' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(blocks(result).some((b) => b.type === 'image' && b.mediaType === 'image/gif')).toBe(true)
	})
})

/** Fake poppler with a text layer: page n says "text of page n"; page 2 is empty when EMPTY_PAGE=2. */
function fakePoppler(options: { pages: number; textLayer: 'text' | 'empty' | 'missing' }): string {
	const bin = mkdtempSync(join(tmpdir(), 'namzu-fake-poppler-'))
	mkdirSync(bin, { recursive: true })
	const jpeg = Buffer.from(
		'/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAGAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AJ//Z',
		'base64',
	)
	writeFileSync(join(bin, 'page.jpg'), jpeg)
	writeFileSync(
		join(bin, 'pdfinfo'),
		`#!/bin/sh\ncat >/dev/null\necho "Pages:          ${options.pages}"\n`,
	)
	writeFileSync(
		join(bin, 'pdftoppm'),
		`#!/bin/sh
first=1; last=${options.pages}; prev=""
for a in "$@"; do
  case "$prev" in -f) first=$a;; -l) last=$a;; esac
  prev=$a; prefix=$a
done
cat >/dev/null
n=$first
while [ "$n" -le "$last" ]; do cp "${join(bin, 'page.jpg')}" "$prefix-$n.jpg"; n=$((n+1)); done
`,
	)
	chmodSync(join(bin, 'pdfinfo'), 0o755)
	chmodSync(join(bin, 'pdftoppm'), 0o755)
	if (options.textLayer !== 'missing') {
		const body =
			options.textLayer === 'empty'
				? 'printf "\\f\\f"'
				: `first=1; last=${options.pages}; prev=""
for a in "$@"; do case "$prev" in -f) first=$a;; -l) last=$a;; esac; prev=$a; done
cat >/dev/null
n=$first
while [ "$n" -le "$last" ]; do printf "text of page %s\\n\\f" "$n"; n=$((n+1)); done`
		writeFileSync(join(bin, 'pdftotext'), `#!/bin/sh\n${body}\n`)
		chmodSync(join(bin, 'pdftotext'), 0o755)
	}
	return bin
}

function withPoppler(options: Parameters<typeof fakePoppler>[0]): void {
	// Only the fake directory and the system's own: a real poppler on the host must not answer.
	vi.stubEnv('PATH', `${fakePoppler(options)}${delimiter}/usr/bin${delimiter}/bin`)
}

afterEach(() => {
	vi.unstubAllEnvs()
})

describe('read of a PDF with a text layer', () => {
	const PDF = Buffer.from('%PDF-1.4\n%fake\n')

	it('returns the text of each page before the page pictures', async () => {
		withPoppler({ pages: 3, textLayer: 'text' })
		const dir = dirWith({ 'doc.pdf': PDF })
		const result = await ReadFileTool.execute({ path: 'doc.pdf', pages: '2-3' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('--- Page 2 ---\ntext of page 2')
		expect(result.output).toContain('--- Page 3 ---\ntext of page 3')
		expect(result.output).not.toContain('text of page 1')
		const parts = blocks(result)
		const firstImage = parts.findIndex((b) => b.type === 'image')
		const layer = parts.findIndex((b) => b.type === 'text' && b.text.includes('Text layer'))
		expect(layer).toBeGreaterThanOrEqual(0)
		expect(layer).toBeLessThan(firstImage)
		expect(parts.filter((b) => b.type === 'image')).toHaveLength(2)
	})

	it('says a PDF with an empty text layer is scanned and still returns its pages', async () => {
		withPoppler({ pages: 2, textLayer: 'empty' })
		const dir = dirWith({ 'scan.pdf': PDF })
		const result = await ReadFileTool.execute({ path: 'scan.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).toContain('No text layer: this PDF is scanned or image-only')
		expect(blocks(result).filter((b) => b.type === 'image')).toHaveLength(2)
	})

	it('returns the pictures without error when pdftotext is not installed', async () => {
		withPoppler({ pages: 1, textLayer: 'missing' })
		const dir = dirWith({ 'doc.pdf': PDF })
		const result = await ReadFileTool.execute({ path: 'doc.pdf' }, makeContext(dir))
		expect(result.success).toBe(true)
		expect(result.output).not.toContain('Text layer')
		expect(result.output).not.toContain('No text layer')
		expect(blocks(result).filter((b) => b.type === 'image')).toHaveLength(1)
	})

	it('still names the install commands for a scanned PDF when poppler is missing altogether', async () => {
		vi.stubEnv('PATH', mkdtempSync(join(tmpdir(), 'namzu-empty-path-')))
		const dir = dirWith({ 'doc.pdf': makePdf([{}]) })
		const result = await ReadFileTool.execute({ path: 'doc.pdf', pages: '1' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('brew install poppler')
		expect(result.output).toContain('winget install')
	})

	it('keeps the pages rules: more than ten pages needs a range', async () => {
		withPoppler({ pages: 12, textLayer: 'text' })
		const dir = dirWith({ 'big.pdf': PDF })
		const result = await ReadFileTool.execute({ path: 'big.pdf' }, makeContext(dir))
		expect(result.success).toBe(false)
		expect(result.output).toContain('12 pages')
		expect(result.output).toContain('pages parameter')
	})
})
