import { deflateSync } from 'node:zlib'
import JSZip from 'jszip'

/** Small, valid documents for the tests and the real check, built from plain parts. */

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const esc = (text: string) =>
	text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff
	for (const byte of bytes) {
		crc ^= byte
		for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
	}
	return (crc ^ 0xffffffff) >>> 0
}

/** A solid-colour PNG of `width` x `height`, with a lighter stripe so it reads as a picture. */
export function makePng(width: number, height: number, rgb: [number, number, number]): Uint8Array {
	const rows: number[] = []
	for (let y = 0; y < height; y += 1) {
		rows.push(0)
		for (let x = 0; x < width; x += 1) {
			const stripe = Math.floor(x / 12 + y / 12) % 2 === 0
			for (const channel of rgb) rows.push(stripe ? channel : Math.min(255, channel + 70))
		}
	}
	const chunk = (type: string, data: Uint8Array) => {
		const out = new Uint8Array(12 + data.length)
		const view = new DataView(out.buffer)
		view.setUint32(0, data.length)
		for (let index = 0; index < 4; index += 1) out[4 + index] = type.charCodeAt(index)
		out.set(data, 8)
		view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
		return out
	}
	const header = new Uint8Array(13)
	const view = new DataView(header.buffer)
	view.setUint32(0, width)
	view.setUint32(4, height)
	header[8] = 8
	header[9] = 2
	const parts = [
		Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(Uint8Array.from(rows))),
		chunk('IEND', new Uint8Array()),
	]
	const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
	let at = 0
	for (const part of parts) {
		all.set(part, at)
		at += part.length
	}
	return all
}

async function pack(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
	const zip = new JSZip()
	for (const [name, body] of Object.entries(files)) zip.file(name, body)
	return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

const paragraph = (text: string, run = '') =>
	`<w:p><w:r>${run ? `<w:rPr>${run}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`

export interface DocxOptions {
	/** Text a hostile file might hide as markup; it must be drawn as plain words. */
	hostile?: boolean
}

export async function makeDocx(options: DocxOptions = {}): Promise<Uint8Array> {
	const png = makePng(240, 90, [47, 111, 237])
	const body = [
		paragraph('Quarterly report', '<w:b/><w:sz w:val="44"/>'),
		paragraph('Revenue grew in every region.'),
		`<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bold words</w:t></w:r><w:r><w:t xml:space="preserve"> and </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>italic words</w:t></w:r></w:p>`,
		`<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>` +
			['Region|Total', 'North|120', 'South|98']
				.map(
					(row) =>
						`<w:tr>${row
							.split('|')
							.map(
								(cell) =>
									`<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${paragraph(cell)}</w:tc>`,
							)
							.join('')}</w:tr>`,
				)
				.join('') +
			'</w:tbl>',
		`<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="2286000" cy="857250"/><wp:docPr id="1" name="Picture 1" descr="A blue banner"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="banner.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2286000" cy="857250"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
		...(options.hostile
			? [
					paragraph('<script>document.title = "pwned"</script>'),
					paragraph('<img src="http://example.invalid/x.png" onerror="document.title=1">'),
					`<w:p><w:hyperlink r:id="rId6"><w:r><w:t>external link</w:t></w:r></w:hyperlink></w:p>`,
					`<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><wp:docPr id="2" name="remote"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="r"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="rId7"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
				]
			: []),
		'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
	].join('')
	return pack({
		'[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
		'_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
		'word/document.xml': `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}</w:body></w:document>`,
		'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/banner.png"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://example.invalid/phish" TargetMode="External"/><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://example.invalid/track.png" TargetMode="External"/></Relationships>`,
		'word/media/banner.png': png,
	})
}

export async function makeXlsx(): Promise<Uint8Array> {
	const sheet = (rows: string) =>
		`${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`
	const sales = [
		`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>`,
		`<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>120</v></c><c r="C2" s="1"><v>45292</v></c><c r="D2"><f>B2*2</f><v>240</v></c></row>`,
		`<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3"><v>98.5</v></c><c r="C3" s="1"><v>45323</v></c><c r="D3"><f>B3*2</f><v>197</v></c></row>`,
		`<row r="4"><c r="A4" t="inlineStr"><is><t>East</t></is></c><c r="B4"><v>0.1</v></c><c r="C4" s="1"><v>45352.5</v></c><c r="D4" s="2"><v>0.256</v></c></row>`,
	].join('')
	const notes = `<row r="1"><c r="A1" t="inlineStr"><is><t>Note</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Second sheet content</t></is></c></row>`
	return pack({
		'[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
		'_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		'xl/workbook.xml': `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`,
		'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
		'xl/sharedStrings.xml': `${XML}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Region</t></si><si><t>Total</t></si><si><t>Date</t></si><si><t>Double</t></si><si><t>North</t></si><si><r><t>Sou</t></r><r><t>th</t></r></si></sst>`,
		'xl/styles.xml': `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
		'xl/worksheets/sheet1.xml': sheet(sales),
		'xl/worksheets/sheet2.xml': sheet(notes),
	})
}

export async function makePptx(): Promise<Uint8Array> {
	const png = makePng(320, 180, [214, 90, 49])
	const text = (
		id: number,
		name: string,
		ph: string,
		x: number,
		y: number,
		cx: number,
		cy: number,
		paras: string,
	) =>
		`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/>${paras}</p:txBody></p:sp>`
	const para = (value: string, attrs = '', props = '') =>
		`<a:p>${props}<a:r><a:rPr lang="en-US" ${attrs}/><a:t>${esc(value)}</a:t></a:r></a:p>`
	const slide = (shapes: string) =>
		`${XML}<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:sld>`
	const slides = [
		slide(
			text(
				2,
				'Title',
				'<p:ph type="ctrTitle"/>',
				914400,
				1600000,
				7315200,
				1200000,
				para('Launch plan', 'sz="4400" b="1"', '<a:pPr algn="ctr"/>'),
			) +
				text(
					3,
					'Sub',
					'<p:ph type="subTitle" idx="1"/>',
					914400,
					3000000,
					7315200,
					700000,
					para('Spring release', 'sz="2400"', '<a:pPr algn="ctr"/>'),
				),
		),
		slide(
			text(
				2,
				'Title',
				'<p:ph type="title"/>',
				457200,
				300000,
				8229600,
				800000,
				para('What ships', 'sz="3200" b="1"'),
			) +
				text(
					3,
					'Body',
					'<p:ph idx="1"/>',
					457200,
					1300000,
					8229600,
					2800000,
					['Faster start', 'Cleaner files', 'Better previews']
						.map(
							(line) =>
								`<a:p><a:pPr><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="en-US" sz="2400"/><a:t>${line}</a:t></a:r></a:p>`,
						)
						.join(''),
				),
		),
		slide(
			text(
				2,
				'Title',
				'<p:ph type="title"/>',
				457200,
				300000,
				8229600,
				800000,
				para('The picture', 'sz="3200" b="1"'),
			) +
				`<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture" descr="An orange banner"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="2286000" y="1400000"/><a:ext cx="4572000" cy="2571750"/></a:xfrm></p:spPr></p:pic>`,
		),
	]
	const files: Record<string, string | Uint8Array> = {
		'[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>`,
		'_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
		'ppt/presentation.xml': `${XML}<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst><p:sldId id="256" r:id="rId11"/><p:sldId id="257" r:id="rId12"/><p:sldId id="258" r:id="rId13"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
		'ppt/_rels/presentation.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[1, 2, 3].map((n) => `<Relationship Id="rId1${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`).join('')}</Relationships>`,
		'ppt/slides/_rels/slide3.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>`,
		'ppt/media/image1.png': png,
	}
	slides.forEach((xml, index) => {
		files[`ppt/slides/slide${index + 1}.xml`] = xml
	})
	return pack(files)
}

/** A PDF of `pages` pages in the standard Helvetica face, each with a heading and a line of text. */
export function makePdf(pages = 2): Uint8Array {
	const objects: string[] = []
	const add = (body: string) => {
		objects.push(body)
		return objects.length
	}
	const catalog = add('')
	const tree = add('')
	const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
	const kids: number[] = []
	for (let page = 1; page <= pages; page += 1) {
		const content = `BT /F1 28 Tf 72 700 Td (Annual summary - page ${page}) Tj ET\nBT /F1 14 Tf 72 660 Td (Revenue grew in every region.) Tj ET\n0.2 0.4 0.9 rg 72 520 300 100 re f`
		const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
		kids.push(
			add(
				`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Contents ${stream} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`,
			),
		)
	}
	objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`
	objects[tree - 1] =
		`<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`
	let out = '%PDF-1.4\n'
	const offsets: number[] = []
	objects.forEach((body, index) => {
		offsets.push(out.length)
		out += `${index + 1} 0 obj\n${body}\nendobj\n`
	})
	const xref = out.length
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
	out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
	return new TextEncoder().encode(out)
}

export const OLE_HEADER = Uint8Array.from([
	0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0,
])

/** A package that unpacks to far more than its size, to check the limit. */
export async function makeZipBomb(megabytes: number): Promise<Uint8Array> {
	return pack({ 'word/document.xml': new Uint8Array(megabytes * 1024 * 1024) })
}
