import PptxGenJS from 'pptxgenjs'
import {
	OfficeError,
	brokenPart,
	openZip,
	outputPath,
	paragraphs,
	partNames,
	readSpec,
	replaceInParts,
	say,
	writeAtomic,
} from './common.js'

type Slide =
	| { layout: 'title'; title: string; subtitle?: string; notes?: string }
	| { layout?: 'bullets'; title: string; bullets: string[]; notes?: string }
	| { layout: 'text'; title: string; text: string; notes?: string }
	| { layout: 'table'; title: string; header?: string[]; rows: string[][]; notes?: string }

interface SlidesSpec {
	title?: string
	font?: string
	slides: Slide[]
}

const INK = '1F2937'
const ACCENT = '2563EB'

function validate(spec: unknown): SlidesSpec {
	const s = spec as SlidesSpec
	if (!s || typeof s !== 'object' || !Array.isArray(s.slides) || s.slides.length === 0) {
		throw new OfficeError('The description needs a "slides" list with at least one slide.')
	}
	for (const [i, sl] of s.slides.entries()) {
		const layout = sl.layout ?? 'bullets'
		if (!['title', 'bullets', 'text', 'table'].includes(layout)) {
			throw new OfficeError(`Slide ${i + 1} has an unknown layout "${layout}".`)
		}
		if (typeof sl.title !== 'string' || sl.title === '')
			throw new OfficeError(`Slide ${i + 1} needs a title.`)
		if (layout === 'bullets' && !Array.isArray((sl as { bullets?: unknown }).bullets)) {
			throw new OfficeError(`Slide ${i + 1} needs "bullets".`)
		}
		if (layout === 'table') {
			const t = sl as Extract<Slide, { layout: 'table' }>
			const width = (t.header ?? t.rows?.[0] ?? []).length
			if (!Array.isArray(t.rows) || t.rows.some((r) => r.length !== width)) {
				throw new OfficeError(`Slide ${i + 1}: every table row needs ${width} cells.`)
			}
		}
	}
	return s
}

export async function buildSlides(specInput: unknown): Promise<Uint8Array> {
	const spec = validate(specInput)
	const font = spec.font ?? 'Calibri'
	const pres = new (PptxGenJS as unknown as new () => PptxGenJS.default)()
	pres.layout = 'LAYOUT_WIDE' // 13.33 x 7.5 in
	pres.author = 'Namzu'
	if (spec.title) pres.title = spec.title
	for (const s of spec.slides) {
		const slide = pres.addSlide()
		const layout = s.layout ?? 'bullets'
		if (layout === 'title') {
			const t = s as Extract<Slide, { layout: 'title' }>
			slide.background = { color: INK }
			slide.addText(t.title, {
				x: 0.8,
				y: 2.4,
				w: 11.7,
				h: 1.6,
				fontFace: font,
				fontSize: 44,
				bold: true,
				color: 'FFFFFF',
				fit: 'shrink',
			})
			if (t.subtitle)
				slide.addText(t.subtitle, {
					x: 0.8,
					y: 4.1,
					w: 11.7,
					h: 1,
					fontFace: font,
					fontSize: 24,
					color: 'D1D5DB',
					fit: 'shrink',
				})
		} else {
			slide.addShape(pres.ShapeType.rect, {
				x: 0,
				y: 0,
				w: 0.25,
				h: 7.5,
				fill: { color: ACCENT },
				line: { color: ACCENT },
			})
			slide.addText(s.title, {
				x: 0.7,
				y: 0.4,
				w: 12,
				h: 0.9,
				fontFace: font,
				fontSize: 32,
				bold: true,
				color: INK,
				fit: 'shrink',
			})
			if (layout === 'bullets') {
				const b = s as Extract<Slide, { layout?: 'bullets' }>
				slide.addText(
					b.bullets.map((text) => ({ text, options: { bullet: true, breakLine: true } })),
					{
						x: 0.7,
						y: 1.5,
						w: 12,
						h: 5.4,
						fontFace: font,
						fontSize: 22,
						color: INK,
						valign: 'top',
						paraSpaceAfter: 10,
						fit: 'shrink',
					},
				)
			} else if (layout === 'text') {
				const t = s as Extract<Slide, { layout: 'text' }>
				slide.addText(t.text, {
					x: 0.7,
					y: 1.5,
					w: 12,
					h: 5.4,
					fontFace: font,
					fontSize: 22,
					color: INK,
					valign: 'top',
					fit: 'shrink',
				})
			} else {
				const t = s as Extract<Slide, { layout: 'table' }>
				const head =
					t.header?.map((text) => ({
						text,
						options: { bold: true, fill: { color: 'E5E7EB' }, color: INK },
					})) ?? []
				const body = t.rows.map((r) =>
					r.map((text) => ({ text: String(text), options: { color: INK } })),
				)
				slide.addTable([...(head.length ? [head] : []), ...body], {
					x: 0.7,
					y: 1.5,
					w: 12,
					fontFace: font,
					fontSize: 16,
					border: { type: 'solid', color: 'D1D5DB', pt: 1 },
				})
			}
		}
		if (s.notes) slide.addNotes(s.notes)
	}
	const out = (await pres.write({ outputType: 'nodebuffer' })) as Buffer
	return new Uint8Array(out)
}

const SLIDE_PART = /^ppt\/slides\/slide\d+\.xml$/

export async function readSlides(path: string): Promise<string[]> {
	const zip = await openZip(path)
	const parts = partNames(zip, SLIDE_PART)
	if (parts.length === 0) throw new OfficeError(`${path} has no slides; it is not a presentation.`)
	const out: string[] = []
	for (const [i, name] of parts.entries()) {
		out.push(`## Slide ${i + 1}`)
		const xml = (await zip.file(name)?.async('string')) ?? ''
		for (const line of paragraphs(xml, 'a')) if (line.trim()) out.push(line)
	}
	return out
}

export async function checkSlides(path: string): Promise<string> {
	const zip = await openZip(path)
	const parts = partNames(zip, SLIDE_PART)
	if (parts.length === 0 || !zip.file('ppt/presentation.xml'))
		throw new OfficeError(`${path} is not a presentation.`)
	const bad = await brokenPart(zip)
	if (bad) throw new OfficeError(`${path} is damaged: ${bad} does not parse.`)
	return `ok: ${path} opens, ${parts.length} slide${parts.length === 1 ? '' : 's'}`
}

export async function main(argv: string[]): Promise<void> {
	const [cmd, a, b, c] = argv
	if (cmd === 'make') {
		const out = outputPath(b, '.pptx')
		writeAtomic(out, await buildSlides(readSpec(a ?? '')))
		say(await checkSlides(out))
	} else if (cmd === 'read') {
		for (const line of await readSlides(a ?? '')) say(line)
	} else if (cmd === 'replace') {
		const n = await replaceInParts(a ?? '', SLIDE_PART, 'a', b ?? '', c ?? '')
		if (n === 0)
			throw new OfficeError(
				'That text was not found inside a single piece of text. Read the file, then rebuild it with `make`.',
			)
		say(`changed ${n} place${n === 1 ? '' : 's'}`)
		say(await checkSlides(a ?? ''))
	} else if (cmd === 'check') {
		say(await checkSlides(a ?? ''))
	} else {
		throw new OfficeError(
			'Use: make <description.json> <out.pptx> | read <file.pptx> | replace <file.pptx> <find> <with> | check <file.pptx>',
		)
	}
}
