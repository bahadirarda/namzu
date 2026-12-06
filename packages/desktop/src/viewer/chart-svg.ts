import type { ChartModel, ChartSeries } from './sheet-data.js'

export interface ChartColors {
	background: string
	text: string
	muted: string
	grid: string
}

export const LIGHT: ChartColors = {
	background: '#ffffff',
	text: '#333333',
	muted: '#666666',
	grid: '#d9d9d9',
}
export const DARK: ChartColors = {
	background: '#1e1e1e',
	text: '#e6e6e6',
	muted: '#a8a8a8',
	grid: '#454545',
}

const PALETTE = [
	'#4472C4',
	'#ED7D31',
	'#A5A5A5',
	'#FFC000',
	'#5B9BD5',
	'#70AD47',
	'#264478',
	'#9E480E',
]
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif'

export const UNSUPPORTED_TEXT =
	'This chart type is not drawn here. Open the file in a spreadsheet app to see it.'

// Control characters are not valid in an SVG document: one would turn the whole chart into a parse error.
// biome-ignore lint/suspicious/noControlCharactersInRegex: that is the point
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g

/** Smallest and largest of a long list; spreading it into Math.min would overflow the stack. */
function extent(
	values: Iterable<number>,
	floor: number,
	ceil: number,
): { min: number; max: number } {
	let min = floor
	let max = ceil
	for (const v of values) {
		if (v < min) min = v
		if (v > max) max = v
	}
	return { min, max }
}

export const esc = (text: string): string =>
	text
		.replace(CONTROL, '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')

const num = (n: number): string => String(Math.round(n * 100) / 100)

/** A width guess: wide scripts take a full em, the rest about 0.56. */
export function textWidth(text: string, size: number): number {
	let w = 0
	for (const ch of text) w += /[ᄀ-ᇿ⺀-꓏가-힣豈-﫿＀-￯]/.test(ch) ? 1 : 0.56
	return w * size
}

/** Cuts a text to a width, ending in an ellipsis. */
export function fit(text: string, size: number, width: number): string {
	if (textWidth(text, size) <= width) return text
	let out = ''
	for (const ch of text) {
		if (textWidth(`${out}${ch}…`, size) > width) break
		out += ch
	}
	return out === '' ? '' : `${out}…`
}

export function formatValue(value: number): string {
	if (!Number.isFinite(value)) return ''
	const abs = Math.abs(value)
	if (abs >= 1e9) return `${num(value / 1e9)}B`
	if (abs >= 1e6) return `${num(value / 1e6)}M`
	return value.toLocaleString('en-US', { maximumFractionDigits: abs < 10 ? 2 : 1 })
}

/** A scale with round steps that holds [min, max]. */
export function niceScale(
	min: number,
	max: number,
	target = 5,
): { min: number; max: number; step: number; ticks: number[] } {
	let lo = min
	let hi = max
	if (lo === hi) {
		if (lo === 0) hi = 1
		else {
			lo = Math.min(lo, 0)
			hi = Math.max(hi, 0)
		}
	}
	const raw = (hi - lo) / target
	const power = 10 ** Math.floor(Math.log10(raw))
	const frac = raw / power
	const step = (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10) * power
	const start = Math.floor(lo / step) * step
	const end = Math.ceil(hi / step) * step
	const ticks: number[] = []
	for (let v = start; v <= end + step / 1000 && ticks.length < 40; v += step)
		ticks.push(Math.round(v / step) * step)
	return { min: start, max: end, step, ticks }
}

interface Box {
	x: number
	y: number
	w: number
	h: number
}

const seriesColor = (s: ChartSeries, i: number): string =>
	s.color ?? (PALETTE[i % PALETTE.length] as string)

function slices(model: ChartModel): { label: string; value: number; color: string }[] {
	const s = model.series[0]
	if (!s) return []
	const out: { label: string; value: number; color: string }[] = []
	s.values.forEach((v, i) => {
		if (v === null || !(v > 0)) return
		out.push({
			label: model.categories[i] || `${i + 1}`,
			value: v,
			color: s.pointColors?.[i] ?? (PALETTE[i % PALETTE.length] as string),
		})
	})
	return out
}

function legendEntries(model: ChartModel): { label: string; color: string }[] {
	if (model.type === 'pie') return slices(model).map((s) => ({ label: s.label, color: s.color }))
	return model.series.map((s, i) => ({ label: s.name, color: seriesColor(s, i) }))
}

/** The chart as an SVG document string, sized in pixels. Pure: the same model gives the same text. */
export function renderChartSvg(
	model: ChartModel,
	width: number,
	height: number,
	colors: ChartColors = LIGHT,
): string {
	const w = Math.max(40, Math.round(width))
	const h = Math.max(40, Math.round(height))
	const parts: string[] = []
	const text = (
		x: number,
		y: number,
		content: string,
		size: number,
		fill: string,
		anchor = 'start',
		extra = '',
	) =>
		parts.push(
			`<text x="${num(x)}" y="${num(y)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${extra}>${esc(content)}</text>`,
		)
	parts.push(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family='${FONT}'>`,
		`<rect width="${w}" height="${h}" fill="${colors.background}" stroke="${colors.grid}"/>`,
	)
	if (model.type === 'unsupported') {
		const pad = 12
		if (model.title)
			text(
				w / 2,
				h / 2 - 6,
				fit(model.title, 14, w - pad * 2),
				14,
				colors.text,
				'middle',
				' font-weight="600"',
			)
		const note = fit(UNSUPPORTED_TEXT, 12, w - pad * 2)
		text(w / 2, h / 2 + (model.title ? 14 : 4), note, 12, colors.muted, 'middle')
		parts.push('</svg>')
		return parts.join('')
	}
	let top = 8
	let bottom = h - 8
	let left = 8
	let right = w - 8
	if (model.title) {
		text(w / 2, 24, fit(model.title, 15, w - 24), 15, colors.text, 'middle', ' font-weight="600"')
		top = 36
	}
	// Legend
	const entries = model.legend ? legendEntries(model) : []
	if (model.legend && entries.length > 0) {
		const size = 11
		if (model.legend === 'b' || model.legend === 't') {
			let x = 0
			const items = entries.map((e) => {
				const label = fit(e.label, size, Math.max(40, (right - left) / 2))
				const itemW = 16 + textWidth(label, size) + 14
				const at = x
				x += itemW
				return { label, color: e.color, at, itemW }
			})
			const rowW = x - 14
			const maxRow = right - left
			const shown = items.filter((i) => i.at + i.itemW - 14 <= maxRow || i === items[0])
			const startX = left + Math.max(0, (maxRow - Math.min(rowW, maxRow)) / 2)
			const y = model.legend === 'b' ? bottom - 4 : top + 12
			for (const item of shown) {
				parts.push(
					`<rect x="${num(startX + item.at)}" y="${num(y - 9)}" width="10" height="10" fill="${item.color}"/>`,
				)
				text(startX + item.at + 15, y, item.label, size, colors.text)
			}
			if (model.legend === 'b') bottom -= 22
			else top += 22
		} else {
			const maxLabel = Math.min(140, (right - left) * 0.3)
			const labels = entries.slice(0, Math.floor((bottom - top) / 18)).map((e) => ({
				...e,
				label: fit(e.label, size, maxLabel),
			}))
			const widest = Math.max(...labels.map((l) => textWidth(l.label, size)), 0)
			const boxW = widest + 22
			const x0 = model.legend === 'r' ? right - boxW : left
			const y0 = top + Math.max(0, (bottom - top - labels.length * 18) / 2)
			labels.forEach((l, i) => {
				parts.push(
					`<rect x="${num(x0)}" y="${num(y0 + i * 18 + 2)}" width="10" height="10" fill="${l.color}"/>`,
				)
				text(x0 + 15, y0 + i * 18 + 11, l.label, size, colors.text)
			})
			if (model.legend === 'r') right -= boxW + 10
			else left += boxW + 10
		}
	}

	if (model.type === 'pie') {
		drawPie(parts, model, { x: left, y: top, w: right - left, h: bottom - top }, colors)
		parts.push('</svg>')
		return parts.join('')
	}
	drawPlot(parts, model, { x: left, y: top, w: right - left, h: bottom - top }, colors, text)
	parts.push('</svg>')
	return parts.join('')
}

function drawPie(parts: string[], model: ChartModel, box: Box, colors: ChartColors): void {
	const data = slices(model)
	const total = data.reduce((sum, s) => sum + s.value, 0)
	if (total <= 0) return
	const radius = Math.max(8, Math.min(box.w, box.h) / 2 - 10)
	const cx = box.x + box.w / 2
	const cy = box.y + box.h / 2
	const hole = ((model.hole ?? 0) / 100) * radius
	let angle = -Math.PI / 2
	const point = (r: number, a: number) =>
		`${num(cx + r * Math.cos(a))} ${num(cy + r * Math.sin(a))}`
	const labelKind = model.series[0]?.labels
	for (const slice of data) {
		const sweep = (slice.value / total) * Math.PI * 2
		const end = angle + sweep
		const large = sweep > Math.PI ? 1 : 0
		let d: string
		if (data.length === 1) {
			d = hole
				? `M ${point(radius, 0)} A ${radius} ${radius} 0 1 1 ${point(radius, Math.PI)} A ${radius} ${radius} 0 1 1 ${point(radius, 0)} M ${point(hole, 0)} A ${hole} ${hole} 0 1 0 ${point(hole, Math.PI)} A ${hole} ${hole} 0 1 0 ${point(hole, 0)} Z`
				: `M ${point(radius, 0)} A ${radius} ${radius} 0 1 1 ${point(radius, Math.PI)} A ${radius} ${radius} 0 1 1 ${point(radius, 0)} Z`
		} else if (hole) {
			d = `M ${point(radius, angle)} A ${radius} ${radius} 0 ${large} 1 ${point(radius, end)} L ${point(hole, end)} A ${hole} ${hole} 0 ${large} 0 ${point(hole, angle)} Z`
		} else {
			d = `M ${num(cx)} ${num(cy)} L ${point(radius, angle)} A ${radius} ${radius} 0 ${large} 1 ${point(radius, end)} Z`
		}
		parts.push(
			`<path d="${d}" fill="${slice.color}" fill-rule="evenodd" stroke="${colors.background}" stroke-width="1.5"/>`,
		)
		if (labelKind && sweep > 0.25) {
			const mid = angle + sweep / 2
			const r = hole ? (radius + hole) / 2 : radius * 0.62
			const label =
				labelKind === 'percent'
					? `${Math.round((slice.value / total) * 100)}%`
					: formatValue(slice.value)
			parts.push(
				`<text x="${num(cx + r * Math.cos(mid))}" y="${num(cy + r * Math.sin(mid) + 4)}" font-size="11" fill="#ffffff" text-anchor="middle">${esc(label)}</text>`,
			)
		}
		angle = end
	}
}

type Writer = (
	x: number,
	y: number,
	content: string,
	size: number,
	fill: string,
	anchor?: string,
	extra?: string,
) => void

function drawPlot(
	parts: string[],
	model: ChartModel,
	box: Box,
	colors: ChartColors,
	text: Writer,
): void {
	const scatter = model.series.some((s) => s.kind === 'scatter')
	const horizontal = model.horizontal && !scatter
	const size = 11
	const count = scatter
		? 0
		: model.series.reduce((n, s) => Math.max(n, s.values.length), model.categories.length)
	// Value range
	const stacked = model.series.some((s) => s.stack)
	const percent = model.series.some((s) => s.stack === 'percent')
	let lo = Number.POSITIVE_INFINITY
	let hi = Number.NEGATIVE_INFINITY
	const pos: number[] = []
	const neg: number[] = []
	for (const s of model.series) {
		s.values.forEach((v, i) => {
			if (v === null) return
			if (s.stack && !scatter) {
				if (v >= 0) pos[i] = (pos[i] ?? 0) + v
				else neg[i] = (neg[i] ?? 0) + v
			} else {
				lo = Math.min(lo, v)
				hi = Math.max(hi, v)
			}
		})
	}
	if (stacked) {
		for (const v of pos) if (v !== undefined) hi = Math.max(hi, v)
		for (const v of neg) if (v !== undefined) lo = Math.min(lo, v)
		lo = Math.min(lo, 0)
	}
	if (percent) {
		lo = 0
		hi = 1
	}
	if (!Number.isFinite(lo)) {
		lo = 0
		hi = 1
	}
	const barLike = model.series.some((s) => s.kind === 'bar' || s.kind === 'area')
	if (barLike) lo = Math.min(lo, 0)
	else if (!(lo > 0 && lo > (hi * 5) / 6)) lo = Math.min(lo, 0)
	const yRange = { min: model.yMin, max: model.yMax }
	let ylo = yRange.min ?? lo
	let yhi = yRange.max ?? hi
	if (scatter) {
		const ys = model.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
		const span = extent(ys, 0, Number.NEGATIVE_INFINITY)
		ylo = model.yMin ?? span.min
		yhi = model.yMax ?? Math.max(span.max, ylo + 1)
	}
	const yScale = niceScale(ylo, yhi)
	if (yRange.min !== undefined) yScale.min = yRange.min
	if (yRange.max !== undefined) yScale.max = yRange.max
	let xScale: ReturnType<typeof niceScale> | undefined
	if (scatter) {
		const xs = model.series.flatMap((s) => (s.xs ?? []).filter((v): v is number => v !== null))
		const across = extent(xs, 0, Number.NEGATIVE_INFINITY)
		const xlo = model.xMin ?? across.min
		const xhi = model.xMax ?? Math.max(across.max, xlo + 1)
		xScale = niceScale(xlo, xhi)
	}
	const fmt = (v: number) => (percent ? `${Math.round(v * 100)}%` : formatValue(v))

	// Room for axis titles and labels
	const valueAxisHidden = model.yHidden === true
	const catAxisHidden = model.xHidden === true
	const valLabelW = valueAxisHidden
		? 0
		: Math.max(...yScale.ticks.map((t) => textWidth(fmt(t), size)), 0) + 8
	const catLabels = scatter
		? []
		: Array.from({ length: count }, (_, i) => model.categories[i] || String(i + 1))
	const horizLabelW = horizontal
		? Math.min(
				110,
				extent(
					catLabels.map((l) => textWidth(l, size)),
					0,
					0,
				).max + 8,
			)
		: 0
	let { x, y, w, h } = box
	const bottomTitle = horizontal ? model.yTitle : model.xTitle
	const leftTitle = horizontal ? model.xTitle : model.yTitle
	if (bottomTitle) h -= 18
	if (leftTitle) {
		x += 18
		w -= 18
	}
	const bottomLabelH = catAxisHidden && !horizontal ? 4 : 20
	const plot: Box = horizontal
		? {
				x: x + horizLabelW,
				y: y + 6,
				w: Math.max(20, w - horizLabelW - 8),
				h: Math.max(20, h - 28),
			}
		: {
				x: x + valLabelW,
				y: y + 6,
				w: Math.max(20, w - valLabelW - 8),
				h: Math.max(20, h - bottomLabelH - 8),
			}
	if (bottomTitle)
		text(
			plot.x + plot.w / 2,
			box.y + box.h - 3,
			fit(bottomTitle, size, plot.w),
			size,
			colors.muted,
			'middle',
		)
	if (leftTitle) {
		const cx = box.x + 8
		const cy = plot.y + plot.h / 2
		text(
			cx,
			cy,
			fit(leftTitle, size, plot.h),
			size,
			colors.muted,
			'middle',
			` transform="rotate(-90 ${num(cx)} ${num(cy)})"`,
		)
	}

	// Gridlines and value labels
	const valueToPx = (v: number) =>
		horizontal
			? plot.x + ((v - yScale.min) / (yScale.max - yScale.min)) * plot.w
			: plot.y + plot.h - ((v - yScale.min) / (yScale.max - yScale.min)) * plot.h
	const showGrid = model.gridlines || (scatter && model.gridlines)
	for (const t of yScale.ticks) {
		if (t < yScale.min || t > yScale.max) continue
		const p = valueToPx(t)
		if (showGrid || t === yScale.min) {
			parts.push(
				horizontal
					? `<line x1="${num(p)}" y1="${num(plot.y)}" x2="${num(p)}" y2="${num(plot.y + plot.h)}" stroke="${colors.grid}"/>`
					: `<line x1="${num(plot.x)}" y1="${num(p)}" x2="${num(plot.x + plot.w)}" y2="${num(p)}" stroke="${colors.grid}"/>`,
			)
		}
		if (!valueAxisHidden) {
			if (horizontal) text(p, plot.y + plot.h + 14, fmt(t), size, colors.muted, 'middle')
			else text(plot.x - 6, p + 4, fmt(t), size, colors.muted, 'end')
		}
	}
	// The zero line
	if (yScale.min < 0 && yScale.max > 0) {
		const z = valueToPx(0)
		parts.push(
			horizontal
				? `<line x1="${num(z)}" y1="${num(plot.y)}" x2="${num(z)}" y2="${num(plot.y + plot.h)}" stroke="${colors.muted}"/>`
				: `<line x1="${num(plot.x)}" y1="${num(z)}" x2="${num(plot.x + plot.w)}" y2="${num(z)}" stroke="${colors.muted}"/>`,
		)
	}

	if (scatter && xScale) {
		const xs = xScale
		const xToPx = (v: number) => plot.x + ((v - xs.min) / (xs.max - xs.min)) * plot.w
		for (const t of xs.ticks) {
			if (t < xs.min || t > xs.max) continue
			const p = xToPx(t)
			if (showGrid)
				parts.push(
					`<line x1="${num(p)}" y1="${num(plot.y)}" x2="${num(p)}" y2="${num(plot.y + plot.h)}" stroke="${colors.grid}"/>`,
				)
			if (!catAxisHidden)
				text(p, plot.y + plot.h + 14, formatValue(t), size, colors.muted, 'middle')
		}
		model.series.forEach((s, i) => {
			const color = seriesColor(s, i)
			const pts: [number, number][] = []
			s.values.forEach((v, j) => {
				const xv = s.xs?.[j]
				if (v === null || xv === null || xv === undefined) return
				pts.push([xToPx(xv), valueToPx(v)])
			})
			if (s.line && pts.length > 1)
				parts.push(
					`<polyline points="${pts.map((p) => `${num(p[0])},${num(p[1])}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2"/>`,
				)
			if (s.marker)
				for (const p of pts)
					parts.push(`<circle cx="${num(p[0])}" cy="${num(p[1])}" r="4" fill="${color}"/>`)
		})
		return
	}

	// Category axis
	const band = (horizontal ? plot.h : plot.w) / Math.max(1, count)
	const order = (i: number) =>
		(horizontal ? !model.reverseCategories : model.reverseCategories) ? count - 1 - i : i
	const centre = (i: number) =>
		horizontal ? plot.y + plot.h - (order(i) + 0.5) * band : plot.x + (order(i) + 0.5) * band
	if (!catAxisHidden || horizontal) {
		const labelW = horizontal
			? 0
			: extent(
					catLabels.map((l) => textWidth(l, size)),
					0,
					0,
				).max + 6
		const every = horizontal
			? Math.max(1, Math.ceil(16 / band))
			: Math.max(1, Math.ceil(labelW / band))
		catLabels.forEach((label, i) => {
			if (i % every !== 0) return
			if (horizontal)
				text(
					plot.x - 6,
					centre(i) + 4,
					fit(label, size, horizLabelW - 6),
					size,
					colors.muted,
					'end',
				)
			else
				text(
					centre(i),
					plot.y + plot.h + 14,
					fit(label, size, band * every - 4),
					size,
					colors.muted,
					'middle',
				)
		})
	}

	const bars = model.series.filter((s) => s.kind === 'bar')
	const stackedBars = bars.some((s) => s.stack)
	const perGroup = stackedBars ? 1 : Math.max(1, bars.length)
	const barW = band / (perGroup + model.gap / 100)
	const posAcc: number[] = []
	const negAcc: number[] = []
	const stackBase = (s: ChartSeries, i: number, v: number): [number, number] => {
		if (!s.stack) return [0, v]
		const total = percent ? Math.abs(pos[i] ?? 0) + Math.abs(neg[i] ?? 0) || 1 : 1
		const val = v / total
		if (val >= 0) {
			const start = posAcc[i] ?? 0
			posAcc[i] = start + val
			return [start, start + val]
		}
		const start = negAcc[i] ?? 0
		negAcc[i] = start + val
		return [start, start + val]
	}
	let barIndex = 0
	model.series.forEach((s, si) => {
		const color = seriesColor(s, si)
		if (s.kind === 'bar') {
			s.values.forEach((v, i) => {
				if (v === null) return
				const [a, b] = stackBase(s, i, v)
				const slot = stackedBars ? 0 : barIndex
				const start = valueToPx(a)
				const end = valueToPx(b)
				const c = centre(i)
				const thickness = Math.max(1, barW - 1)
				const mid = c - (perGroup * barW) / 2 + slot * barW + barW / 2
				if (horizontal)
					parts.push(
						`<rect x="${num(Math.min(start, end))}" y="${num(mid - thickness / 2)}" width="${num(Math.abs(end - start))}" height="${num(thickness)}" fill="${color}"/>`,
					)
				else
					parts.push(
						`<rect x="${num(mid - thickness / 2)}" y="${num(Math.min(start, end))}" width="${num(thickness)}" height="${num(Math.abs(end - start))}" fill="${color}"/>`,
					)
				if (s.labels && !horizontal && !s.stack)
					text(mid, Math.min(start, end) - 3, formatValue(v), 10, colors.text, 'middle')
			})
			barIndex += 1
		} else if (s.kind === 'line' || s.kind === 'area') {
			const pts: [number, number][] = []
			const base: [number, number][] = []
			s.values.forEach((v, i) => {
				if (v === null) return
				const [a, b] = stackBase(s, i, v)
				const p = valueToPx(b)
				pts.push(horizontal ? [p, centre(i)] : [centre(i), p])
				const q = valueToPx(a)
				base.push(horizontal ? [q, centre(i)] : [centre(i), q])
			})
			if (pts.length === 0) return
			const list = (arr: [number, number][]) =>
				arr.map((p) => `${num(p[0])},${num(p[1])}`).join(' ')
			if (s.kind === 'area') {
				const poly = [...pts, ...base.slice().reverse()]
				parts.push(
					`<polygon points="${list(poly)}" fill="${color}" fill-opacity="0.75" stroke="${color}"/>`,
				)
			} else {
				if (s.line && pts.length > 1)
					parts.push(
						`<polyline points="${list(pts)}" fill="none" stroke="${color}" stroke-width="2.25" stroke-linejoin="round"/>`,
					)
				if (s.marker || pts.length === 1)
					for (const p of pts)
						parts.push(`<circle cx="${num(p[0])}" cy="${num(p[1])}" r="3.5" fill="${color}"/>`)
			}
			if (s.labels && !horizontal)
				s.values.forEach((v, i) => {
					if (v !== null)
						text(centre(i), valueToPx(v) - 7, formatValue(v), 10, colors.text, 'middle')
				})
		}
	})
}
