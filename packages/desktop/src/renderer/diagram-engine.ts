// The diagram renderer. This module is loaded the first time a reply holds a diagram, never at the
// start. A diagram is drawn inside a hidden frame that may load nothing, at the library's strictest
// level, and only the cleaned drawing comes out of it.
import mermaid from 'mermaid'
import { cleanDrawing } from './diagram-svg.js'

/** A diagram longer than this, or with more lines between its shapes, stays source. */
export const SOURCE_LIMIT = 20_000
const EDGE_LIMIT = 400
/** A chart over time is laid out as wide as this, about a reply, so its words stay readable. */
const TIMELINE_WIDTH = 640
const TIMEOUT_MS = 30_000

/** Settings a diagram's own text may not change. */
const LOCKED = (
	'secure securityLevel startOnLoad maxTextSize maxEdges suppressErrorRendering htmlLabels ' +
	'dompurifyConfig themeCSS fontFamily altFontFamily fontSize themeVariables theme layout look'
).split(' ')

export interface Drawing {
	svg: SVGSVGElement
	width: number
	height: number
	/** Its labels, in the order they are drawn. */
	words: string[]
	/** The name and description its source gives it for those who cannot see it. */
	title?: string
	description?: string
	type: string
}

export interface Palette {
	dark: boolean
	font: string
	background: string
	surface: string
	raised: string
	text: string
	line: string
	border: string
	series: string[]
	/** Stronger than `series`, for bars and lines that stand on the background. */
	plot: string[]
}

/**
 * Whether the data of a shape (`@{ … }`) may name a picture to load. Only its keys are looked at; a
 * key spelt with an escape, a reference or a merge, which could spell it another way, counts as one.
 */
function namesPicture(code: string): boolean {
	const data = /@\{(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^}"'])*\}?/g
	return (code.match(data) ?? []).some((block) => {
		const bare = block.slice(2).replace(/:\s*(?:"(?:[^"\\]|\\.)*"|'[^']*')/g, ':')
		return [...bare.matchAll(/(?:^|[,\n{])([^,\n{}:]*):/g)].some(([, key = '']) =>
			/^\s*["']?img["']?\s*$|[\\&*!?<]/i.test(key),
		)
	})
}

/** The source without what could load something or change how it is drawn. */
export function preparedSource(code: string): string {
	const bare = code
		.replace(/\r\n?/g, '\n')
		// Directives set the renderer's own settings.
		.replace(/%%\{[\s\S]*?\}%%/g, '')
	if (bare.includes('%%{') || namesPicture(bare)) throw new Error('This diagram is not drawn.')
	if (bare.length > SOURCE_LIMIT) throw new Error('This diagram is too large.')
	return bare
}

function variables(palette: Palette): Record<string, unknown> {
	const { background, surface, raised, text, line, border, series, plot } = palette
	const axis = Object.fromEntries(
		['x', 'y'].flatMap((side) => [
			[`${side}AxisLabelColor`, text],
			[`${side}AxisTitleColor`, text],
			[`${side}AxisTickColor`, line],
			[`${side}AxisLineColor`, line],
		]),
	)
	const out: Record<string, unknown> = {
		xyChart: {
			...axis,
			backgroundColor: background,
			titleColor: text,
			dataLabelColor: text,
			plotColorPalette: plot.join(','),
		},
		darkMode: palette.dark,
		// Flat shapes, as the rest of the window is.
		dropShadow: 'none',
		useGradient: false,
		fontFamily: palette.font,
		fontSize: '14px',
		background,
		textColor: text,
		lineColor: line,
		titleColor: text,
		primaryColor: surface,
		primaryTextColor: text,
		primaryBorderColor: border,
		secondaryColor: raised,
		secondaryTextColor: text,
		secondaryBorderColor: border,
		tertiaryColor: background,
		tertiaryTextColor: text,
		tertiaryBorderColor: border,
		mainBkg: surface,
		nodeBorder: border,
		nodeTextColor: text,
		clusterBkg: background,
		clusterBorder: border,
		edgeLabelBackground: background,
		noteBkgColor: raised,
		noteTextColor: text,
		noteBorderColor: border,
		actorBkg: surface,
		actorBorder: border,
		actorTextColor: text,
		actorLineColor: line,
		signalColor: line,
		signalTextColor: text,
		labelBoxBkgColor: surface,
		labelBoxBorderColor: border,
		labelTextColor: text,
		loopTextColor: text,
		activationBkgColor: raised,
		activationBorderColor: border,
		sequenceNumberColor: background,
		classText: text,
		relationColor: line,
		attributeBackgroundColorOdd: background,
		attributeBackgroundColorEven: surface,
		sectionBkgColor: surface,
		altSectionBkgColor: background,
		sectionBkgColor2: raised,
		gridColor: border,
		taskBkgColor: series[1] ?? surface,
		taskBorderColor: border,
		taskTextColor: text,
		taskTextLightColor: text,
		taskTextDarkColor: text,
		taskTextOutsideColor: text,
		activeTaskBkgColor: series[0] ?? raised,
		activeTaskBorderColor: line,
		doneTaskBkgColor: raised,
		doneTaskBorderColor: border,
		critBkgColor: series[4] ?? raised,
		critBorderColor: line,
		todayLineColor: line,
		pieTitleTextColor: text,
		pieSectionTextColor: text,
		pieLegendTextColor: text,
		pieStrokeColor: background,
		pieOuterStrokeColor: border,
		pieOpacity: '1',
		commitLabelColor: text,
		commitLabelBackground: surface,
		tagLabelColor: text,
		tagLabelBackground: surface,
		tagLabelBorder: border,
	}
	for (let index = 0; index < 12; index++) {
		const color = series[index % series.length] ?? surface
		out[`pie${index + 1}`] = color
		out[`cScale${index}`] = color
		out[`cScaleLabel${index}`] = text
		if (index < 8) {
			// A branch is a line with its name on it, so it takes the stronger colour.
			out[`git${index}`] = plot[index % plot.length] ?? line
			out[`gitBranchLabel${index}`] = background
			out[`fillType${index}`] = color
		}
	}
	return out
}

/**
 * A few of the library's drawers look for their own drawing in the page's document although it is in
 * the frame, and fail. While one diagram is drawn, a search that names it and finds nothing goes on
 * into its frame; every other search is untouched.
 */
function searchFrameToo(box: HTMLElement, id: string): () => void {
	const inFrame = () => box.querySelector('iframe')?.contentDocument
	const { querySelector, getElementById } = Document.prototype
	document.querySelector = (selector: string) =>
		querySelector.call(document, selector) ??
		(selector.includes(id) ? (inFrame()?.querySelector(selector) ?? null) : null)
	document.getElementById = (name: string) =>
		getElementById.call(document, name) ??
		(name.includes(id) ? (inFrame()?.getElementById(name) ?? null) : null)
	return () => {
		Reflect.deleteProperty(document, 'querySelector')
		Reflect.deleteProperty(document, 'getElementById')
	}
}

/**
 * A box for the renderer's own frame, kept off the screen. The frame is given a policy of its own
 * before anything is drawn in it: style and no more, whatever the diagram says.
 */
function hiddenBox(): HTMLDivElement {
	const box = document.createElement('div')
	box.setAttribute('aria-hidden', 'true')
	box.style.cssText =
		'position:fixed;top:0;left:0;width:100vw;height:100vh;visibility:hidden;pointer-events:none'
	box.appendChild = <T extends Node>(child: T): T => {
		Node.prototype.appendChild.call(box, child)
		const inner = child instanceof HTMLIFrameElement ? child.contentDocument : null
		if (inner) {
			const meta = inner.createElement('meta')
			meta.httpEquiv = 'Content-Security-Policy'
			meta.content = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'"
			inner.head.append(meta)
		}
		return child
	}
	document.body.append(box)
	return box
}

/** Leaves out the dates of a time axis that would be written over the one before them. */
function thinTicks(svg: SVGSVGElement): void {
	for (const grid of svg.querySelectorAll('.grid')) {
		let edge = Number.NEGATIVE_INFINITY
		for (const tick of grid.querySelectorAll('.tick')) {
			const at = Number(/translate\(\s*(-?[\d.]+)/.exec(tick.getAttribute('transform') ?? '')?.[1])
			const label = tick.querySelector('text')
			if (!label || !Number.isFinite(at)) continue
			const half = (label.textContent?.length ?? 0) * 3
			if (at - half < edge) label.remove()
			else edge = at + half + 8
		}
	}
}

/** The words of one label: a label wrapped over lines is one. */
function labelsOf(svg: SVGSVGElement): string[] {
	const words: string[] = []
	for (const text of svg.querySelectorAll('text')) {
		const lines = [...text.children].filter((child) => child.localName === 'tspan')
		const label = (lines.length ? lines : [text])
			.map((part) => part.textContent?.replace(/\u200b/g, '').trim() ?? '')
			.filter(Boolean)
			.join(' ')
		if (label) words.push(label)
	}
	return words
}

function sizeOf(svg: SVGSVGElement): { width: number; height: number } {
	const [, , width = 0, height = 0] =
		svg
			.getAttribute('viewBox')
			?.split(/[\s,]+/)
			.map(Number) ?? []
	if (width > 0 && height > 0) return { width, height }
	return { width: 640, height: 480 }
}

/** The sandboxed render hands back a frame holding the drawing as a data address; only that is read. */
function drawingInside(markup: string): SVGSVGElement {
	const data = /;base64,([^"]+)"/.exec(markup)?.[1]
	if (data === undefined) throw new Error('The diagram was not drawn in a frame.')
	const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
	const page = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'text/html')
	const svg = page.querySelector('svg')
	if (!svg) throw new Error('The diagram holds no drawing.')
	return svg
}

let drawn = 0

async function drawNow(code: string, palette: Palette): Promise<Drawing> {
	const source = preparedSource(code)
	mermaid.initialize({
		startOnLoad: false,
		securityLevel: 'sandbox',
		htmlLabels: false,
		flowchart: { htmlLabels: false },
		gantt: { useWidth: TIMELINE_WIDTH },
		layout: 'dagre',
		look: 'classic',
		class: { look: 'classic' },
		state: { look: 'classic', layout: 'dagre' },
		er: { look: 'classic' },
		requirement: { look: 'classic' },
		maxTextSize: SOURCE_LIMIT,
		maxEdges: EDGE_LIMIT,
		suppressErrorRendering: true,
		logLevel: 'fatal',
		theme: 'base',
		fontFamily: palette.font,
		themeVariables: variables(palette),
		secure: LOCKED,
	})
	const id = `namzu-diagram-${++drawn}-${crypto.getRandomValues(new Uint32Array(1))[0]}`
	const box = hiddenBox()
	const stopSearching = searchFrameToo(box, id)
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		const result = await Promise.race([
			mermaid.render(id, source, box),
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error('The diagram took too long.')), TIMEOUT_MS)
			}),
		])
		const svg = cleanDrawing(drawingInside(result.svg))
		if (result.diagramType === 'gantt') thinTicks(svg)
		const own = (name: string): string | undefined =>
			[...svg.children].find((child) => child.localName === name)?.textContent?.trim() || undefined
		return {
			svg,
			...sizeOf(svg),
			words: labelsOf(svg),
			title: own('title'),
			description: own('desc'),
			type: result.diagramType,
		}
	} finally {
		clearTimeout(timer)
		stopSearching()
		box.remove()
	}
}

let queue: Promise<unknown> = Promise.resolve()

/** A drawing nobody was waiting for any more when its turn came. */
class Unwanted extends Error {
	override name = 'Unwanted'
}

/** One diagram at a time, with a turn of the page between two. */
export function draw(code: string, palette: Palette, wanted: () => boolean): Promise<Drawing> {
	const next = queue
		.then(() => new Promise((resolve) => setTimeout(resolve, 0)))
		.then(() => {
			if (!wanted()) throw new Unwanted()
			return drawNow(code, palette)
		})
	queue = next.then(
		() => undefined,
		() => undefined,
	)
	return next
}
