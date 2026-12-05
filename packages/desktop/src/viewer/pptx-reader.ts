import {
	type XmlParser,
	all,
	attr,
	browserParser,
	child,
	children,
	localName,
	prefixedAttr,
} from './xml.js'
import { ViewerRefusal, openZip, readBytes, readText, resolvePart } from './zip.js'

export const MAX_SLIDES = 200
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_IMAGES_TOTAL = 48 * 1024 * 1024

export interface Run {
	text: string
	/** Points. */
	size?: number
	bold?: boolean
	italic?: boolean
	color?: string
}

export interface Paragraph {
	align: 'left' | 'center' | 'right' | 'justify'
	level: number
	bullet?: string
	runs: Run[]
}

interface Box {
	/** English Metric Units, as the file has them. */
	x: number
	y: number
	w: number
	h: number
	rotation?: number
}

export type SlideItem =
	| (Box & {
			kind: 'text'
			paragraphs: Paragraph[]
			fill?: string
			shape: 'rect' | 'ellipse' | 'round'
			title: boolean
	  })
	| (Box & { kind: 'picture'; src: string; alt: string })
	| (Box & { kind: 'table'; rows: string[][] })

export interface Slide {
	background?: string
	items: SlideItem[]
}

export interface Presentation {
	width: number
	height: number
	slides: Slide[]
	/** Slides the file has beyond the ones read. */
	omitted: number
}

const IMAGE_TYPES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	bmp: 'image/bmp',
	webp: 'image/webp',
}

function folderOf(path: string): string {
	return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

function relsPathOf(part: string): string {
	return `${folderOf(part)}/_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`
}

async function readRels(
	zip: Awaited<ReturnType<typeof openZip>>,
	part: string,
	parse: XmlParser,
): Promise<Map<string, { type: string; target: string }>> {
	const out = new Map<string, { type: string; target: string }>()
	const text = await readText(zip, relsPathOf(part))
	if (!text) return out
	for (const rel of all(parse(text), 'Relationship')) {
		const id = attr(rel, 'Id')
		const target = attr(rel, 'Target')
		if (!id || !target || attr(rel, 'TargetMode') === 'External') continue
		out.set(id, { type: attr(rel, 'Type') ?? '', target: resolvePart(folderOf(part), target) })
	}
	return out
}

function hex(element: Element | undefined): string | undefined {
	const fill = child(element, 'solidFill')
	const color = fill ? children(fill)[0] : undefined
	if (!color || localName(color) !== 'srgbClr') return undefined
	const value = attr(color, 'val')
	return value && /^[0-9a-fA-F]{6}$/.test(value) ? `#${value}` : undefined
}

function offsetOf(properties: Element | undefined): Box | undefined {
	const xfrm = child(properties, 'xfrm')
	const off = child(xfrm, 'off')
	const ext = child(xfrm, 'ext')
	if (!xfrm || !off || !ext) return undefined
	const box: Box = {
		x: Number(attr(off, 'x') ?? 0),
		y: Number(attr(off, 'y') ?? 0),
		w: Number(attr(ext, 'cx') ?? 0),
		h: Number(attr(ext, 'cy') ?? 0),
	}
	const rot = Number(attr(xfrm, 'rot') ?? 0)
	if (rot) box.rotation = rot / 60000
	return Object.values(box).every((n) => typeof n !== 'number' || Number.isFinite(n))
		? box
		: undefined
}

interface Placeholder {
	type: string
	index?: string
}

function placeholderOf(shape: Element): Placeholder | undefined {
	const holder = all(child(shape, 'nvSpPr') ?? shape, 'ph')[0]
	if (!holder) return undefined
	return { type: attr(holder, 'type') ?? 'body', index: attr(holder, 'idx') }
}

function inherited(doc: Document | undefined, wanted: Placeholder): Box | undefined {
	if (!doc) return undefined
	for (const shape of all(doc, 'sp')) {
		const found = placeholderOf(shape)
		if (!found) continue
		const same =
			(wanted.index !== undefined && found.index === wanted.index) ||
			(found.type === wanted.type && (wanted.index === undefined || found.index === undefined))
		if (same) {
			const box = offsetOf(child(shape, 'spPr'))
			if (box) return box
		}
	}
	return undefined
}

function paragraphsOf(body: Element | undefined, defaultSize: number, bold: boolean): Paragraph[] {
	if (!body) return []
	const paragraphs: Paragraph[] = []
	for (const p of children(body, 'p')) {
		const props = child(p, 'pPr')
		const algn = attr(props, 'algn')
		const align =
			algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : 'left'
		const level = Number(attr(props, 'lvl') ?? 0) || 0
		const char = attr(child(props, 'buChar'), 'char')
		const runs: Run[] = []
		for (const part of children(p)) {
			const name = localName(part)
			if (name === 'br') {
				runs.push({ text: '\n' })
				continue
			}
			if (name !== 'r' && name !== 'fld') continue
			const text = child(part, 't')?.textContent ?? ''
			if (text === '') continue
			const rPr = child(part, 'rPr')
			const size = Number(attr(rPr, 'sz'))
			const run: Run = { text, size: Number.isFinite(size) && size > 0 ? size / 100 : defaultSize }
			if (attr(rPr, 'b') === '1' || (bold && attr(rPr, 'b') !== '0')) run.bold = true
			if (attr(rPr, 'i') === '1') run.italic = true
			const color = hex(rPr)
			if (color) run.color = color
			runs.push(run)
		}
		paragraphs.push({ align, level, ...(char ? { bullet: char } : {}), runs })
	}
	return paragraphs.some((p) => p.runs.length > 0) ? paragraphs : []
}

/**
 * A presentation as positions, text and pictures. Slide order, text runs, sizes, colours, pictures
 * and plain tables are read; animations, charts and theme colours are not.
 */
export async function readPptx(
	bytes: ArrayBuffer | Uint8Array,
	parse: XmlParser = browserParser,
): Promise<Presentation> {
	const zip = await openZip(bytes)
	const presentationText = await readText(zip, 'ppt/presentation.xml')
	if (presentationText === undefined) throw new ViewerRefusal('This is not a presentation.')
	const presentation = parse(presentationText)
	const size = all(presentation, 'sldSz')[0]
	const width = Number(attr(size, 'cx')) || 9_144_000
	const height = Number(attr(size, 'cy')) || 5_143_500
	const rels = await readRels(zip, 'ppt/presentation.xml', parse)
	const order = all(presentation, 'sldId')
		.map((id) => rels.get(prefixedAttr(id, 'id') ?? '')?.target)
		.filter((target): target is string => typeof target === 'string')
	let imageBudget = MAX_IMAGES_TOTAL
	const slides: Slide[] = []
	for (const part of order.slice(0, MAX_SLIDES)) {
		const text = await readText(zip, part)
		if (text === undefined) continue
		const doc = parse(text)
		const slideRels = await readRels(zip, part, parse)
		let layoutDoc: Document | undefined
		let masterDoc: Document | undefined
		const layoutPart = [...slideRels.values()].find((rel) =>
			rel.type.endsWith('/slideLayout'),
		)?.target
		if (layoutPart) {
			const layoutText = await readText(zip, layoutPart)
			if (layoutText) layoutDoc = parse(layoutText)
			const masterPart = [...(await readRels(zip, layoutPart, parse)).values()].find((rel) =>
				rel.type.endsWith('/slideMaster'),
			)?.target
			const masterText = masterPart ? await readText(zip, masterPart) : undefined
			if (masterText) masterDoc = parse(masterText)
		}
		const background =
			hex(all(doc, 'bgPr')[0]) ??
			hex(all(layoutDoc ?? doc, 'bgPr')[0]) ??
			hex(all(masterDoc ?? doc, 'bgPr')[0])
		const items: SlideItem[] = []
		const tree = all(doc, 'spTree')[0]
		const visit = async (node: Element, map: (box: Box) => Box) => {
			for (const shape of children(node)) {
				const name = localName(shape)
				if (name === 'grpSp') {
					const props = child(shape, 'grpSpPr')
					const xfrm = child(props, 'xfrm')
					const off = child(xfrm, 'off')
					const ext = child(xfrm, 'ext')
					const chOff = child(xfrm, 'chOff')
					const chExt = child(xfrm, 'chExt')
					if (
						off &&
						ext &&
						chOff &&
						chExt &&
						Number(attr(chExt, 'cx')) &&
						Number(attr(chExt, 'cy'))
					) {
						const sx = Number(attr(ext, 'cx')) / Number(attr(chExt, 'cx'))
						const sy = Number(attr(ext, 'cy')) / Number(attr(chExt, 'cy'))
						const inner = (box: Box): Box =>
							map({
								...box,
								x: Number(attr(off, 'x')) + (box.x - Number(attr(chOff, 'x'))) * sx,
								y: Number(attr(off, 'y')) + (box.y - Number(attr(chOff, 'y'))) * sy,
								w: box.w * sx,
								h: box.h * sy,
							})
						await visit(shape, inner)
					} else await visit(shape, map)
					continue
				}
				if (name === 'sp') {
					const holder = placeholderOf(shape)
					const properties = child(shape, 'spPr')
					const own = offsetOf(properties)
					const box =
						own ??
						(holder ? (inherited(layoutDoc, holder) ?? inherited(masterDoc, holder)) : undefined)
					if (!box) continue
					const title = holder?.type === 'title' || holder?.type === 'ctrTitle'
					const paragraphs = paragraphsOf(
						child(shape, 'txBody'),
						title ? 32 : holder ? 20 : 18,
						title,
					)
					const fill = hex(properties)
					if (paragraphs.length === 0 && !fill) continue
					const geometry = attr(child(properties, 'prstGeom'), 'prst')
					items.push({
						kind: 'text',
						...map(box),
						paragraphs,
						...(fill ? { fill } : {}),
						shape: geometry === 'ellipse' ? 'ellipse' : geometry === 'roundRect' ? 'round' : 'rect',
						title,
					})
				} else if (name === 'pic') {
					const box = offsetOf(child(shape, 'spPr'))
					const embed = prefixedAttr(all(shape, 'blip')[0], 'embed')
					const target = embed ? slideRels.get(embed)?.target : undefined
					const type = target
						? IMAGE_TYPES[target.slice(target.lastIndexOf('.') + 1).toLowerCase()]
						: undefined
					if (!box || !target || !type || imageBudget <= 0) continue
					const data = await readBytes(zip, target, MAX_IMAGE_BYTES)
					if (!data) continue
					imageBudget -= data.length
					items.push({
						kind: 'picture',
						...map(box),
						src: `data:${type};base64,${toBase64(data)}`,
						alt: attr(all(shape, 'cNvPr')[0], 'descr') ?? '',
					})
				} else if (name === 'graphicFrame') {
					const xfrm = child(shape, 'xfrm')
					const off = child(xfrm, 'off')
					const ext = child(xfrm, 'ext')
					const table = all(shape, 'tbl')[0]
					if (!off || !ext || !table) continue
					const rows = children(table, 'tr').map((tr) =>
						children(tr, 'tc').map((tc) =>
							all(tc, 't')
								.map((t) => t.textContent ?? '')
								.join(' '),
						),
					)
					items.push({
						kind: 'table',
						...map({
							x: Number(attr(off, 'x')),
							y: Number(attr(off, 'y')),
							w: Number(attr(ext, 'cx')),
							h: Number(attr(ext, 'cy')),
						}),
						rows,
					})
				}
			}
		}
		if (tree) await visit(tree, (box) => box)
		slides.push({ ...(background ? { background } : {}), items })
	}
	if (slides.length === 0 && order.length === 0)
		throw new ViewerRefusal('This presentation has no slides.')
	return { width, height, slides, omitted: Math.max(0, order.length - slides.length) }
}

function toBase64(bytes: Uint8Array): string {
	let binary = ''
	for (let index = 0; index < bytes.length; index += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
	return btoa(binary)
}
