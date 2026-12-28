import type { Pen, Place } from './pen.js'

/** Give fine ink a little more weight on white. Keep washes and paper cuts unchanged. */
export function fineLines(p: Place, pen: Pen): Pen {
	if (p.dark) return pen
	return {
		...pen,
		line(d, a = 0.65, lw = p.hair, col = p.ink) {
			if (col === p.ink) pen.line(d, Math.min(1, 1.32 * a), 1.17 * lw, col)
			else pen.line(d, a, lw, col)
		},
	}
}
