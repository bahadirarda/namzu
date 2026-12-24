/** The sky of Long exposure: a few still lights and the arcs of a turning night. */
import { TAU, clamp, smooth, star } from './ink.js'
import type { Draw, Pen, Place } from './pen.js'

const TURN = (0.5 * Math.PI) / 180 // radians a second
const LEVELS = 48

/** A few lights, far apart: round grains here and there and a handful of the four-pointed light. */
export function scattered(
	p: Place,
	pen: Pen,
	{
		grains = 1,
		avoid = () => 1,
		floor = p.H * 0.66,
	}: {
		grains?: number
		avoid?: (x: number, y: number) => number
		floor?: number
	},
): void {
	const { W, u, top, R, fade } = p
	const depth = floor - top
	if (depth < 40) return
	const room = (x: number, y: number, r: number) =>
		fade(x, y, r) * smooth((floor - y) / (depth * 0.45)) * avoid(x, y)
	const count = Math.min(150, (W * depth) / 9500) * grains
	for (let i = 0; i < count; i++) {
		const x = W * R(i, 11)
		const y = top + depth * R(i, 12) ** 1.3
		const bright = R(i, 16) ** 3
		const radius = (0.55 + bright * 0.8) * u
		const a = (0.3 + 0.55 * R(i, 17)) * room(x, y, radius)
		if (a < 0.03) continue
		const grain = new Path2D()
		grain.arc(x, y, radius, 0, TAU)
		pen.fill(grain, a, R(i, 21) < 0.06 ? p.light : p.ink)
	}
	const points = [
		[0.09, 0.3, 0.8],
		[0.93, 0.7, 0.95],
		[0.47, 0.06, 0.62],
		[0.3, 0.62, 0.45],
		[0.62, 0.3, 0.55],
		[0.05, 0.86, 0.5],
		[0.96, 0.12, 0.6],
	]
	const shown = clamp(2 + W / 260, 2, points.length)
	for (let i = 0; i < shown; i++) {
		const [fx, fy, size] = points[i]
		const x = W * fx
		const y = top + p.sky * fy + 6
		const k = size * u
		const a = room(x, y, k * 6) * 0.9 * smooth(shown - i)
		if (a > 0.03) star(pen, x, y, k, a)
	}
}

/**
 * A long exposure round one pole: every star has drawn its arc, the brighter ones are still on their
 * way, and the three points of the signature stand where the sky turns.
 */
export function trails(
	p: Place,
	px: number,
	py: number,
	still: Pen,
	floor: number,
): Draw | undefined {
	const { W, H, u, R, fade, dark } = p
	if (p.sky < 60) return undefined
	const far = Math.hypot(Math.max(px, W - px), Math.max(py, floor - py))
	// What of an arc may show: nothing by the words, less far from the pole and toward the ground.
	const room = (x: number, y: number, r: number) =>
		fade(x, y) *
		smooth((floor - y) / (floor * 0.3)) *
		(1 - 0.56 * smooth((r - W * 0.2) / (W * 0.66)))
	// Ink on white needs a little more, but the brightest arc must not turn into a black line.
	const gain = dark ? 1 : 1.35
	const most = dark ? 0.66 : 0.6
	const count = Math.round(clamp((far * far) / 1800, 120, 620))
	const stars: {
		r: number
		from: number
		reach: number
		bright: number
		width: number
		alpha: number
		accent: boolean
	}[] = []
	for (let i = 0; i < count; i++) {
		const bright = R(i, 62) ** 5
		stars.push({
			r: 24 * u + (far - 24 * u) * R(i, 61) ** 0.66,
			from: R(i, 63) * TAU,
			reach: 0.55 + R(i, 64) * 0.45,
			bright,
			width: (0.85 + bright * 1.25) * clamp(u, 0.9, 1.15),
			alpha: 0.24 + R(i, 65) * 0.3 + bright * 0.4,
			accent: R(i, 66) < 0.07,
		})
	}

	const arcs: { due: number; r: number; a: number; b: number; key: number }[] = []
	const span = (40 * Math.PI) / 180
	for (const light of stars) {
		const sweep = span * light.reach
		const pieces = clamp(Math.ceil((light.r * sweep) / (light.bright > 0.2 ? 17 : 34)), 3, 30)
		const step = sweep / pieces
		const shade = Math.min(light.alpha * gain, most)
		for (let k = 0; k < pieces; k++) {
			const a = light.from + sweep - k * step
			const mx = px + Math.cos(a - step / 2) * light.r
			const my = py + Math.sin(a - step / 2) * light.r
			if (mx < -34 || my < -34 || mx > W + 34 || my > floor + 34) continue
			const age = (k + 1) / pieces
			const level = Math.round(shade * age ** 1.7 * room(mx, my, light.r) * LEVELS)
			if (level <= 0) continue
			arcs.push({
				// Painted from the star backwards, so that what is there first is its bright end.
				due: (pieces - k) / pieces,
				r: light.r,
				a,
				b: a - step,
				key: (light.accent ? 100000 : 0) + level * 100 + Math.round(light.width * 10),
			})
		}
	}
	arcs.sort((one, other) => one.due - other.due)

	const movers = stars
		.filter((one) => one.r > 40 * u)
		.sort((one, other) => other.bright - one.bright)
		.slice(0, Math.round(clamp((W * H) / 24000, 10, 46)))
	const moving = p.layer(0, 0, W, floor)
	let drawn = 0
	let dirty: number[][] = []
	let exposedTo = -1

	// Most of the exposure is there when the sky is first seen; the rest comes in.
	function expose(t: number) {
		const until = 0.6 + 0.4 * smooth(t / 14)
		if (until <= exposedTo) return
		exposedTo = until
		const { c } = still
		const paths = new Map<number, Path2D>()
		for (; drawn < arcs.length && arcs[drawn].due <= until; drawn++) {
			const arc = arcs[drawn]
			let path = paths.get(arc.key)
			if (!path) {
				path = new Path2D()
				paths.set(arc.key, path)
			}
			path.moveTo(px + Math.cos(arc.a) * arc.r, py + Math.sin(arc.a) * arc.r)
			path.arc(px, py, arc.r, arc.a, arc.b, true)
		}
		for (const [key, path] of paths) {
			c.strokeStyle = key >= 100000 ? p.light : p.ink
			c.globalAlpha = Math.min(1, Math.floor((key % 100000) / 100) / LEVELS)
			c.lineWidth = (key % 100) / 10
			c.stroke(path)
		}
	}

	return (t) => {
		expose(t)
		const { c } = moving
		for (const [x, y, w, h] of dirty) c.clearRect(x, y, w, h)
		dirty = []
		for (const light of movers) {
			const head = light.from - t * TURN
			const x = px + Math.cos(head) * light.r
			const y = py + Math.sin(head) * light.r
			const reach = Math.min(0.15 * light.reach, 160 / light.r)
			const long = Math.min(t * TURN, reach)
			// While the tail still touches the painted arc it stays lit to its end, then it fades out.
			const held = 0.55 * clamp(2 - (t * TURN) / reach, 0, 1)
			const tx = px + Math.cos(head + long) * light.r
			const ty = py + Math.sin(head + long) * light.r
			if (Math.max(x, tx) < -20 || Math.min(x, tx) > W + 20) continue
			if (Math.max(y, ty) < -20 || Math.min(y, ty) > floor + 20) continue
			c.strokeStyle = c.fillStyle = light.accent ? p.light : p.ink
			c.lineWidth = light.width
			const peak = Math.min(0.36 + light.bright * 0.5, most)
			for (let k = 0; long > 0.002 && k < 4; k++) {
				const a = head + long * (1 - k / 4)
				const b = head + long * (1 - (k + 1) / 4)
				const mid = (a + b) / 2
				const alpha =
					peak *
					(held + (1 - held) * ((k + 1) / 4) ** 1.5) *
					room(px + Math.cos(mid) * light.r, py + Math.sin(mid) * light.r, light.r)
				if (alpha < 0.015) continue
				c.globalAlpha = alpha
				c.beginPath()
				c.arc(px, py, light.r, a, b, true)
				c.stroke()
			}
			// Each star breathes a little, none of them quickly.
			const breath = 0.84 + 0.16 * Math.sin(t * (0.45 + light.reach * 0.5) + light.from * 9)
			const alpha =
				Math.min(0.5 + light.bright * 0.5, dark ? 0.86 : 0.7) * breath * room(x, y, light.r)
			if (alpha > 0.02) {
				c.globalAlpha = alpha
				c.beginPath()
				c.arc(x, y, (1 + light.bright * 1.2) * clamp(u, 0.9, 1.15), 0, TAU)
				c.fill()
			}
			dirty.push([
				Math.min(x, tx) - 7,
				Math.min(y, ty) - 7,
				Math.abs(x - tx) + 14,
				Math.abs(y - ty) + 14,
			])
		}
		// The three points at the pole turn with everything else.
		const shine = fade(px, py, 9 * u)
		if (shine > 0.05) {
			c.fillStyle = p.light
			c.globalAlpha = (dark ? 0.82 : 0.76) * shine
			const side = 2.8 * u
			for (let i = 0; i < 3; i++) {
				const a = -Math.PI / 2 + (i * TAU) / 3 - t * TURN
				c.fillRect(
					px + Math.cos(a) * 7 * u - side / 2,
					py + Math.sin(a) * 7 * u - side / 2,
					side,
					side,
				)
			}
			dirty.push([px - 11 * u, py - 11 * u, 22 * u, 22 * u])
		}
	}
}
