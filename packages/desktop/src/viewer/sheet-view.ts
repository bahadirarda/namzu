import { chartRect } from './chart-layout.js'
import { DARK, LIGHT, renderChartSvg } from './chart-svg.js'
import { type Book, COLUMN_HEADER_HEIGHT, ROW_HEADER_WIDTH, cutNote } from './sheet-data.js'

/** Sum of the sizes of the first `count` lines, honouring per-line overrides. */
function span(
	count: number,
	overrides: Record<number, { w?: number; h?: number; hd?: 0 | 1 }>,
	key: 'w' | 'h',
	fallback: number,
): number {
	let total = count * fallback
	for (const [index, entry] of Object.entries(overrides)) {
		if (Number(index) < count) total += (entry.hd ? 0 : (entry[key] ?? fallback)) - fallback
	}
	return total
}

/**
 * Draws the workbook's charts over the grid, read-only. The grid is a canvas and cannot hold page
 * elements, so each chart is an SVG box in a layer that sits on the cell area and follows the
 * scroll position and zoom of the grid.
 */
function overlayCharts(
	stage: HTMLElement,
	book: Book,
	dark: boolean,
	state: () => { sheetId: string; scrollX: number; scrollY: number; zoom: number },
): () => void {
	const layer = document.createElement('div')
	layer.className = 'chart-layer'
	// Beside the grid's own container, not in it: the grid owns what is inside and rebuilds it.
	const home = stage.parentElement ?? stage
	home.style.position = 'relative'
	home.append(layer)
	const parser = new DOMParser()
	const cache = new Map<string, Element[]>()
	const build = (sheetId: string): Element[] => {
		const hit = cache.get(sheetId)
		if (hit) return hit
		const sheet = book.workbook.sheets[sheetId]
		const made: Element[] = []
		for (const chart of book.charts?.[sheetId] ?? []) {
			if (!sheet) continue
			const rect = chartRect(sheet, chart.anchor)
			let svg: string
			try {
				svg = renderChartSvg(chart.model, rect.width, rect.height, dark ? DARK : LIGHT)
			} catch {
				// One chart that cannot be drawn must not take the grid with it.
				svg = renderChartSvg(
					{ ...chart.model, type: 'unsupported', series: [], categories: [] },
					rect.width,
					rect.height,
					dark ? DARK : LIGHT,
				)
			}
			const doc = parser.parseFromString(svg, 'image/svg+xml')
			const box = document.createElement('div')
			box.className = 'chart-box'
			box.dataset.chartKind = chart.model.type
			box.dataset.left = String(rect.left)
			box.dataset.top = String(rect.top)
			box.style.width = `${rect.width}px`
			box.style.height = `${rect.height}px`
			box.append(document.importNode(doc.documentElement, true))
			made.push(box)
		}
		cache.set(sheetId, made)
		return made
	}
	const place = () => {
		const current = state()
		const canvas = stage.querySelector(
			'canvas[id^="univer-sheet-main-canvas"]',
		) as HTMLElement | null
		const rect = canvas?.getBoundingClientRect()
		const host = home.getBoundingClientRect()
		if (!rect || rect.width === 0) return
		const left = rect.left - host.left + ROW_HEADER_WIDTH * current.zoom
		const top = rect.top - host.top + COLUMN_HEADER_HEIGHT * current.zoom
		layer.style.left = `${left}px`
		layer.style.top = `${top}px`
		layer.style.width = `${Math.max(0, rect.width - ROW_HEADER_WIDTH * current.zoom)}px`
		layer.style.height = `${Math.max(0, rect.height - COLUMN_HEADER_HEIGHT * current.zoom)}px`
		const boxes = build(current.sheetId)
		if (layer.dataset.sheet !== current.sheetId) {
			layer.replaceChildren(...boxes)
			layer.dataset.sheet = current.sheetId
		}
		for (const box of boxes as HTMLElement[]) {
			const x = (Number(box.dataset.left) - current.scrollX) * current.zoom
			const y = (Number(box.dataset.top) - current.scrollY) * current.zoom
			box.style.transform = `translate(${x}px, ${y}px) scale(${current.zoom})`
		}
	}
	// The grid's canvas appears a moment after the workbook is created: try each frame until it is there.
	let tries = 0
	const settle = () => {
		place()
		if (!layer.dataset.sheet && tries < 600) {
			tries += 1
			requestAnimationFrame(settle)
		}
	}
	settle()
	const watcher = new ResizeObserver(place)
	watcher.observe(stage)
	return place
}

/**
 * Draws a workbook with a read-only grid: sheet tabs along the bottom, a name box and a formula
 * bar for the selected cell, column letters and row numbers. The grid only draws the cells in view,
 * so a large sheet stays light. Loaded on first use, so a page that shows a PDF never pays for it.
 */
export async function showGrid(host: HTMLElement, book: Book, dark: boolean): Promise<string> {
	const stage = document.createElement('div')
	stage.className = 'sheet-stage'
	const note = document.createElement('div')
	note.className = 'note'
	const text = [cutNote(book.cuts), book.chartNote ?? ''].filter(Boolean).join(' ')
	note.textContent = text
	note.hidden = text === ''
	host.replaceChildren(stage, note)

	const [{ createUniver, LocaleType, mergeLocales }, { UniverSheetsCorePreset }, english] =
		await Promise.all([
			import('@univerjs/presets'),
			import('@univerjs/preset-sheets-core'),
			import('@univerjs/preset-sheets-core/locales/en-US'),
			import('@univerjs/preset-sheets-core/lib/index.css'),
		])
	const { univerAPI } = createUniver({
		locale: LocaleType.EN_US,
		locales: { [LocaleType.EN_US]: mergeLocales(english.default) },
		darkMode: dark,
		presets: [
			UniverSheetsCorePreset({
				container: stage,
				toolbar: false,
				contextMenu: false,
				formulaBar: true,
				// The grid is read-only: no button to add a sheet.
				footer: {
					sheetBar: true,
					statisticBar: false,
					menus: false,
					zoomSlider: false,
					addSheetButtonConfig: { show: false },
				} as { sheetBar: boolean },
				disableAutoFocus: true,
				sheets: { disableForceStringMark: true, enableFillHandle: false },
			}),
		],
	})
	univerAPI.createWorkbook(
		book.workbook as unknown as Parameters<typeof univerAPI.createWorkbook>[0],
	)
	univerAPI.getActiveWorkbook()?.setEditable(false)
	if (book.charts && Object.keys(book.charts).length > 0) {
		let zoom = 1
		const read = () => {
			// The grid's services come up a little after the workbook; until then the sheet sits at its origin.
			try {
				return measure()
			} catch {
				return { sheetId: book.workbook.sheetOrder[0] ?? '', scrollX: 0, scrollY: 0, zoom }
			}
		}
		const measure = () => {
			const sheet = univerAPI.getActiveWorkbook()?.getActiveSheet()
			const id = sheet?.getSheetId() ?? book.workbook.sheetOrder[0] ?? ''
			const data = book.workbook.sheets[id]
			const scroll = sheet?.getScrollState()
			let scrollX = 0
			let scrollY = 0
			if (data && scroll) {
				scrollX =
					span(scroll.sheetViewStartColumn, data.columnData, 'w', data.defaultColumnWidth) +
					scroll.offsetX
				scrollY =
					span(scroll.sheetViewStartRow, data.rowData, 'h', data.defaultRowHeight) + scroll.offsetY
			}
			return { sheetId: id, scrollX, scrollY, zoom }
		}
		const place = overlayCharts(stage, book, dark, read)
		const again = () => requestAnimationFrame(place)
		for (const name of ['Scroll', 'ActiveSheetChanged', 'SheetZoomChanged'] as const) {
			univerAPI.addEvent(
				univerAPI.Event[name] as never,
				((params: { zoomRatio?: number }) => {
					if (name === 'SheetZoomChanged' && typeof params?.zoomRatio === 'number')
						zoom = params.zoomRatio
					again()
				}) as never,
			)
		}
		again()
	}
	const count = book.workbook.sheetOrder.length
	if (count > 1) return `${count} sheets`
	const only = book.cuts[0]
	const rows = only?.rows ?? 0
	return `${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}`
}
