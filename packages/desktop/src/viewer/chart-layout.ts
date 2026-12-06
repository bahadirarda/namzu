import type { ChartAnchor, ChartCorner, GridSheet } from './sheet-data.js'

const EMU = 9525
const MIN_SIZE = 48

/** Pixels from the sheet's origin to the start of line `index`, counting hidden lines as nothing. */
function offsetOf(
	index: number,
	overrides: Record<number, { w?: number; h?: number; hd?: 0 | 1 }>,
	size: 'w' | 'h',
	fallback: number,
): number {
	let total = index * fallback
	for (const [key, entry] of Object.entries(overrides)) {
		if (Number(key) >= index) continue
		const own = entry.hd ? 0 : (entry[size] ?? fallback)
		total += own - fallback
	}
	return total
}

function pointOf(sheet: GridSheet, at: ChartCorner): { x: number; y: number } {
	return {
		x: offsetOf(at.col, sheet.columnData, 'w', sheet.defaultColumnWidth) + at.colOff / EMU,
		y: offsetOf(at.row, sheet.rowData, 'h', sheet.defaultRowHeight) + at.rowOff / EMU,
	}
}

export interface ChartRect {
	left: number
	top: number
	width: number
	height: number
}

/** Where a chart sits on the sheet, in the grid's own pixels at 100% zoom. */
export function chartRect(sheet: GridSheet, anchor: ChartAnchor): ChartRect {
	let left = 0
	let top = 0
	let width = 0
	let height = 0
	if (anchor.from) {
		const a = pointOf(sheet, anchor.from)
		left = a.x
		top = a.y
		if (anchor.to) {
			const b = pointOf(sheet, anchor.to)
			width = b.x - a.x
			height = b.y - a.y
		}
	} else if (anchor.pos) {
		left = anchor.pos.x / EMU
		top = anchor.pos.y / EMU
	}
	if (anchor.size && (!anchor.to || width <= 0 || height <= 0)) {
		width = anchor.size.cx / EMU
		height = anchor.size.cy / EMU
	}
	return {
		left,
		top,
		width: Math.max(MIN_SIZE, width || 480),
		height: Math.max(MIN_SIZE, height || 288),
	}
}
