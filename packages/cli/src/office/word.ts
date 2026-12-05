import {
	AlignmentType,
	Document,
	HeadingLevel,
	LevelFormat,
	Packer,
	Paragraph,
	Table,
	TableCell,
	TableRow,
	TextRun,
	WidthType,
} from 'docx'
import {
	OfficeError,
	brokenPart,
	openZip,
	outputPath,
	paragraphs,
	readSpec,
	replaceInParts,
	say,
	writeAtomic,
} from './common.js'

type Block =
	| { type: 'heading'; level?: number; text: string }
	| { type: 'paragraph'; text: string; align?: 'left' | 'center' | 'right' | 'justify' }
	| { type: 'bullets'; items: string[] }
	| { type: 'numbered'; items: string[] }
	| { type: 'table'; header?: string[]; rows: string[][] }
	| { type: 'pagebreak' }

interface WordSpec {
	title?: string
	subtitle?: string
	/** Size of the title in points (8 to 96); the style's own size when absent. */
	titleSize?: number
	font?: string
	blocks: Block[]
}

const HEADINGS = [
	HeadingLevel.HEADING_1,
	HeadingLevel.HEADING_2,
	HeadingLevel.HEADING_3,
	HeadingLevel.HEADING_4,
]

/** `**bold**` and `*italic*` inside one line of text become runs. */
export function runs(text: string, base: { bold?: boolean; size?: number } = {}): TextRun[] {
	const out: TextRun[] = []
	for (const part of String(text).split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g)) {
		if (part === '') continue
		if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
			out.push(new TextRun({ text: part.slice(2, -2), ...base, bold: true }))
		} else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
			out.push(new TextRun({ text: part.slice(1, -1), ...base, italics: true }))
		} else out.push(new TextRun({ text: part, ...base }))
	}
	return out
}

const ALIGN = {
	left: AlignmentType.LEFT,
	center: AlignmentType.CENTER,
	right: AlignmentType.RIGHT,
	justify: AlignmentType.JUSTIFIED,
} as const

function validate(spec: unknown): WordSpec {
	const s = spec as WordSpec
	if (!s || typeof s !== 'object' || !Array.isArray(s.blocks)) {
		throw new OfficeError('The description needs a "blocks" list.')
	}
	if (
		s.titleSize !== undefined &&
		(typeof s.titleSize !== 'number' || !(s.titleSize >= 8 && s.titleSize <= 96))
	) {
		throw new OfficeError('"titleSize" is a size in points between 8 and 96.')
	}
	for (const [i, b] of s.blocks.entries()) {
		const type = (b as { type?: string })?.type
		if (
			!['heading', 'paragraph', 'bullets', 'numbered', 'table', 'pagebreak'].includes(type ?? '')
		) {
			throw new OfficeError(`Block ${i + 1} has an unknown type "${type}".`)
		}
		if (type === 'table') {
			const t = b as Extract<Block, { type: 'table' }>
			if (!Array.isArray(t.rows)) throw new OfficeError(`Block ${i + 1} (table) needs "rows".`)
			const width = (t.header ?? t.rows[0] ?? []).length
			for (const row of t.rows) {
				if (row.length !== width) {
					throw new OfficeError(`Block ${i + 1} (table): every row needs ${width} cells.`)
				}
			}
		}
	}
	return s
}

export async function buildWord(specInput: unknown): Promise<Uint8Array> {
	const spec = validate(specInput)
	const children: (Paragraph | Table)[] = []
	let listNo = 0
	if (spec.title) {
		children.push(
			new Paragraph({
				heading: HeadingLevel.TITLE,
				children: runs(
					spec.title,
					spec.titleSize ? { size: Math.round(spec.titleSize * 2), bold: true } : {},
				),
			}),
		)
	}
	if (spec.subtitle) {
		children.push(new Paragraph({ children: runs(spec.subtitle, {}), spacing: { after: 200 } }))
	}
	for (const b of spec.blocks) {
		if (b.type === 'heading') {
			const level = Math.min(Math.max(Math.trunc(b.level ?? 1), 1), 4)
			children.push(new Paragraph({ heading: HEADINGS[level - 1], children: runs(b.text) }))
		} else if (b.type === 'paragraph') {
			children.push(
				new Paragraph({
					children: runs(b.text),
					spacing: { after: 120 },
					...(b.align ? { alignment: ALIGN[b.align] } : {}),
				}),
			)
		} else if (b.type === 'bullets') {
			for (const item of b.items) {
				children.push(new Paragraph({ children: runs(item), bullet: { level: 0 } }))
			}
		} else if (b.type === 'numbered') {
			listNo++
			for (const item of b.items) {
				children.push(
					new Paragraph({
						children: runs(item),
						numbering: { reference: 'numbers', level: 0, instance: listNo },
					}),
				)
			}
		} else if (b.type === 'table') {
			const cell = (text: string, head: boolean) =>
				new TableCell({
					children: [new Paragraph({ children: runs(String(text), head ? { bold: true } : {}) })],
					...(head ? { shading: { fill: 'E7E6E6' } } : {}),
				})
			const rows = [
				...(b.header
					? [new TableRow({ tableHeader: true, children: b.header.map((h) => cell(h, true)) })]
					: []),
				...b.rows.map((r) => new TableRow({ children: r.map((c) => cell(c, false)) })),
			]
			children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }))
			children.push(new Paragraph({ children: [] }))
		} else if (b.type === 'pagebreak') {
			children.push(new Paragraph({ pageBreakBefore: true, children: [] }))
		}
	}
	const font = spec.font ?? 'Calibri'
	const doc = new Document({
		creator: 'Namzu',
		...(spec.title ? { title: spec.title } : {}),
		styles: { default: { document: { run: { font, size: 22 } } } },
		numbering: {
			config: [
				{
					reference: 'numbers',
					levels: [
						{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.START },
					],
				},
			],
		},
		sections: [{ children }],
	})
	return new Uint8Array(await Packer.toBuffer(doc))
}

export async function readWord(path: string): Promise<string[]> {
	const zip = await openZip(path)
	const xml = await zip.file('word/document.xml')?.async('string')
	if (xml === undefined)
		throw new OfficeError(`${path} has no document body; it is not a Word file.`)
	return paragraphs(xml, 'w')
}

export async function checkWord(path: string): Promise<string> {
	const zip = await openZip(path)
	if (!zip.file('word/document.xml')) throw new OfficeError(`${path} is not a Word file.`)
	const bad = await brokenPart(zip)
	if (bad) throw new OfficeError(`${path} is damaged: ${bad} does not parse.`)
	const text = await readWord(path)
	const words = text.join(' ').split(/\s+/).filter(Boolean).length
	const tables =
		((await zip.file('word/document.xml')?.async('string')) ?? '').split('<w:tbl>').length - 1
	return `ok: ${path} opens, ${text.filter((t) => t.trim()).length} paragraphs, ${words} words, ${tables} tables`
}

export async function main(argv: string[]): Promise<void> {
	const [cmd, a, b, c] = argv
	if (cmd === 'make') {
		const out = outputPath(b, '.docx')
		writeAtomic(out, await buildWord(readSpec(a ?? '')))
		say(await checkWord(out))
	} else if (cmd === 'read') {
		for (const line of await readWord(a ?? '')) say(line)
	} else if (cmd === 'replace') {
		const n = await replaceInParts(
			a ?? '',
			/^word\/(document|header\d*|footer\d*)\.xml$/,
			'w',
			b ?? '',
			c ?? '',
		)
		if (n === 0) {
			throw new OfficeError(
				'That text was not found inside a single piece of text. Read the file, then rebuild it with `make`.',
			)
		}
		say(`changed ${n} place${n === 1 ? '' : 's'}`)
		say(await checkWord(a ?? ''))
	} else if (cmd === 'check') {
		say(await checkWord(a ?? ''))
	} else {
		throw new OfficeError(
			'Use: make <description.json> <out.docx> | read <file.docx> | replace <file.docx> <find> <with> | check <file.docx>',
		)
	}
}
