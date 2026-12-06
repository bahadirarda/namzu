import type JSZip from 'jszip'
import { tinted } from './color.js'
import type { ChartAnchor, ChartCorner, ChartModel, ChartSeries, SheetChart } from './sheet-data.js'
import { type XmlParser, all, attr, child, children, localName, prefixedAttr } from './xml.js'
import { readText, resolvePart } from './zip.js'

/** Limits: a page must not stall on a hostile drawing. */
export const MAX_CHARTS_PER_SHEET = 50
export const MAX_SERIES = 64
export const MAX_POINTS = 5000
/** All points of all charts of one workbook: 50 charts of 64 series of 5,000 points would stall the page. */
export const MAX_TOTAL_POINTS = 200_000

/** Cuts a model's series so the workbook's shared point budget is never exceeded. */
export function spendPoints(model: ChartModel, budget: { left: number }): void {
	for (const s of model.series) {
		const keep = Math.max(0, Math.min(s.values.length, budget.left))
		if (keep < s.values.length) {
			s.values = s.values.slice(0, keep)
			if (s.xs) s.xs = s.xs.slice(0, keep)
		}
		budget.left -= keep
	}
	const longest = model.series.reduce((n, s) => Math.max(n, s.values.length), 0)
	if (model.categories.length > longest) model.categories = model.categories.slice(0, longest)
}

export const PALETTE = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47']

const SCHEME: Record<string, number> = {
	lt1: 0,
	bg1: 0,
	dk1: 1,
	tx1: 1,
	lt2: 2,
	bg2: 2,
	dk2: 3,
	tx2: 3,
	accent1: 4,
	accent2: 5,
	accent3: 6,
	accent4: 7,
	accent5: 8,
	accent6: 9,
}

export interface ChartContext {
	/** Theme colours in the order a spreadsheet numbers them. */
	theme: string[]
	/** The values a range such as 'Sheet'!$B$2:$B$5 holds, or undefined when it cannot be found. */
	resolve(ref: string): (string | number | null)[] | undefined
}

const GROUPS: Record<string, { kind: ChartSeries['kind']; flat: string }> = {
	barChart: { kind: 'bar', flat: 'bar' },
	bar3DChart: { kind: 'bar', flat: 'bar' },
	lineChart: { kind: 'line', flat: 'line' },
	line3DChart: { kind: 'line', flat: 'line' },
	areaChart: { kind: 'area', flat: 'area' },
	area3DChart: { kind: 'area', flat: 'area' },
	pieChart: { kind: 'pie', flat: 'pie' },
	pie3DChart: { kind: 'pie', flat: 'pie' },
	doughnutChart: { kind: 'pie', flat: 'doughnut' },
	scatterChart: { kind: 'scatter', flat: 'scatter' },
}

const val = (element: Element | undefined, name: string): string | undefined =>
	attr(child(element, name), 'val')

const isOn = (element: Element | undefined, name: string, fallback = false): boolean => {
	const node = child(element, name)
	if (!node) return fallback
	return !/^(0|false)$/i.test(attr(node, 'val') ?? '1')
}

/** Text of a title: the rich runs, paragraphs joined by a space, or the cached string. */
function titleText(title: Element | undefined): string | undefined {
	if (!title) return undefined
	const rich = all(title, 'p')
		.map((p) =>
			all(p, 't')
				.map((t) => t.textContent ?? '')
				.join(''),
		)
		.filter((line) => line !== '')
	if (rich.length > 0) return rich.join(' ')
	const cached = all(title, 'v')[0]?.textContent
	return cached || undefined
}

function colorFrom(holder: Element | undefined, ctx: ChartContext): string | undefined {
	const fill = child(holder, 'solidFill')
	if (!fill) return undefined
	const node = children(fill)[0]
	if (!node) return undefined
	const kind = localName(node)
	let base: string | undefined
	if (kind === 'srgbClr') base = attr(node, 'val')
	else if (kind === 'sysClr') base = attr(node, 'lastClr') ?? attr(node, 'val')
	else if (kind === 'schemeClr') {
		const index = SCHEME[attr(node, 'val') ?? '']
		base = index === undefined ? undefined : ctx.theme[index]
	}
	if (!base || !/^[0-9a-f]{6}$/i.test(base)) return undefined
	let hex = base.toUpperCase()
	const mod = Number(attr(child(node, 'lumMod'), 'val'))
	const off = Number(attr(child(node, 'lumOff'), 'val'))
	if (Number.isFinite(off) && off > 0) hex = tinted(hex, Math.min(1, off / 100000))
	else if (Number.isFinite(mod) && mod > 0 && mod < 100000) hex = tinted(hex, mod / 100000 - 1)
	return `#${hex}`
}

const hasNoFill = (holder: Element | undefined): boolean => child(holder, 'noFill') !== undefined

/** Date-like number formats turn a serial number into a day; everything else stays a plain number. */
function serialToDay(serial: number): string {
	const ms = Math.round((serial - 25569) * 86400000)
	const date = new Date(ms)
	return Number.isNaN(date.getTime()) ? String(serial) : date.toISOString().slice(0, 10)
}

interface Raw {
	values: (string | number | null)[]
}

/** Values of a reference or literal element: the live sheet first, the stored copy when the sheet has none. */
function readValues(holder: Element | undefined, ctx: ChartContext): Raw {
	if (!holder) return { values: [] }
	const ref = child(holder, 'numRef') ?? child(holder, 'strRef') ?? child(holder, 'multiLvlStrRef')
	const lit = child(holder, 'numLit') ?? child(holder, 'strLit')
	const source = ref ?? lit
	const formula = ref ? all(ref, 'f')[0]?.textContent?.trim() : undefined
	const cache = source
		? (child(source, 'numCache') ?? child(source, 'strCache') ?? source)
		: undefined
	const format = cache ? (child(cache, 'formatCode')?.textContent ?? '') : ''
	const dateLike = /[dmy]/i.test(format.replace(/\[[^\]]*\]|"[^"]*"/g, '')) && format !== 'General'
	const stored: (string | number | null)[] = []
	if (cache) {
		const count = Math.min(Number(val(cache, 'ptCount') ?? 0) || 0, MAX_POINTS)
		for (let i = 0; i < count; i += 1) stored.push(null)
		const numeric = localName(cache) === 'numCache' || localName(cache) === 'numLit'
		for (const pt of children(cache, 'pt')) {
			const idx = Number(attr(pt, 'idx'))
			if (!(idx >= 0) || idx >= MAX_POINTS) continue
			const text = child(pt, 'v')?.textContent ?? ''
			while (stored.length <= idx) stored.push(null)
			const num = Number(text)
			stored[idx] =
				numeric && text !== '' && Number.isFinite(num) ? (dateLike ? serialToDay(num) : num) : text
		}
	}
	const live = formula ? ctx.resolve(formula) : undefined
	if (live?.some((v) => v !== null && v !== '')) return { values: live.slice(0, MAX_POINTS) }
	return { values: stored }
}

const toNumbers = (raw: (string | number | null)[]): (number | null)[] =>
	raw.map((v) => {
		if (typeof v === 'number') return Number.isFinite(v) ? v : null
		if (v === null || v === '') return null
		const n = Number(v)
		return Number.isFinite(n) ? n : null
	})

function seriesName(ser: Element, ctx: ChartContext, index: number): string {
	const tx = child(ser, 'tx')
	const direct = child(tx, 'v')?.textContent
	if (direct) return direct
	const raw = readValues(tx, ctx).values[0]
	if (raw !== undefined && raw !== null && raw !== '') return String(raw)
	return `Series ${index + 1}`
}

interface AxisInfo {
	title?: string
	hidden: boolean
	min?: number
	max?: number
	grid: boolean
	reverse: boolean
	pos?: string
}

function readAxis(axis: Element): AxisInfo {
	const scaling = child(axis, 'scaling')
	const min = Number(val(scaling, 'min'))
	const max = Number(val(scaling, 'max'))
	return {
		...(titleText(child(axis, 'title')) !== undefined
			? { title: titleText(child(axis, 'title')) as string }
			: {}),
		hidden: isOn(axis, 'delete'),
		...(val(scaling, 'min') !== undefined && Number.isFinite(min) ? { min } : {}),
		...(val(scaling, 'max') !== undefined && Number.isFinite(max) ? { max } : {}),
		grid: child(axis, 'majorGridlines') !== undefined,
		reverse: val(scaling, 'orientation') === 'maxMin',
		...(val(axis, 'axPos') ? { pos: val(axis, 'axPos') as string } : {}),
	}
}

/** One chart part as the model the drawing code takes. Never throws on odd content: it degrades to a placeholder. */
export function readChartPart(doc: Document, ctx: ChartContext): ChartModel {
	const chart = all(doc, 'chart').find((el) => localName(el) === 'chart' && child(el, 'plotArea'))
	const base: ChartModel = {
		type: 'plot',
		horizontal: false,
		categories: [],
		series: [],
		gap: 150,
		gridlines: false,
		reverseCategories: false,
	}
	if (!chart) return { ...base, type: 'unsupported' }
	const text = titleText(child(chart, 'title'))
	if (text !== undefined) base.title = text
	const legendPos = val(child(chart, 'legend'), 'legendPos')
	if (child(chart, 'legend') && !isOn(child(chart, 'legend'), 'delete')) {
		base.legend = legendPos === 'b' || legendPos === 't' || legendPos === 'l' ? legendPos : 'r'
	}
	const plot = child(chart, 'plotArea') as Element
	const groups = children(plot).filter((el) => localName(el).endsWith('Chart'))
	if (groups.length === 0) return { ...base, type: 'unsupported' }
	const drawn = groups.filter((g) => GROUPS[localName(g)])
	if (drawn.length === 0) {
		const name = localName(groups[0] as Element).replace(/Chart$/, '')
		return { ...base, type: 'unsupported', unsupportedKind: name }
	}

	const cats = children(plot).filter((el) =>
		['catAx', 'dateAx', 'valAx', 'serAx'].includes(localName(el)),
	)
	const axes = cats.map((el) => ({ kind: localName(el), info: readAxis(el) }))
	let order = 0
	const ranks = new Map<ChartSeries, number>()
	for (const group of drawn) {
		const spec = GROUPS[localName(group)] as { kind: ChartSeries['kind']; flat: string }
		if (spec.kind === 'pie') base.type = 'pie'
		const grouping = val(group, 'grouping')
		const stack =
			grouping === 'stacked' ? 'stacked' : grouping === 'percentStacked' ? 'percent' : undefined
		if (spec.kind === 'bar') {
			base.horizontal = val(group, 'barDir') === 'bar'
			const gap = Number(val(group, 'gapWidth'))
			if (Number.isFinite(gap)) base.gap = Math.min(500, Math.max(0, gap))
		}
		if (spec.flat === 'doughnut') {
			const hole = Number(val(group, 'holeSize'))
			base.hole = Number.isFinite(hole) ? Math.min(90, Math.max(10, hole)) : 50
		}
		const scatterStyle = val(group, 'scatterStyle') ?? ''
		const groupLabels = labelsOf(child(group, 'dLbls'))
		const groupMarker = isOn(group, 'marker', true)
		for (const ser of children(group, 'ser')) {
			if (base.series.length >= MAX_SERIES) break
			const index = base.series.length
			const sp = child(ser, 'spPr')
			const ln = child(sp, 'ln')
			const marker = child(ser, 'marker')
			const symbol = val(marker, 'symbol')
			const lineColor = colorFrom(ln, ctx)
			let line = true
			let markerOn = true
			if (spec.kind === 'scatter') {
				line = /line|smooth/i.test(scatterStyle) && !hasNoFill(ln)
				if (scatterStyle === 'lineMarker' || scatterStyle === 'marker' || scatterStyle === '')
					markerOn = symbol !== 'none'
				else markerOn = symbol !== undefined && symbol !== 'none'
			} else if (spec.kind === 'line') {
				line = !hasNoFill(ln)
				markerOn = symbol === undefined ? groupMarker && !!marker : symbol !== 'none'
			}
			const color =
				spec.kind === 'line' || spec.kind === 'scatter'
					? (lineColor ?? colorFrom(child(marker, 'spPr'), ctx) ?? colorFrom(sp, ctx))
					: (colorFrom(sp, ctx) ?? lineColor)
			const xsHolder = child(ser, 'xVal') ?? child(ser, 'cat')
			const ysHolder = child(ser, 'yVal') ?? child(ser, 'val')
			const ys = toNumbers(readValues(ysHolder, ctx).values)
			const out: ChartSeries = {
				name: seriesName(ser, ctx, index),
				kind: spec.kind,
				values: ys,
				marker: markerOn,
				line,
			}
			if (color) out.color = color
			if (stack) out.stack = stack
			const own = labelsOf(child(ser, 'dLbls')) ?? groupLabels
			if (own) out.labels = own
			if (spec.kind === 'scatter') out.xs = toNumbers(readValues(xsHolder, ctx).values)
			else if (base.categories.length === 0 && xsHolder) {
				base.categories = readValues(xsHolder, ctx).values.map((v) => (v === null ? '' : String(v)))
			}
			if (spec.kind === 'pie') {
				const points: Record<number, string> = {}
				for (const dPt of children(ser, 'dPt')) {
					const idx = Number(val(dPt, 'idx'))
					const hex = colorFrom(child(dPt, 'spPr'), ctx)
					if (idx >= 0 && hex) points[idx] = hex
				}
				if (Object.keys(points).length > 0) out.pointColors = points
			}
			// Series are drawn in the order the workbook says, not the order of the file.
			const rank = Number(val(ser, 'order'))
			ranks.set(out, Number.isFinite(rank) ? rank : order)
			order += 1
			base.series.push(out)
		}
	}
	base.series.sort((a, b) => (ranks.get(a) ?? 0) - (ranks.get(b) ?? 0))
	if (base.type === 'pie') base.series = base.series.slice(0, 1)

	// Axes: a scatter chart has two value axes (x on the bottom); other charts a category axis and a value axis.
	const first = drawn[0] as Element
	const scatter = localName(first) === 'scatterChart'
	if (scatter) {
		const x = axes.find((a) => a.info.pos === 'b' || a.info.pos === 't') ?? axes[0]
		const y = axes.find((a) => a !== x) ?? axes[1]
		apply(base, 'x', x?.info)
		apply(base, 'y', y?.info)
	} else {
		const category = axes.find((a) => a.kind === 'catAx' || a.kind === 'dateAx')
		const value = axes.find((a) => a.kind === 'valAx')
		apply(base, 'x', category?.info)
		apply(base, 'y', value?.info)
		base.reverseCategories = category?.info.reverse === true
		base.gridlines = value?.info.grid === true
	}
	if (scatter) base.gridlines = axes.some((a) => a.info.grid)
	if (base.type === 'pie') {
		base.xHidden = true
		base.yHidden = true
	}
	return base
}

function apply(model: ChartModel, which: 'x' | 'y', info: AxisInfo | undefined): void {
	if (!info) return
	if (info.title !== undefined) model[which === 'x' ? 'xTitle' : 'yTitle'] = info.title
	if (info.hidden) model[which === 'x' ? 'xHidden' : 'yHidden'] = true
	if (info.min !== undefined) model[which === 'x' ? 'xMin' : 'yMin'] = info.min
	if (info.max !== undefined) model[which === 'x' ? 'xMax' : 'yMax'] = info.max
}

function labelsOf(dLbls: Element | undefined): 'value' | 'percent' | undefined {
	if (!dLbls) return undefined
	if (isOn(dLbls, 'showPercent')) return 'percent'
	if (isOn(dLbls, 'showVal')) return 'value'
	return undefined
}

// --- the drawing part: where each chart sits --------------------------------------------

function corner(element: Element | undefined): ChartCorner | undefined {
	if (!element) return undefined
	const num = (name: string) => {
		const n = Number(child(element, name)?.textContent)
		return Number.isFinite(n) && n >= 0 ? n : 0
	}
	return { col: num('col'), row: num('row'), colOff: num('colOff'), rowOff: num('rowOff') }
}

/** Placeholder text a chart gets when it cannot be drawn. */
export const UNSUPPORTED_NOTE =
	'This chart type is not drawn here. Open the file in a spreadsheet app to see it.'

/** The charts one sheet's drawing holds, in the order the drawing lists them. */
export async function readSheetCharts(
	zip: JSZip,
	sheetPart: string,
	sheetXml: string,
	parse: XmlParser,
	ctx: ChartContext,
	limit: number,
	budget: { left: number } = { left: MAX_TOTAL_POINTS },
): Promise<{ charts: SheetChart[]; dropped: number }> {
	const out: SheetChart[] = []
	let dropped = 0
	const tag = /<(?:[\w.-]+:)?drawing\s([^>]*)>/.exec(sheetXml)?.[1]
	const drawingId = tag ? /(?:^|\s)(?:[\w.-]+:)?id="([^"]*)"/.exec(tag)?.[1] : undefined
	if (!drawingId) return { charts: out, dropped }
	const slash = sheetPart.lastIndexOf('/')
	const folder = sheetPart.slice(0, slash)
	const relsText = await readText(zip, `${folder}/_rels/${sheetPart.slice(slash + 1)}.rels`, limit)
	if (!relsText) return { charts: out, dropped }
	const drawingTarget = targetOf(parse(relsText), drawingId, folder)
	if (!drawingTarget) return { charts: out, dropped }
	const drawingText = await readText(zip, drawingTarget, limit)
	if (!drawingText) return { charts: out, dropped }
	const drawingFolder = drawingTarget.slice(0, drawingTarget.lastIndexOf('/'))
	const drawingName = drawingTarget.slice(drawingTarget.lastIndexOf('/') + 1)
	const drawingRels = await readText(zip, `${drawingFolder}/_rels/${drawingName}.rels`, limit)
	const rels = drawingRels ? parse(drawingRels) : undefined
	const root = parse(drawingText).documentElement
	for (const anchorEl of children(root)) {
		const kind = localName(anchorEl)
		if (kind !== 'twoCellAnchor' && kind !== 'oneCellAnchor' && kind !== 'absoluteAnchor') continue
		const frame = all(anchorEl, 'graphicFrame')[0]
		if (!frame) continue
		const chartRef = all(frame, 'chart')[0]
		const chartId = prefixedAttr(chartRef, 'id')
		const anchor: ChartAnchor = {}
		const from = corner(child(anchorEl, 'from'))
		const to = corner(child(anchorEl, 'to'))
		if (from) anchor.from = from
		if (to) anchor.to = to
		const ext = child(anchorEl, 'ext')
		if (ext) anchor.size = { cx: Number(attr(ext, 'cx')) || 0, cy: Number(attr(ext, 'cy')) || 0 }
		const pos = child(anchorEl, 'pos')
		if (pos) anchor.pos = { x: Number(attr(pos, 'x')) || 0, y: Number(attr(pos, 'y')) || 0 }
		if (out.length >= MAX_CHARTS_PER_SHEET) {
			dropped += 1
			continue
		}
		const placeholder = (name?: string): SheetChart => ({
			anchor,
			model: {
				type: 'unsupported',
				horizontal: false,
				categories: [],
				series: [],
				gap: 150,
				gridlines: false,
				reverseCategories: false,
				...(name ? { title: name } : {}),
			},
		})
		const frameName = attr(all(frame, 'cNvPr')[0], 'name')
		const target = chartId && rels ? targetOf(rels, chartId, drawingFolder) : undefined
		const chartText = target ? await readText(zip, target, limit) : undefined
		if (!chartText) {
			out.push(placeholder(frameName))
			continue
		}
		try {
			const model = readChartPart(parse(chartText), ctx)
			spendPoints(model, budget)
			if (model.type === 'unsupported' && !model.title && frameName) model.title = frameName
			out.push({ anchor, model })
		} catch {
			out.push(placeholder(frameName))
		}
	}
	return { charts: out, dropped }
}

function targetOf(rels: Document, id: string, folder: string): string | undefined {
	for (const rel of all(rels, 'Relationship')) {
		if (attr(rel, 'Id') === id) {
			const target = attr(rel, 'Target')
			if (target && attr(rel, 'TargetMode') !== 'External') return resolvePart(folder, target)
		}
	}
	return undefined
}

// --- ranges ------------------------------------------------------------------------------

/** 'Kapanış'!$B$2:$B$5 -> sheet name and zero-based bounds; the first area of a multi-area range. */
export function parseRange(
	formula: string,
): { sheet?: string; r1: number; c1: number; r2: number; c2: number } | undefined {
	let text = formula.trim()
	if (text.startsWith('(')) text = text.slice(1, text.indexOf(',') > 0 ? text.indexOf(',') : -1)
	let sheet: string | undefined
	const bang = text.lastIndexOf('!')
	if (bang >= 0) {
		sheet = text.slice(0, bang)
		text = text.slice(bang + 1)
		if (sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).replace(/''/g, "'")
	}
	const m = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(
		text.replace(/\)$/, ''),
	)
	if (!m) return undefined
	const col = (letters: string) => {
		let n = 0
		for (const ch of letters.toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64
		return n - 1
	}
	const c1 = col(m[1] as string)
	const r1 = Number(m[2]) - 1
	const c2 = m[3] ? col(m[3]) : c1
	const r2 = m[4] ? Number(m[4]) - 1 : r1
	return {
		...(sheet !== undefined ? { sheet } : {}),
		r1: Math.min(r1, r2),
		c1: Math.min(c1, c2),
		r2: Math.max(r1, r2),
		c2: Math.max(c1, c2),
	}
}
