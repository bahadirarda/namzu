// Winter: hoarfrost on the inside of the window. Ferns of ice creep in from the edges and then stand;
// here and there a point catches the light, and a few whole crystals sink through the room.
import { RAY, TAU, clamp, seeded, smooth } from './ink.js'
import type { Draw, Place, Scene } from './pen.js'

const ray = new Path2D(RAY)
const SPEED = 62 // pixels of ice a second
const ALREADY = 2.4 // seconds of growth the window has when it is first seen
const DROP = 1660 // the height the crystals fall through before they come again

// Where the ferns start: x and y as parts of the pane, the direction, the length as a part of the
// unit, how far the stem turns on its way, and the second it starts at.
const FERNS = [
	[-0.02, 1.03, -0.4, 0.55, -0.5, 0],
	[-0.02, 0.99, -1.08, 0.46, 0.75, 0.7],
	[0.05, 1.04, -0.08, 0.3, -0.7, 1.5],
	[1.02, 1.03, Math.PI + 0.5, 0.66, 0.65, 0.1],
	[1.02, 0.97, Math.PI + 1.2, 0.4, -0.8, 1.2],
	[0.93, 1.04, Math.PI + 0.02, 0.34, 0.55, 1.8],
	[1.02, -0.02, Math.PI - 0.42, 0.36, -0.75, 0.9],
	[1.01, 0.06, Math.PI / 2 + 0.22, 0.22, 0.6, 2.2],
	[0.3, 1.03, -1.3, 0.15, -1.4, 2.0],
	[0.69, 1.03, -1.85, 0.12, 1.3, 2.6],
]

// An item is a stretch of stem, or a blade: a barb of ice, wide where it leaves the stem and drawn
// out to nothing, with its own vein.
type Line = {
	kind: 'line'
	born: number
	x: number
	y: number
	nx: number
	ny: number
	width: number
	alpha: number
	crust?: boolean
}
type Blade = {
	kind: 'blade'
	born: number
	vein: [number, number][]
	wide: number
	shade: number
	x: number
	y: number
}
type Point = { x: number; y: number; born: number }

function grow(width: number, height: number, unit: number) {
	const items: (Line | Blade)[] = []
	const tips: Point[] = []
	let mark: Point | undefined

	function blade(
		random: () => number,
		x: number,
		y: number,
		angle: number,
		length: number,
		sweep: number,
		born: number,
		shade: number,
	) {
		const steps = Math.max(2, Math.round(length / 8))
		const step = length / steps
		const vein: [number, number][] = [[x, y]]
		let a = angle
		let px = x
		let py = y
		for (let i = 1; i <= steps; i++) {
			a += sweep / steps + (random() - 0.5) * 0.09
			px += Math.cos(a) * step
			py += Math.sin(a) * step
			vein.push([px, py])
		}
		items.push({
			kind: 'blade',
			born,
			vein,
			wide: clamp(length * 0.07, 0.8, 3.8),
			shade,
			x: px,
			y: py,
		})
		// Hairs: what makes ice of a leaf.
		for (let i = 1; i < vein.length - 1; i++) {
			const [hx, hy] = vein[i]
			const [ax, ay] = vein[i + 1]
			const heading = Math.atan2(ay - hy, ax - hx)
			const reach = (1 - i / vein.length) * Math.min(12, length * 0.19) * (0.5 + random())
			if (reach < 2.5) continue
			for (const side of [-1, 1]) {
				if (random() < 0.36) continue
				const turn = heading + side * (0.98 + random() * 0.14)
				items.push({
					kind: 'line',
					born: born + (i * step) / SPEED,
					x: hx,
					y: hy,
					nx: hx + Math.cos(turn) * reach,
					ny: hy + Math.sin(turn) * reach,
					width: 0.65,
					alpha: shade * 0.55,
				})
			}
		}
		if (length > 16) tips.push({ x: px, y: py, born: born + length / SPEED })
	}

	function crystal(
		random: () => number,
		x: number,
		y: number,
		r: number,
		born: number,
		alpha: number,
		crust: boolean,
	) {
		const turn = random() * TAU
		for (let arm = 0; arm < 6; arm++) {
			const a = turn + (arm / 6) * TAU
			const reach = r * (0.7 + random() * 0.45)
			items.push({
				kind: 'line',
				born,
				x,
				y,
				nx: x + Math.cos(a) * reach,
				ny: y + Math.sin(a) * reach,
				width: 0.65,
				alpha,
				crust,
			})
			if (r < 4) continue
			const bx = x + Math.cos(a) * reach * 0.55
			const by = y + Math.sin(a) * reach * 0.55
			for (const side of [-1, 1])
				items.push({
					kind: 'line',
					born,
					x: bx,
					y: by,
					nx: bx + Math.cos(a + side * 1.05) * reach * 0.34,
					ny: by + Math.sin(a + side * 1.05) * reach * 0.34,
					width: 0.6,
					alpha: alpha * 0.8,
					crust,
				})
		}
	}

	for (const [index, [fx, fy, angle, size, turn, delay]] of FERNS.entries()) {
		const random = seeded(0x51ce + index * 977)
		const length = unit * size
		// Always as many steps, so that a fern keeps its shape at every size of the pane.
		const steps = 54
		const step = length / steps
		let a = angle
		let px = fx * width
		let py = fy * height
		const side = random() < 0.5 ? -1 : 1
		for (let i = 1; i <= steps; i++) {
			const f = i / steps
			// The turn gathers toward the end, as a frond curls.
			a += (turn * (0.35 + 1.3 * f)) / steps + (random() - 0.5) * 0.045
			const nx = px + Math.cos(a) * step
			const ny = py + Math.sin(a) * step
			const born = delay + (i * step) / SPEED
			items.push({
				kind: 'line',
				born,
				x: px,
				y: py,
				nx,
				ny,
				width: clamp(length / 200, 0.8, 2.2) * (1 - 0.75 * f),
				alpha: 1 - 0.35 * f,
			})
			px = nx
			py = ny
			// The feather: barbs short at the root, longest a third of the way, gone at the point.
			const shape = Math.min(1, 0.35 + f * 3) * (1 - f) ** 0.8
			const sign = i % 2 ? side : -side
			const barb = length * 0.25 * shape * (0.45 + random() * 0.85) + 3
			blade(
				seeded(index * 4099 + i),
				px,
				py,
				a + sign * (1.02 + random() * 0.1),
				barb,
				-sign * (0.06 + random() * 0.22),
				born,
				0.78 - 0.3 * f,
			)
			// Here and there one barb goes on and becomes a small frond of its own.
			if (i % 9 === 4 && f < 0.7) {
				let b = a - sign * 0.92
				let qx = px
				let qy = py
				const long = length * 0.34 * (1 - f)
				const n = Math.max(1, Math.round(18 * (1 - f)))
				const stride = long / n
				for (let k = 1; k <= n; k++) {
					b += sign * (0.6 / n)
					const mx = qx + Math.cos(b) * stride
					const my = qy + Math.sin(b) * stride
					const at = born + (k * stride) / SPEED
					items.push({
						kind: 'line',
						born: at,
						x: qx,
						y: qy,
						nx: mx,
						ny: my,
						width: 1.1 * (1 - 0.6 * (k / n)),
						alpha: 0.8,
					})
					qx = mx
					qy = my
					const little = long * 0.24 * (1 - k / n) * (0.5 + random() * 0.8) + 3
					blade(
						seeded(index * 8191 + i * 61 + k),
						qx,
						qy,
						b + (k % 2 ? 1 : -1) * 1.02,
						little,
						(k % 2 ? -1 : 1) * 0.3,
						at,
						0.55,
					)
				}
			}
		}
		tips.push({ x: px, y: py, born: delay + length / SPEED })
		// The family's three points stand just past a low frond's end, where the paper is open.
		if (index === 2)
			mark = {
				x: px + Math.cos(a) * 27,
				y: py + Math.sin(a) * 27,
				born: delay + length / SPEED,
			}
		// A whole crystal caught where the frond stops.
		if (length > unit * 0.2)
			crystal(
				random,
				px + Math.cos(a) * 7,
				py + Math.sin(a) * 7,
				5 + random() * 3,
				delay + length / SPEED,
				0.85,
				false,
			)
	}

	// The crust along the sill: little six-armed stars grown into one another, deep in the corners and
	// thinning, in clumps, toward the middle of the edge. Kept open: paper shows between them.
	{
		const random = seeded(0x4a17)
		const count = Math.round(width / 15)
		for (let i = 0; i < count; i++) {
			const side = random() < 0.5 ? 0 : 1
			const inward = random() ** 1.6 * 0.5
			const x = (side ? 1 - inward : inward) * width
			const depth = (1 - inward * 2) ** 2
			const clumps = 1 + Math.floor(random() * 2)
			for (let k = 0; k < clumps; k++) {
				const cx = x + (random() - 0.5) * 24
				const cy = height - random() ** 2 * (6 + depth * unit * 0.08)
				crystal(
					random,
					cx,
					cy,
					2.5 + random() * (2 + depth * 6),
					0.2 + (inward * width) / SPEED / 3,
					0.26 + depth * 0.34,
					true,
				)
			}
		}
	}

	// Rime: needles too small to be ferns, thick in the corners and gone a short way in.
	const random = seeded(0x71e3)
	const corners = [
		[0, height, 0.4, 560, 0.3],
		[width, height, 0.48, 700, 0.1],
		[width, 0, 0.27, 260, 1.0],
	]
	for (const [cx, cy, spread, count, delay] of corners) {
		for (let i = 0; i < count; i++) {
			const d = unit * spread * random() ** 1.7
			const around = random() * TAU
			const x = cx + Math.cos(around) * d * 1.45
			const y = cy + Math.sin(around) * d * 0.9
			const a = (Math.floor(random() * 6) / 6) * TAU + 0.3 + (random() - 0.5) * 0.3
			const half = 0.7 + random() * 2.4
			if (x < 0 || x > width || y < 0 || y > height) continue
			items.push({
				kind: 'line',
				born: delay + d / SPEED,
				x: x - Math.cos(a) * half,
				y: y - Math.sin(a) * half,
				nx: x + Math.cos(a) * half,
				ny: y + Math.sin(a) * half,
				width: 0.7,
				alpha: 0.55 * (1 - d / (unit * spread)) + 0.12,
			})
		}
	}
	items.sort((a, b) => a.born - b.born)
	return { items, tips, mark }
}

/** A tapered outline around a vein, added to `path`. */
function outline(path: Path2D, vein: [number, number][], wide: number) {
	const last = vein.length - 1
	const left: [number, number][] = []
	const right: [number, number][] = []
	for (let i = 0; i <= last; i++) {
		const [x, y] = vein[i]
		const [ax, ay] = vein[Math.max(0, i - 1)]
		const [bx, by] = vein[Math.min(last, i + 1)]
		const len = Math.hypot(bx - ax, by - ay) || 1
		const half = wide * (1 - i / last) * (i === 0 ? 0.55 : 1)
		left.push([x - ((by - ay) / len) * half, y + ((bx - ax) / len) * half])
		right.push([x + ((by - ay) / len) * half, y - ((bx - ax) / len) * half])
	}
	path.moveTo(left[0][0], left[0][1])
	for (let i = 1; i <= last; i++) path.lineTo(left[i][0], left[i][1])
	for (let i = last - 1; i >= 0; i--) path.lineTo(right[i][0], right[i][1])
	path.closePath()
}

function create(p: Place): Draw {
	const { W: width, H: height, dark } = p
	const calm = (x: number, y: number) => p.fade(x, y)
	const unit = clamp(Math.min(width * 0.82, height * 1.05), 260, 1150)
	const { items, tips, mark } = grow(width, height, unit)
	// The same hand as the drawn scenes: hairlines at the family's weight, flat bodies faint.
	const ink = dark
		? { line: 0.44, blade: 0.11, crust: 0.9 }
		: { line: 0.58, blade: 0.14, crust: 0.55 }
	// In a short pane the fronds crowd into a strip under the words: let them step back.
	const ice = p.layer(0, 0, width, height, 0.45 + 0.55 * smooth((p.B - 40) / 120)).c
	const air = p.layer(0, 0, width, height).c
	let drawn = 0
	let marked = false
	let dirty: number[][] = []

	// The crystals fall through a height of their own, taller than any pane, so that a pane that
	// changes its height shows more or less of the same fall. Few and slow: the ice is the picture.
	const random = seeded(0x2c9)
	const count = Math.round(clamp(width / 60, 8, 30))
	const crystals = Array.from({ length: count }, () => {
		const near = random() ** 2.2
		return {
			x: random() * width,
			y: random() * DROP,
			r: (2.6 + near * 5.6) * Math.min(1.15, p.u),
			fall: 5 + near * 11,
			sway: 8 + random() * 20,
			beat: 0.13 + random() * 0.2,
			phase: random() * TAU,
			spin: (random() - 0.5) * 0.3,
			shade: (dark ? 0.26 : 0.4) + near * 0.24,
		}
	})
	const sparks = Math.round(clamp((width * height) / 190000, 2, 7))

	// What has grown since the last picture is added to what already stands.
	function freeze(t: number) {
		const until = t + ALREADY
		if (drawn >= items.length || items[drawn].born > until) return
		const lines = new Map<number, Path2D>()
		const veins = new Map<number, Path2D>()
		const blades = new Map<number, Path2D>()
		const into = (map: Map<number, Path2D>, key: number) => {
			let path = map.get(key)
			if (!path) {
				path = new Path2D()
				map.set(key, path)
			}
			return path
		}
		for (; drawn < items.length && items[drawn].born <= until; drawn++) {
			const item = items[drawn]
			if (item.kind === 'line') {
				const quiet = calm((item.x + item.nx) / 2, (item.y + item.ny) / 2)
				const level = Math.round(ink.line * item.alpha * quiet * (item.crust ? ink.crust : 1) * 24)
				if (level <= 0) continue
				const path = into(lines, level * 100 + Math.max(2, Math.round(item.width * 4)))
				path.moveTo(item.x, item.y)
				path.lineTo(item.nx, item.ny)
				continue
			}
			const [x, y] = item.vein[0]
			const quiet = Math.min(calm(x, y), calm(item.x, item.y))
			const body = Math.round(ink.blade * item.shade * quiet * 96)
			const vein = Math.round(ink.line * item.shade * quiet * 0.8 * 24)
			if (body > 0) outline(into(blades, body), item.vein, item.wide)
			if (vein <= 0) continue
			const path = into(veins, vein)
			path.moveTo(x, y)
			for (const [vx, vy] of item.vein) path.lineTo(vx, vy)
		}
		ice.fillStyle = p.ink
		ice.strokeStyle = p.ink
		ice.lineCap = 'round'
		for (const [level, path] of blades) {
			ice.globalAlpha = level / 96
			ice.fill(path)
		}
		ice.lineWidth = 0.7
		for (const [level, path] of veins) {
			ice.globalAlpha = level / 24
			ice.stroke(path)
		}
		for (const [key, path] of lines) {
			ice.globalAlpha = Math.floor(key / 100) / 24
			ice.lineWidth = (key % 100) / 4
			ice.stroke(path)
		}
	}

	function flake(x: number, y: number, r: number, turn: number) {
		air.beginPath()
		for (let arm = 0; arm < 6; arm++) {
			const a = turn + (arm / 6) * TAU
			const cos = Math.cos(a)
			const sin = Math.sin(a)
			air.moveTo(x, y)
			air.lineTo(x + cos * r, y + sin * r)
			if (r < 4) continue
			const bx = x + cos * r * 0.55
			const by = y + sin * r * 0.55
			for (const side of [-1, 1]) {
				air.moveTo(bx, by)
				air.lineTo(
					bx + Math.cos(a + side * 1.05) * r * 0.34,
					by + Math.sin(a + side * 1.05) * r * 0.34,
				)
			}
		}
		air.stroke()
	}

	function signature(t: number) {
		if (marked || !mark || mark.born > t + ALREADY) return
		marked = true
		const shine = calm(mark.x, mark.y)
		if (shine < 0.05) return
		const u = Math.min(1.15, p.u)
		ice.fillStyle = p.light
		ice.globalAlpha = (dark ? 0.82 : 0.76) * shine
		for (let i = 0; i < 3; i++) {
			const a = -Math.PI / 2 + (i * TAU) / 3
			ice.fillRect(
				mark.x + Math.cos(a) * 7 * u - 1.4 * u,
				mark.y + Math.sin(a) * 7 * u - 1.4 * u,
				2.8 * u,
				2.8 * u,
			)
		}
	}

	return (t) => {
		freeze(t)
		signature(t)
		for (const [x, y, size] of dirty) air.clearRect(x, y, size, size)
		dirty = []
		air.lineCap = 'round'
		air.strokeStyle = p.ink
		air.lineWidth = 0.9
		for (const c of crystals) {
			const y = ((c.y + c.fall * t) % DROP) - 30
			if (y > height + 30) continue
			const x = c.x + Math.sin(c.phase + t * c.beat) * c.sway
			const alpha = c.shade * calm(x, y)
			if (alpha < 0.02) continue
			air.globalAlpha = alpha
			flake(x, y, c.r, c.phase + t * c.spin)
			dirty.push([x - c.r - 3, y - c.r - 3, c.r * 2 + 6])
		}

		// Light on the ice: the family's star swells and dies over some seconds at the end of a barb.
		for (let i = 0; i < sparks && tips.length; i++) {
			const period = 5.4 + ((i * 1.37) % 3.1)
			const clock = t + i * 2.11
			const turn = Math.floor(clock / period)
			const pick = seeded(i * 7919 + turn * 104729 + 3)
			let tip: (typeof tips)[number] | undefined
			// The first point of the draw that is grown and stands where there is room.
			for (let tries = 0; tries < 12; tries++) {
				const one = tips[Math.floor(pick() * tips.length)]
				if (one.born > t + ALREADY) continue
				if (one.x < 8 || one.y < 8 || one.x > width - 8 || one.y > height - 8) continue
				if (calm(one.x, one.y) > 0.6) {
					tip = one
					break
				}
			}
			if (!tip) continue
			const life = Math.sin((clock / period - turn) * Math.PI) ** 4
			if (life < 0.02) continue
			const k = 0.45 + 0.65 * smooth(life)
			air.fillStyle = i % 3 === 0 || !dark ? p.light : p.ink
			air.globalAlpha = (dark ? 0.8 : 0.7) * life * calm(tip.x, tip.y)
			air.save()
			air.translate(tip.x, tip.y)
			air.scale(k, k)
			air.fill(ray)
			air.restore()
			dirty.push([tip.x - 9, tip.y - 9, 18])
		}
	}
}

export default {
	look: 'ink',
	fps: 24,
	still: 40,
	seed: 1,
	create,
} satisfies Scene
