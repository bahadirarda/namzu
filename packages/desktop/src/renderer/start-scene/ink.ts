import type { Pen } from './pen.js'

/** What every scene draws with: a few sums, two seeded sequences and the one star of the family. */
export const TAU = Math.PI * 2
export const clamp = (value: number, low = 0, high = 1): number =>
	Math.min(high, Math.max(low, value))
export function smooth(value: number): number {
	const x = clamp(value)
	return x * x * (3 - 2 * x)
}
export const fract = (value: number): number => value - Math.floor(value)

/** R(i, k) in [0, 1): the same scene at every start and every size. */
export function sequence(seed: number): (i: number, k?: number) => number {
	return (i, k = 0) => {
		let z = (seed + Math.imul(i + 1, 0x9e3779b1) + Math.imul(k + 1, 0x85ebca77)) | 0
		z = Math.imul(z ^ (z >>> 16), 0x7feb352d)
		z = Math.imul(z ^ (z >>> 15), 0x846ca68b)
		return ((z ^ (z >>> 16)) >>> 0) / 4294967296
	}
}

/** A running generator, for art that is grown step by step. */
export function seeded(seed: number): () => number {
	let state = seed >>> 0
	return () => {
		state = (state + 0x6d2b79f5) >>> 0
		let x = state
		x = Math.imul(x ^ (x >>> 15), x | 1)
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296
	}
}

/** The four-pointed star, 12 units high at k = 1. */
export const RAY =
	'M0-6Q.42-.74 1.54-.56L4.4 0Q.72.34.55 1.54L0 6Q-.42.74-1.54.56L-4.4 0Q-.72-.34-.55-1.54Z'

let ray: Path2D | undefined
export function star(pen: Pen, x: number, y: number, k: number, a: number, col?: string): void {
	if (!ray) ray = new Path2D(RAY)
	pen.c.save()
	pen.c.translate(x, y)
	pen.c.scale(k, k)
	pen.fill(ray, a, col)
	pen.c.restore()
}
