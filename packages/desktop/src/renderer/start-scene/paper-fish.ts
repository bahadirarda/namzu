/** Paper shoal. Four paper fish hung from bent wire, with the tools left where they fell. */
import { fineLines } from './fine-lines.js'
import { TAU, smooth } from './ink.js'
import type { Draw, Pen, Place, Scene } from './pen.js'

function ring(x: number, y: number, radius: number) {
	const path = new Path2D()
	path.arc(x, y, radius, 0, TAU)
	return path
}

// The same little wave print on the chiyogami and on the fish cut from it.
function waves(rows: number, count: number, r: number, pitch = r * 0.93) {
	const scallops = new Path2D()
	const radii = [r, r * 0.55]
	for (let j = 0; j < rows; j++) {
		const offset = (j + 1) % 2
		const y = j * pitch
		for (let i = 0; i < count - offset; i++) {
			const x = (2 * i + offset) * r
			for (const radius of radii) {
				scallops.moveTo(x - radius, y)
				scallops.arc(x, y, radius, Math.PI, TAU)
			}
		}
	}
	return scallops
}

function carp() {
	const body = new Path2D(
		'M-41 35L-74 11-68 38-80 66-41 47-9 66 19 63 47 45 61 36 27 11 1 12-16 5-14 18Z',
	)
	const folds = new Path2D('M-68 38L-35 42 47 45 27 11 M-41 35L-6 51-14 18 M-6 51L-9 66 M0 0L1 12')
	const reverse = new Path2D(
		'M-41 35L-74 11-68 38-45 41Z M-41 47L-9 66 19 63-6 51 47 45-35 42Z M-14 18L-16 5 1 12Z M27 11L47 45 61 36Z',
	)
	const deep = new Path2D(
		'M-41 35L-68 38-80 66-49 43Z M-14 18L-41 35-6 51Z M-6 51L19 63 37 51 47 45Z M27 11L14 43 38 30Z',
	)
	const creases = new Path2D(
		'M-14 18L1 12 M-41 35L-35 42-41 47 M-35 42L-68 38 M-41 35L-68 38 M-49 43L-80 66 M-41 35L-6 51-14 18 M-6 51L-9 66 M-35 42L47 45 27 11 14 43 M38 30L14 43 M-6 51L47 45 M19 63L-6 51',
	)
	const fin = new Path2D('M16 42L-10 60-1 38Z')
	const fan = new Path2D(
		'M-10 60L5 41 M-8 58L12 42 M-69 22L-50 35 M-73 58L-60 44 M-65 50L-58 44 M0 0L1 12 M-2 10Q1 6 4 11L1 14Z',
	)
	const eye = ring(45, 34, 3.75)
	eye.moveTo(47.7, 34)
	eye.arc(45, 34, 2.7, TAU, 0, true)
	eye.moveTo(47.22, 34)
	eye.arc(45.6, 34, 1.62, 0, TAU)
	const print = waves(2, 3, 4.2)
	const diamonds = new Path2D('M-4 0L0-4 4 0 0 4Z M7 4L10 1 13 4 10 7Z M8-5L10-7 12-5 10-3Z')
	const patterns = [print, diamonds].map((pattern) => {
		const d = new Path2D(fan)
		d.addPath(pattern, { a: 0.996, b: -0.09, c: 0.09, d: 0.996, e: -6, f: 26 })
		return d
	})
	return (p: Place, g: Pen, index: number, z: number) => {
		const { fill, line } = g
		fill(reverse, 0.44, p.wash)
		fill(deep, p.dark ? 0.365 : 0.255)
		// At postage-stamp scale keep the silhouette and the main folds.
		if (z < 0.47) {
			line(folds, 0.78, (p.dark ? 0.65 : 0.81) / z)
			line(body, 0.94, (p.dark ? 0.88 : 1.08) / z)
			fill(eye, 1)
			return
		}
		const weight = p.dark ? 1 : 1.32
		line(creases, 0.78, weight * Math.max(0.87, 0.61 / z))
		line(body, 0.91, weight * Math.max(1.12, 0.83 / z))
		fill(fin, 1, p.paper)
		fill(fin, 0.335)
		line(fin, 0.89, 0.97 * weight)
		line(patterns[index % 2], 0.71, 0.88 * weight)
		fill(eye, 1)
	}
}

/** A wire bent slightly out of true, with an eye at each end. */
function bow(
	g: Pen,
	x: number,
	y: number,
	left: number,
	ly: number,
	right: number,
	ry: number,
	k: number,
) {
	const arm = new Path2D()
	arm.moveTo(left + 3 * k, ly)
	arm.quadraticCurveTo((x + left) * 0.5, y - 8 * k, x, y)
	arm.quadraticCurveTo(x + (right - x) * 0.4, y + 1.5 * k, right - 3 * k, ry)
	g.line(arm, 0.83, 1.47 * k)
	for (const [px, py] of [
		[left, ly],
		[right, ry],
		[x, y],
	]) {
		g.line(ring(px, py, 3.2 * k), 0.91, k)
	}
	g.c.save()
	g.c.translate(x, y)
	g.c.scale(k, k)
	g.line('M-6-2L-5 2 M-3-2L-2 2 M3-2L4 2 M6-2L7 2 M0-3Q-9-10-1-13Q6-13 4-8L0-3', 0.85, 1.05)
	g.c.restore()
}

function mobile(p: Place): Draw[] {
	const { W, safe, u, sky, top, hair } = p
	const h = Math.min(sky, safe.upper - top)
	if (h < 76) return []
	const short = h < 118 || W < 315
	const k = short ? Math.min(h / 127, W / 407) : Math.min(u * 1.32, W / 663, h / 249)
	const strength = smooth((h - 76) / 16)
	if (k < 0.17 || !strength) return []
	const y = (f: number) => top + f * h
	// A single, shorter bow can still carry a pair when there is very little sky.
	if (short) {
		const mid = W * 0.5
		const span = Math.min(W * 0.29, h * 3.65)
		const size = Math.max(Math.min(h / 79, 0.54), k)
		const half = span + 6 * size
		const g = fineLines(p, p.plate(mid - half, top, 2 * half, h * 0.7, strength))
		bow(g, mid, y(0.205), mid - span, y(0.29), mid + span, y(0.27), size)
		g.box(mid - 0.4 * hair, y(0.22), 0.8 * hair, h * 0.34, p.dark ? 0.65 : 0.84)
		g.line(ring(mid, y(0.56), 5 * size), 0.8, 0.8 * hair)
		g.fill(ring(mid, y(0.56), 2.8 * size), 1, p.light)
		return hang(p, g, k, strength, [
			[mid - span, y(0.29), y(0.38), 0.84, 1],
			[mid + span, y(0.27), y(0.34), 0.72, -1],
		])
	}
	const g = fineLines(p, p.plate(W * 0.16 - 9 * k, top, W * 0.715 + 18 * k, h * 0.65, strength))
	const hook = new Path2D()
	hook.moveTo(W * 0.433, y(0.035))
	hook.lineTo(W * 0.433, y(0.135) - 12 * k)
	hook.moveTo(W * 0.732, y(0.26) + 3 * k)
	hook.lineTo(W * 0.732, y(0.369) - 12 * k)
	g.line(hook, 0.72, 0.85 * hair)
	bow(g, W * 0.433, y(0.135), W * 0.16, y(0.266), W * 0.732, y(0.26), k)
	bow(g, W * 0.732, y(0.369), W * 0.595, y(0.461), W * 0.875, y(0.408), k)
	// The second suspension is on the left arm of the first bow, a fifth
	// of the way out along its actual quadratic curve.
	const q = 0.21
	const second = (0.433 - 0.273 * q) * W + 3 * k * q ** 2
	const knot = y(0.135 + 0.131 * q * q) - 16 * k * q * (1 - q)
	g.line(ring(second, knot, 2.1 * k), 0.96, k)
	// A single bead on the short central drop.
	const mid = W * 0.732
	g.box(mid - 0.4 * hair, y(0.369), 0.8 * hair, h * 0.223, p.dark ? 0.59 : 0.83)
	g.line(ring(mid, y(0.592), 6 * k), 0.78, k)
	g.fill(ring(mid, y(0.592), 3.3 * k), 1, p.light)
	g.fill(ring(mid, y(0.592) + 10 * k, 1.6 * k), 0.86)
	g.fill(ring(W * 0.433, y(0.035), 2.4 * k), 0.86)

	return hang(p, g, k, strength, [
		[W * 0.16, y(0.266), y(0.417), 1.08, 1],
		[second, knot, y(0.294), 0.64, -1],
		[W * 0.595, y(0.461), y(0.542), 0.68, 1],
		[W * 0.875, y(0.408), y(0.507), 0.88, -1],
	])
}

type Drop = [x: number, start: number, end: number, size: number, side: 1 | -1]

function hang(p: Place, g: Pen, k: number, strength: number, drops: Drop[]) {
	const { W, R, hair } = p
	const paint = carp()
	const motions: Draw[] = []
	for (const [i, [x, start, end, size, side]] of drops.entries()) {
		const z = k * size
		const l = x - (side > 0 ? 95 : 72) * z - 1
		const width = 167 * z + 2
		if (!p.inView(l, width)) continue
		g.box(x - 0.42 * hair, start + 2 * k, 0.84 * hair, end - start - 2 * k, p.dark ? 0.67 : 0.91)
		g.line(ring(x, end, 2.4 * k), 0.85, 0.94 * k)
		// Judge the weight at the bottom fold. In a shared panorama a fish
		// may straddle a seam, so both panes must give it the same ink.
		const air = W === p.viewWidth ? p.fade(x, end + 66 * z, 4 * z) : 1
		const alpha = strength * (0.75 + 0.25 * air)
		// Paint the flat sheet once, then turn it around the pin. Only a
		// fish split across panes needs to turn inside a stationary crop.
		const split = p.viewWidth < W && (l < p.origin || l + width > p.origin + p.viewWidth)
		const left = split ? l : Math.floor(x - (side > 0 ? 84 : 65) * z - 2)
		const top = split ? end - 12 * z - 2 : Math.floor(end - 3 * z - 2)
		const w = split ? width : 149 * z + 5
		const h = (split ? 99 : 72) * z + 5
		const fish = fineLines(p, p.layer(left, top, w, h, alpha))
		const { c } = fish
		const style = c.canvas.style
		c.translate(x, end)
		c.scale(z * side, z)
		if (!split) {
			style.transformOrigin = `${x - left}px ${end - top}px`
			paint(p, fish, i, z)
		}
		const phase = R(i, 8) * TAU
		const period = 27 + R(i, 4) * 19
		const bias = [-0.05, 0.062, 0.011, -0.033][i]
		motions.push((t) => {
			const a = (t * TAU) / period + phase
			const b = (t * TAU) / (56 + 7.6 * i) + 1.2 * i - 0.7
			const tilt = bias + 0.115 * Math.sin(a) + 0.05 * Math.cos(b)
			const turn = 0.51 + 0.43 * Math.sin(b) + 0.135 * Math.cos(a * Math.SQRT2)
			if (!split) {
				style.transform = `rotate(${side * tilt}rad) scaleX(${Math.cos(turn)})`
				return
			}
			c.clearRect(-97, -14, 172, 104)
			c.save()
			c.rotate(tilt)
			c.scale(Math.cos(turn), 1)
			paint(p, fish, i, z)
			c.restore()
		})
	}
	return motions
}

function shears(g: Pen, p: Place) {
	const { fill, line, c } = g
	const blade = new Path2D('M-8 0Q-4-9 6-8L122-3Q120 0 109 1L12 7 0 7Z')
	const bevel = new Path2D('M1 3L122-3Q120 0 109 1L12 7Z')
	const handle = new Path2D(
		'M-2-7C-29-5-36-24-62-26C-88-29-102-14-91 1C-82 14-57 9-44 4C-26-3-20 4-4 6L3 0Z',
	)
	const opening = new Path2D('M-49-11C-57-22-82-23-86-11C-91 1-73 5-58 0Q-45-4-49-11Z')
	const contact = new Path2D(handle)
	contact.addPath(blade)
	for (const side of [1, -1]) {
		c.save()
		c.scale(1, side)
		c.rotate(0.183)
		c.save()
		c.translate(0, side * 5)
		fill(contact, 0.24)
		c.restore()
		fill(handle, 1, p.paper)
		fill(handle, p.dark ? 0.31 : 0.22)
		line(handle, 0.9, 1.52)
		fill(opening, 1, p.paper)
		line(opening, 0.94, 1.44)
		line('M-90-12C-88-21-74-26-61-23 M-85 2Q-75 9-55 3 M-46-13Q-34-5-21-4', 0.83, 1.6, p.paper)
		line('M-47-7Q-43-4-37-4 M-32-3L-20 0 M-84-16Q-75-22-64-20', 0.7, 0.87)
		fill(blade, 1, p.paper)
		fill(blade, 0.25, p.wash)
		fill(bevel, 0.38)
		line(blade, 0.91, 1.23)
		line('M13 2L94-2 M15-6L56-5 M10-6L14 2', 0.67, 0.94)
		c.restore()
	}
	const stud = ring(0, 0, 5.2)
	fill(stud, 1, p.paper)
	line(stud, 0.97, 1.32)
	line(ring(0, 0, 3.6), 0.6, 0.9)
	line('M-2 2L2-2', 0.98, 1.5)
}

function cotton(g: Pen, p: Place, small: boolean) {
	const { c, fill, line } = g
	const flange = new Path2D('M-5-31H0C20-31 20 31 0 31H-5C-25 31-25-31-5-31Z')
	const roll = new Path2D('M-32-27H30C47-27 47 27 30 27H-32Z')
	const wind = new Path2D()
	const strands = new Path2D()
	const face = new Path2D()
	face.ellipse(0, 0, 14.5, 30, 0, 0, TAU)
	function end(x: number) {
		c.save()
		c.translate(x, 0)
		fill(flange, 1, p.paper)
		fill(flange, 0.25, p.wash)
		line(flange, 0.89, 1.12)
		fill(face, 1, p.paper)
		line(face, 0.76, 1.04)
		line('M-11-12Q-8-26 0-26 M11-9Q15 11 5 23 M-10 14Q-7 23-3 24', 0.71, 0.97)
		// Only the near end shows the hole through the spindle.
		if (x < 0) {
			fill('M0-8C6-8 6 8 0 8C-6 8-6-8 0-8Z', 0.86)
			line('M1-6Q-3-2-1 6', 0.82, 0.85, p.paper)
		}
		c.restore()
	}
	end(33)
	fill(roll, 1, p.paper)
	fill(roll, p.dark ? 0.28 : 0.2, p.wash)
	line(roll, 0.78, 1.21)
	for (let i = 0; i < 26; i += small ? 2 : 1) {
		const x = -31 + 2.37 * i
		const a = x + 2 * p.R(i, 32)
		const b = x + 3 * p.R(i, 33)
		const path = i % 3 ? wind : strands
		path.moveTo(a, -27)
		path.bezierCurveTo(a + 14, -24, b + 19, 23, b, 27)
	}
	line(wind, 0.45, 0.89)
	line(strands, 0.71, 1.02)
	line('M23-25C37-19 7 21-8 27 M-7-27Q-9-9 23 25 M-23-26Q-10-22 10-3', 0.89, 1)
	fill('M-24 17Q6 20 40 12Q37 27 27 27H-24Z', 0.14)
	end(-31)
}

// The wavelets run to the cut on all sides. Leave the table visible
// through the carp, including the fork of the tail and the two fins.
function sheet(g: Pen, p: Place) {
	const { fill, line } = g
	const edge = new Path2D()
	edge.rect(-78, -62, 156, 124)
	const hole = new Path2D(
		'M-28-6L-58-30-51-1-59 29-29 6Q-14 20 0 23L-5 35 17 24Q39 24 59 1Q47-18 24-22L-3-37 1-23Q-14-20-28-6Z',
	)
	fill('M-78 62H78V-62L81-58V66H-75Z', 0.28)
	fill(edge, p.dark ? 0.19 : 0.14, p.wash)
	line(edge, 0.92, p.dark ? 1.4 : 1.64)
	g.c.save()
	g.c.translate(-64, -45)
	line(waves(8, 9, 8, 14), p.dark ? 0.57 : 0.65, p.dark ? 1.14 : 1.26)
	g.c.restore()
	fill(hole, 1, p.paper)
	line(hole, 0.98, p.dark ? 1.58 : 1.78)
}

function bench(p: Place) {
	const { W, H, s, B, hair, paper, dark } = p
	const room = Math.min(B, H - p.safe.lower, H - p.top)
	const small = room < 112 || W < 350
	const z = Math.min(1.16 * s, room / 132, W / (small ? 435 : 915))
	if (z < 0.25) return
	const depth = 121 * z
	const g = fineLines(p, p.plate(0, H - depth, W, depth, smooth((room - 25) / 24)))
	const { c, fill, line } = g
	// A planed lip, with a few interrupted strokes just underneath.
	g.box(0, H - 11 * z, W, hair, dark ? 0.44 : 0.58)
	const marks = new Path2D()
	for (const [f, length] of [
		[0.03, 71],
		[0.26, 30],
		[0.59, 118],
		[0.83, 51],
	]) {
		const x = W * f
		const y = H - 6 * z
		marks.moveTo(x, y)
		marks.lineTo(x + length * z, y)
		marks.moveTo(x + (length + 6) * z, y)
		marks.lineTo(x + (length + 17) * z, y)
	}
	line(marks, 0.33, 0.88 * hair)

	// The near handle, low corner, needle point and rim all come up
	// to this line. Foreshorten the flat pieces after turning them.
	const front = H - 25 * z
	const pivot = W * 0.162
	const px = Math.max(W * 0.31, pivot + 216 * z)
	if (!small && p.inView(pivot - 100 * z, px - pivot + 192 * z)) {
		c.save()
		c.translate(pivot, front - 41 * z)
		c.scale(z, 0.62 * z)
		c.rotate(-0.405)
		shears(g, p)
		c.restore()
		c.save()
		c.translate(px, front - 45 * z)
		c.scale(z, 0.62 * z)
		c.rotate(-0.15)
		sheet(g, p)
		c.restore()
	}

	// A loose end arcs over the shaft, loops through the eye and
	// trails back under the near cheek of the spool.
	const loose = small ? W * 0.16 : Math.max(W * 0.43, px + 108 * z)
	const ex = small ? W * 0.423 : Math.max(W * 0.573, loose + 105 * z)
	const ey = front - 10 * z
	const sx = W * (small ? 0.794 : 0.859)
	const sy = front - 42 * z
	const span = sx - ex
	const thread = new Path2D()
	thread.moveTo(loose, front - 14 * z)
	thread.bezierCurveTo(loose + 20 * z, front - 82 * z, ex - 16 * z, ey - 52 * z, ex, ey)
	thread.bezierCurveTo(ex + 5 * z, ey + 15 * z, ex + 25 * z, ey + 6 * z, ex + 18 * z, ey - 8 * z)
	thread.bezierCurveTo(ex + 9 * z, ey - 26 * z, ex - 15 * z, ey - 26 * z, ex - 8 * z, ey - 14 * z)
	const dip = front - 6 * z
	thread.bezierCurveTo(ex + 2 * z, ey + 3 * z, ex + span * 0.17, dip, ex + span * 0.4, dip)
	thread.bezierCurveTo(ex + span * 0.69, dip, sx - 90 * z, sy - 54 * z, sx + 6 * z, sy - 19 * z)
	line(thread, dark ? 0.8 : 0.95, (dark ? 1.12 : 1.48) * hair)
	if (p.inView(ex - 102 * z, 113 * z)) {
		c.save()
		c.translate(ex, ey)
		c.scale(z, 0.62 * z)
		c.rotate(-0.16)
		fill('M-99 0L5 2Q7 6-3 6Z', 0.31)
		fill('M-99 0L-8-3.1Q6-5 6 0T-8 3.1L-78 1.4Z', dark ? 0.91 : 1)
		line('M-5 0H3', 1, 2.7, paper)
		line('M0-1.6V1.6', 0.8, 1.3)
		c.restore()
	}
	if (p.inView(sx - 58 * z, 116 * z)) {
		c.save()
		c.translate(sx, sy)
		c.scale(z, z)
		c.rotate(-0.36)
		fill('M-44 27Q-37 23-12 24L36 26Q48 30 36 32L-26 36Q-47 36-44 27Z', 0.18)
		line('M-36 31H-13 M-9 31H35', 0.44, 1.14)
		cotton(g, p, small)
		c.restore()
	}
}

function create(p: Place): Draw | undefined {
	if (p.W < 90 || p.viewWidth <= 0 || p.H <= p.top) return
	const fish = mobile(p)
	bench(p)
	if (!fish.length) return
	return (t) => {
		for (const turn of fish) turn(t)
	}
}

export default {
	look: 'glass',
	fps: 24,
	still: 42,
	seed: 307,
	create,
} satisfies Scene
