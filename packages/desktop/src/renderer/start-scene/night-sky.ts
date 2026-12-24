/** The night over Open dome and Moon print: scattered lights, a tilted stream of dust, a few stars. */
import { TAU, smooth, star } from './ink.js'
import type { Place } from './pen.js'

// Place individual lights independently of the narrow stream of dust. A
// few of the larger ones resolve into pairs when there's room at the sides.
export function skyfield(p: Place, density: number, avoid: (x: number, y: number) => number): void {
	const { W, H, B, u, top, sky, R, fade, plate, light, ink, D } = p
	const depth = H - top - B * 0.53
	if (depth < 8) return
	const g = plate(0, top, W, depth)
	const count = Math.min(1200, ((W * depth) / 2490 + W * 0.076) * density)
	function exposure(x: number, y: number, r: number) {
		return fade(x, y, r) * smooth((depth + top - y) / (0.23 * depth)) * avoid(x, y)
	}
	function point(x: number, y: number, size: number, strength: number, color = ink) {
		const a = strength * exposure(x, y, size / 2)
		if (a < 0.023) return
		if (size < 1.48) {
			g.box(Math.round(x * D) / D, Math.round(y * D) / D, size, size, a, color)
		} else {
			const dot = new Path2D()
			dot.arc(x, y, size * 0.54, 0, TAU)
			g.fill(dot, a, color)
		}
	}
	for (let i = 0; i < count; i++) {
		const x = W * R(i, 11)
		const y = top + depth * R(i, 12) ** 1.21
		const r = R(i, 16)
		const size = Math.max(0.96, (1.18 + r ** 3 * 1.68) * u)
		const a = smooth(count - i) * (0.38 + 0.59 * r)
		point(x, y, size, a, R(i, 21) < 0.035 ? light : ink)
		if (R(i, 13) < 0.09) {
			point(x + (5 + 9 * R(i, 20)) * u, y + (R(i, 22) - 0.52) * 19 * u, 1.48 * u, a * 0.74)
		}
	}
	// A broad, tilted sweep dropping down the west edge. Distance to its
	// spine determines the grain. Separate knots leave large gaps of paper.
	const dust = Math.min(1040, W * 0.58 * density) * smooth((sky - 31) / 128)
	for (let i = 0; i < dust; i++) {
		const f = R(i, 31)
		const spread = R(i, 32) + R(i, 33) - 1
		const arc = 0.29 + 1.09 * (f - 0.58) ** 2 + 0.55 * Math.exp(-f * 6) + 0.11 * Math.sin(8.3 * f)
		const y = top + sky * arc + Math.min(152 * u, sky * 0.49) * spread
		const knot = 0.46 + 0.32 * Math.sin(17 * f + 1.4) + 0.21 * Math.cos(f * 43)
		const a = smooth(dust - i) * (1 - Math.abs(spread)) * knot
		point(W * f, y, (0.85 + R(i, 34) ** 2 * 1.12) * u, a, R(i, 35) < 0.09 ? light : ink)
	}
	const points = [
		[0.091, 0.51, 0.87],
		[0.823, 0.62, 1.28],
		[0.545, 0.22, 0.72],
		[0.767, 0.71, 0.53],
		[0.433, 0.79, 0.81],
		[0.955, 0.15, 0.7],
		[0.053, 1.09, 0.56],
		[0.666, 0.41, 0.88],
	]
	const n = (2.35 + W / 236) * density
	for (const [i, [fx, fy, size]] of points.entries()) {
		const x = W * fx
		const y = top + sky * fy
		const k = size * u
		const a = exposure(x, y, k * 6) * smooth(n - i)
		if (!a) continue
		star(g, x, y, k, a)
		if (i !== 1 && i !== 0) continue
		for (let j = 0; j < 19; j++) {
			const dx = (R(j, 45 + i) - 0.48) * 72 * u
			const dy = (R(j, 43 + i) - 0.52) * 39 * u - dx * 0.43
			point(x + dx, y + dy, u * (0.84 + R(j, 40) * 1.43), a * 0.73)
		}
	}
}
