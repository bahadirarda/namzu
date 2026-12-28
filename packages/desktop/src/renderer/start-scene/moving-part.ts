import type { Draw, Place } from './pen.js'

/**
 * A moving piece of the drawing, in local coordinates. Keep the backing
 * surface just large enough for the ink. The stage still positions it and
 * owns the clock. Moving the surface lets even fine hatching travel intact.
 * Only used where the whole excursion fits in the clear sky or water.
 */
export function movingPart(
	p: Place,
	x: number,
	y: number,
	k: number,
	left: number,
	top: number,
	width: number,
	height: number,
	alpha = 1,
) {
	const x0 = Math.floor(x + left * k)
	const y0 = Math.floor(y + top * k)
	const pen = p.layer(
		x0,
		y0,
		Math.ceil(x + (left + width) * k) - x0,
		Math.ceil(y + (top + height) * k) - y0,
		alpha,
	)
	const { c } = pen
	c.translate(x, y)
	c.scale(k, k)
	c.lineJoin = 'round'
	const style = c.canvas.style
	style.transformOrigin = `${x - x0}px ${y - y0}px`
	function move(dx: number, dy: number, angle: number) {
		style.transform = `translate(${dx * k}px,${dy * k}px) rotate(${angle}rad)`
	}
	function clear() {
		c.clearRect(left - 2, top - 2, width + 4, height + 4)
	}
	return { ...pen, clear, move }
}

// Paint both pieces for the first frame (including reduced motion) or
// after a seek. From then on they take turns on the stage's 24 Hz clock.
export function alternate(first: Draw, second: Draw): Draw {
	let last = -1
	let next = first
	return (t) => {
		if (last < 0 || t < last || t - last > 0.25) {
			first(t)
			second(t)
		} else {
			next(t)
			next = next === first ? second : first
		}
		last = t
	}
}
