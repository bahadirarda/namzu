/** First snow: banks and firs, a fence with a small bird, and crystals coming down. */
import { TAU, clamp, fract, smooth } from './ink.js'
import type { Draw, Pen, Place, Scene } from './pen.js'

// Each branch carries its own snow cap. Let the underside show on white
// paper and catch the upper edge on dark paper. The two sides grow separately.
function pine(g: Pen, p: Place, x: number, y: number, h: number, strength: number, id: number) {
	const { c, line, fill } = g
	const { paper, R, dark } = p
	c.save()
	c.translate(x, y)
	c.rotate((R(id, 12) - 0.69) * 0.16)
	c.scale(h * (0.0076 + 0.0028 * R(id, 14)), h / 100)
	fill('M-2 1Q-2-42 8-100Q3-51 1.6 0Z', strength * 0.89)
	const levels =
		id === 4 ? [0.034, 0.21, 0.39, 0.53, 0.725, 0.86, 0.94] : [0.082, 0.27, 0.46, 0.64, 0.79, 0.91]
	for (const [i, v] of levels.entries()) {
		const trunk = 7.5 * v * v
		const y0 = -21 - 74 * v
		for (const side of [-1, 1]) {
			const j = id * 77 + i + side * 13
			const length = (1 - v * 0.81) * (20 + 13 * R(j, 3)) * (side === 1 ? 1.2 : 0.95)
			const drop = 10 + 5 * R(j, 7) - 5 * v
			c.save()
			c.translate(trunk, y0 + 6 * R(j, 1))
			c.scale((length * side) / 30, drop / 14)
			const bough =
				R(j, 9) < 0.42
					? 'M-1-3C9-5 11 6 19 6Q27 7 31 11L27 11 28 14 22 12 18 14 19 11 13 12 9 10 7 12 5 8 0 7Z'
					: 'M-1-4C6-3 11 4 17 5L24 7 30 8 28 10 34 11 25 13 23 11 20 14 17 12 11 14 13 10 7 10 8 8 0 6Z'
			fill(bough, 1, paper)
			fill(bough, strength * ((dark ? 0.15 : 0.56) + R(j, 4) * 0.35))
			line('M4 6Q11 9 18 9 M14 10l-3 3 M20 10l4 1', 0.74 * strength, 0.91)
			const cap =
				i % 3 === 0
					? 'M-2-4Q2-7 8-3C10-1 11 3 16 3Q19 2 22 5T31 8Q29 11 23 9C17 6 13 10 9 5Q5 0-1 2Z'
					: 'M-2-4Q4-7 9-2T18 3C24 3 25 8 31 7Q28 11 21 8Q17 6 12 7L5 3-1 4Z'
			fill(cap, 1, paper)
			if (dark) fill(cap, strength * (0.67 + 0.32 * R(j, 8)))
			line('M-1-4Q4-7 9-2T18 3 M23 6l5 2', strength * 0.84, 1.14)
			if (i < 4) {
				line('M4 6l-1 3m5-1-2 4m5-2 1 4m5-4-1 4m5-4 3 3m3-4 5 2', strength * 0.71, 0.97)
				if (R(j, 28) > 0.48) fill('M11 1Q15-1 18 2L24 5 18 5Z', 0.95, dark ? p.ink : paper)
			}
			c.restore()
		}
	}
	fill('M4-88L6-94 4-93 8-102 9-96 12-91 9-92 12-87 8-89Z', strength)
	line('M-5 0h9m2 1h5', strength * 0.66, 1.3)
	c.restore()
}

// Knock out the silhouette before painting each tree. Overlapping firs
// should keep the same value even when there is only a sliver of bank.
function copse(
	g: Pen,
	p: Place,
	from: number,
	width: number,
	base: number,
	slope: number,
	n: number,
	height: number,
	alpha: number,
) {
	const { W, H, B, R, s, paper } = p
	const { c, fill } = g
	const fir = new Path2D(
		'M0-1L-.084-.64H-.045L-.16-.43H-.09L-.207-.215H-.13L-.23 0H.22L.126-.28H.19L.072-.48H.128L.049-.66H.08Z',
	)
	for (let i = 0; i < n; i++) {
		const f = R(i, from)
		const y = base + slope * f
		const h =
			Math.min(s, B / 185) *
			height *
			(0.27 + 0.73 * R(i, from + 2) ** 2) *
			(0.45 + 0.55 * Math.sin(f * Math.PI))
		c.save()
		c.translate((W * (from + width * f)) / 1000, H - (B * y) / 200)
		c.rotate((R(i, 11) - 0.5) * 0.16)
		c.scale(h * (0.64 + 0.54 * R(i, 10)), h)
		fill(fir, 1, paper)
		fill(fir, alpha * (0.64 + 0.36 * R(i, 6)))
		c.restore()
	}
}

function drifts(p: Place) {
	const { W, H, B, s, hair, paper, light, wash, R, dark, detail } = p
	const g = p.ground(200, smooth(B / 54))
	const { fill, line, box, c, three, etch, path, tint } = g
	function drift(d: string, a: number) {
		const outline = path(`${d}V202H-2Z`)
		fill(outline, 1, paper)
		fill(outline, a * (dark ? 1 : 0.61), wash)
		etch(d, (0.14 + 0.16 * detail) * (a < 0.1 ? 1.22 : 0.76))
	}
	// The two drifts cross. Leave clean paper between the shadow and lip.
	drift('M-1 89C121 68 272 124 406 127Q526 130 673 90C762 67 794 86 862 65S953 57 1001 30', 0.13)
	tint(
		'M378 127Q539 131 662 93Q590 117 541 126T378 127 M787 77Q881 67 929 53Q886 72 787 77',
		0.17 * detail,
		wash,
	)
	copse(g, p, 35, 76, 82, -11, 19, 63, 0.25)
	copse(g, p, 259, 114, 75, -30, 37, 47, 0.32)
	copse(g, p, 409, 69, 47, 7, 14, 25, 0.16)
	copse(g, p, 557, 75, 63, 11, 21, 48, 0.24)
	copse(g, p, 621, 86, 74, 12, 24, 65, 0.3)
	copse(g, p, 711, 25, 83, -1, 5, 35, 0.24)
	copse(g, p, 778, 87, 83, 9, 19, 49, 0.27)
	copse(g, p, 937, 102, 83, 35, 37, 67, 0.36)
	drift(
		'M-1 112C118 113 171 84 254 119C415 182 489 143 648 115C756 97 795 122 860 105S945 105 1001 72',
		0.19,
	)
	etch('M507 143Q603 121 663 118 M744 114Q782 118 819 115 M919 100Q966 95 1001 78', 0.32 * detail)
	copse(g, p, 313, 43, 50, -8, 10, 21, 0.36)
	copse(g, p, 630, 47, 45, 8, 9, 17, 0.39)
	copse(g, p, 932, 51, 58, 18, 15, 50, 0.46)
	copse(g, p, 973, 64, 77, 18, 18, 98, 0.54)
	// Windbreak with a small bird above the wire.
	const posts = [
		// biome-ignore lint/suspicious/noApproximativeNumericConstant: a place on the pane, not ln 2
		[0.693, 49, 7],
		[0.719, 49, 12],
		[0.76, 48, 20],
		[0.819, 49, 29],
		[0.902, 53, 52],
		[1.014, 84, 64],
	]
	let previous: [number, number] | undefined
	for (const [f, y0, height] of posts) {
		const x = f * W
		const y = H - (y0 * B) / 200
		const h = height * s
		const lean = h * (f === 0.902 ? 0.064 : -0.06)
		const top = y - h
		if (previous) {
			const [px, py] = previous
			line(
				`M${px} ${py}Q${(x + px) * 0.5} ${py + h * 0.24} ${x + lean} ${top + h * 0.2}`,
				0.7,
				hair,
			)
		}
		previous = [x + lean, top + h * 0.2]
		c.save()
		c.translate(x, y)
		c.rotate(lean / h)
		box(-h * 0.072, -h, h * 0.145, h, 0.91)
		box(-h * 0.072, -h, h * 0.047, h, 0.45, paper)
		box(-h * 0.104, -h, h * 0.215, h * 0.082, 0.8)
		box(h * 0.088, -h * 0.72, h * 0.041, h * 0.35, 0.58)
		c.restore()
		if (f === 0.902) {
			c.save()
			c.translate(x + lean, top)
			const scale = Math.min(s * 1.08, W / 491, B / 165)
			c.scale(scale, scale)
			fill('M-9-9L-5-11Q-2-16 2-10Q6-8 9-8L15-10 10-5 7-5Q5 0 1-1Q-5-1-5-8Z', 0.96)
			fill('M-5-8Q-1-4 4-4Q4-1 1-1Q-4-1-5-8', 1, light)
			box(-3.5, -11, 1.2, 1.3, 1, paper)
			line('M0-2v3m3-4 1 3M0-9l6 2', 0.9, 0.86)
			c.restore()
		}
	}
	drift('M-1 129C145 122 282 181 466 167S662 138 787 146Q906 159 1002 106', 0.09)
	tint('M572 168Q696 138 793 150T1001 115V132C916 160 846 172 768 157Q700 146 572 168', 0.18, wash)
	etch('M501 172Q581 162 651 155M664 153l33-3 M849 153q86-2 154-39 M832 163Q921 173 996 145', 0.31)
	drift(
		'M-2 111C52 100 87 96 138 105S267 119 362 154C514 208 609 169 737 174S939 181 1002 154',
		0.036,
	)
	tint(
		'M0 121Q54 102 151 113C287 132 331 154 382 167Q197 119 148 128L166 126Q85 121 0 148Z M828 182Q928 181 1001 159Q948 185 828 182Z',
		dark ? 0.175 : 0.115,
		wash,
	)
	etch(
		'M0 116Q65 101 117 108 M191 120Q235 124 288 141 M425 176Q467 187 522 185 M664 176l55 2 M868 182Q935 180 1001 158',
		0.47,
	)
	etch(
		'M0 176Q55 143 144 152 M72 161l21-3 M101 158Q171 156 223 172 M293 183l31 5 M862 190Q945 182 1001 161',
		0.27,
	)
	// Reflected light below the branches and a crooked path to the trees.
	for (const [x, y, height, a, id] of [
		[0.001, 89, 68, 0.4, 5],
		[0.043, 94, 85, 0.54, 1],
		[0.06, 86, 30, 0.73, 7],
		[0.252, 73, 33, 0.43, 3],
		[0.282, 69, 19, 0.3, 6],
		[0.185, 83, 54, 0.77, 2],
		[0.129, 85, 129, 1, 4],
	]) {
		const k = Math.min(s * 1.1, B / 254, W / 634)
		const foot = H - (B * y) / 200
		c.save()
		c.translate(x * W, foot)
		c.scale((height * k) / 90, k)
		fill('M-16 0Q-6-4 18 0L44 4 31 4 88 10 62 9 70 12 17 5Z', 0.39, wash)
		line('M-15 2h23m4 1 33 6', 0.35, 1)
		c.restore()
		pine(g, p, x * W, foot, height * k, a, id)
		if (id === 4) three(x * W + 8 * k, foot - 46 * k, 1.27 * k, 1, light)
	}
	for (let i = 0; i < 11; i++) {
		const f = 0.025 + 0.965 * ((i + 0.24 * R(i, 12)) / 10.2) ** 1.24
		const a = f * TAU
		const x = (0.157 + 0.245 * f + 0.031 * Math.sin(a)) * W
		const y = H - B * (0.392 - 0.401 * f + 0.029 * Math.sin(a))
		const angle = Math.atan2(
			B * (0.401 - 0.029 * TAU * Math.cos(a)),
			W * (0.245 + 0.031 * TAU * Math.cos(a)),
		)
		const wide = (2.55 + 4.6 * f) * s
		const distance = (2.3 + 3.3 * f) * s
		c.save()
		c.translate(x, y)
		c.rotate(angle)
		for (const side of [-1, 1]) {
			c.save()
			c.translate(side * wide * 0.68, side * distance)
			c.rotate(side * 0.23 + R(i, 4) * 0.16)
			c.scale(wide, wide)
			fill(
				'M-.48-.24Q-.12-.4.36-.28L.56-.19V.21Q.23.34-.24.22L-.48.08Z',
				(0.32 + 0.47 * f) * (0.56 + detail * 0.44),
			)
			line('M-.34.05Q.04.24.55.11', 0.9, 0.19, paper)
			c.restore()
		}
		c.restore()
	}
	// The bird faces the bare hips of a wild rose emerging from the drift.
	c.save()
	c.translate(0.961 * W, H - 0.066 * B)
	c.scale(s, s)
	line(
		'M0 3Q1-30-14-49M-5-31Q-17-35-25-34M-21-34l-8-6M-12-46l1-9 M-2-17Q8-34 15-36L23-45M11-35 9-43 M-1-12Q-9-21-17-22L-22-27',
		0.8,
		1.12,
	)
	for (const [x, y, a] of [
		[-29, -41, -0.8],
		[-12, -56, 0.1],
		[8, -44, -0.3],
		[23, -46, 0.42],
		[-23, -28, -0.7],
	]) {
		c.save()
		c.translate(x, y)
		c.rotate(a)
		fill('M0 0C-4-2-3-6 0-6C3-6 3-2 0 0', 0.98)
		line('M-2-8L0-6 1-8 M-1-3v-1', 0.94, 0.88, light)
		c.restore()
	}
	fill('M-11 2Q-6-1 14 1L3 3Z', 0.64)
	c.restore()
	// Broken reeds show through on the near side.
	for (const [x, y] of [
		[0.006, 0.215],
		[0.084, 0.115],
		[0.865, 0.083],
		[0.99, 0.087],
	]) {
		c.save()
		c.translate(x * W, H - y * B)
		c.scale(s, s)
		for (let i = 0; i < 8; i++) {
			const j = Math.floor(x * 1000) + i
			const h = 5 + R(j, 2) ** 2 * 29
			const dx = (R(j, 9) - 0.4) * h
			line(
				`M${(R(j, 6) - 0.5) * 18} 0q${dx * 0.5} ${-h * 0.71} ${dx} ${-h}`,
				0.32 + R(j, 10) * 0.38,
				1,
			)
			box(-10 + R(j, 3) * 26, 1 + R(j, 7) * 5, 3 + R(j, 4) * 7, 1, 0.35)
		}
		c.restore()
	}
	for (let i = 0; i < 137; i++) {
		const x = R(i, 2)
		const y = H - B * (0.017 + 0.28 * R(i, 3)) * (1 - 0.85 * Math.sin(x * Math.PI))
		box(x * W, y, (1 + R(i, 4) ** 3 * 7) * s, hair, (0.17 + 0.29 * R(i, 5)) * detail)
	}
}

function create(p: Place): Draw | undefined {
	const { W, H, u, B, layer, top, X, R, fade, ink, paper, opacity } = p
	if (H <= top) return undefined
	// Four windows around the writing area. In a narrow pane there are
	// just two, above the greeting and beneath the ideas.
	const stop = Math.ceil(H - B * 0.08)
	// For a thin margin the top and bottom canvases already cover all
	// visible flakes. Avoid advancing two near-empty side strips.
	const margin = p.safe.left - p.origin
	const l = margin < 18 ? p.origin : Math.ceil(p.safe.left)
	const r = margin < 18 ? p.origin + p.viewWidth : Math.floor(p.safe.right)
	type Flake = {
		x: number
		y: number
		a: number
		size: number
		sway: number
		phase: number
		rate: number
		period: number
		stamp: HTMLCanvasElement | null
		radius: number
		side: number
		bank: number
	}
	/** A flake in one window, and where it was last painted there. */
	type Mark = { flake: Flake; dirty: boolean; x: number; y: number }
	type Field = {
		x: number
		right: number
		y: number
		bottom: number
		c: CanvasRenderingContext2D
		flakes: Mark[]
	}
	const fields: Field[] = []
	function field(x0: number, y: number, x1: number, bottom: number) {
		const x = Math.max(x0, p.origin)
		const right = Math.min(x1, p.origin + p.viewWidth)
		if (right <= x || bottom <= y) return
		fields.push({
			x,
			right,
			y,
			bottom,
			c: layer(x, y, right - x, bottom - y, 1, true).c,
			flakes: [],
		})
	}
	field(0, top, l, stop)
	field(l, top, r, Math.ceil(p.safe.upper))
	field(r, top, W, stop)
	field(l, Math.floor(p.safe.lower), r, stop)
	if (B > 2) drifts(p)
	if (!fields.length) return undefined
	// Retain last damage bounds. Erase every old flake before adding any new
	// ones, so flakes can cross without leaving a hole or a trail.
	const count = clamp((W * H) / 1890 + smooth((625 - H) / 220) * W * 0.109, 80, 442)
	// Cache three sizes of tumbling crystal and two rounder nearby flakes.
	// Use a single blit for each one, even when several branches cross.
	function flakeStamp(r: number, angle: number, crystal: boolean) {
		const tile = document.createElement('canvas')
		tile.width = tile.height = 2 * Math.ceil(r + 1)
		const c = tile.getContext('2d') as CanvasRenderingContext2D
		c.fillStyle = c.strokeStyle = ink
		c.translate(tile.width / 2, tile.height / 2)
		c.rotate(angle)
		if (crystal) {
			c.lineWidth = 1.06
			for (let i = 0; i < 6; i++) {
				c.moveTo(0, 0)
				c.lineTo(0, -r)
				if (r > 4) {
					c.moveTo(-0.31 * r, -0.73 * r)
					c.lineTo(0, -0.49 * r)
					c.lineTo(0.31 * r, -0.73 * r)
				}
				c.rotate(TAU / 6)
			}
			c.stroke()
		} else {
			c.ellipse(0, 0, r, r * 0.82, 0, 0, TAU)
			c.fill()
		}
		return tile
	}
	const stamps = [
		flakeStamp(1.29 * u, 0.4, false),
		flakeStamp(1.79 * u, -0.5, false),
		flakeStamp(3.36 * u, -0.17, true),
		flakeStamp(4.85 * u, 0.3, true),
		flakeStamp(5.57 * u, -0.43, true),
	]
	for (let i = 0; i < count; i++) {
		const r = R(i, 2)
		const near = r > 0.73
		const size = Math.max(1.23, u * (1.38 + 1.98 * r ** 3))
		const stamp =
			r > 0.941 ? stamps[2 + Math.floor(3 * R(i, 16))] : near ? stamps[r > 0.86 ? 1 : 0] : null
		const radius = stamp ? stamp.width / 2 : size / 2
		const flake: Flake = {
			x: X(i) * W,
			y: R(i, 14),
			a: smooth(count - i) * (0.51 + 0.47 * r),
			size,
			sway: (near ? 17 : 6) * u,
			phase: TAU * R(i, 5),
			rate: TAU / (24 + 17 * R(i, 4)),
			period: near ? 97 + 32 * R(i, 3) : 161 + 83 * R(i, 3),
			stamp,
			radius,
			side: Math.ceil(2 * radius) + 3,
			bank: H - B * (0.085 + 0.372 * (0.5 + 0.5 * Math.cos(TAU * (X(i) - 0.056)))),
		}
		const reach = flake.sway * 1.36 + radius
		for (const part of fields) {
			if (flake.x + reach < part.x || flake.x - reach >= part.right) continue
			// Materialise only the local damage record. All appearances of a
			// flake share the same immutable trajectory across tile boundaries.
			part.flakes.push({ flake, dirty: false, x: 0, y: 0 })
		}
	}
	function fall(t: number, { c, flakes, y: start, bottom }: Field) {
		c.fillStyle = paper
		c.globalAlpha = 1
		for (let i = 0; i < flakes.length; i++) {
			const f = flakes[i]
			if (f.dirty) {
				c.fillRect(f.x, f.y, f.flake.side, f.flake.side)
				f.dirty = false
			}
		}
		c.fillStyle = ink
		for (let i = 0; i < flakes.length; i++) {
			const f = flakes[i].flake
			const q = fract(f.y + t / f.period)
			const y = H * q
			const radius = f.radius
			if (y + radius < start || y - radius > bottom) continue
			const x = f.x + f.sway * (Math.sin(t * f.rate + f.phase) + 0.35 * Math.sin(0.31 * t + q * 8))
			const alpha = f.a * fade(x, y, radius) * smooth((f.bank - y) / (42 * u))
			if (alpha < 0.01) continue
			c.globalAlpha = alpha * opacity
			if (f.stamp) c.drawImage(f.stamp, x - radius, y - radius)
			else c.fillRect(x - radius, y - radius, f.size, f.size)
			flakes[i].dirty = true
			flakes[i].x = Math.floor(x - radius) - 1
			flakes[i].y = Math.floor(y - radius) - 1
		}
	}
	let index = -1
	return (t) => {
		if (index < 0) {
			for (const part of fields) fall(t, part)
		} else {
			fall(t, fields[index])
		}
		index = (index + 1) % fields.length
	}
}

export default {
	look: 'glass',
	fps: 1000 / 34,
	still: 0,
	seed: 2,
	sideLift: 0.79,
	create,
} satisfies Scene
