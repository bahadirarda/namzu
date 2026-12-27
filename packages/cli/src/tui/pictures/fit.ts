/** How many cells a picture takes. The cell is taken as 8 by 16 pixels, as a terminal font roughly is. */

export const CELL_WIDTH = 8
export const CELL_HEIGHT = 16

/** A picture under a row of the conversation: at most this many rows and columns. */
export const PREVIEW_ROWS = 6
export const PREVIEW_COLUMNS = 48
/** The most rows a placeholder can name (see `kitty.ts`). */
export const MAX_ROWS = 30

export interface CellBox {
	readonly cols: number
	readonly rows: number
}

export interface PixelSize {
	readonly width: number
	readonly height: number
}

/** The box for `size` inside the bounds, its shape kept. `grow` lets a small picture fill them. */
export function fitCells(size: PixelSize, maxCols: number, maxRows: number, grow = false): CellBox {
	const cols = Math.max(1, maxCols)
	const rows = Math.max(1, Math.min(maxRows, MAX_ROWS))
	const scale = Math.min(
		grow ? Number.POSITIVE_INFINITY : 1,
		(cols * CELL_WIDTH) / size.width,
		(rows * CELL_HEIGHT) / size.height,
	)
	return {
		cols: Math.min(cols, Math.max(1, Math.ceil((size.width * scale) / CELL_WIDTH - 1e-9))),
		rows: Math.min(rows, Math.max(1, Math.ceil((size.height * scale) / CELL_HEIGHT - 1e-9))),
	}
}
