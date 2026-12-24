/** Sprout garden: grasses and flowers along the bottom, seeds on the air and a butterfly. */
import { TAU, fract, smooth } from './ink.js'
import type { Draw, Pen, Place, Scene } from './pen.js'

// A pair of young leaves unrolling from the tip. Keep the stepped
// geometry of Sprout in the branching veins, with a softer outer edge.
const left = new Path2D('M0 0C-14 0-29-6-34-25L-28-24-30-29C-9-28 1-18 0 0Z')
const right = new Path2D('M1-13C0-32 17-39 34-40L31-33 35-35Q28-12 1-13Z')
const veins = new Path2D(
	'M0 1V-13L27-34 M-1-3L-26-23 M-8-9H-17V-13H-23 M-15-14V-21 M11-21H19V-24H24 M16-25V-32',
)
const shade = new Path2D(
	'M-1-2Q-24-3-32-24L-25-21-20-14-13-13Z M2-14L15-24 23-25 31-31Q24-15 2-14Z',
)
const leaflet = new Path2D('M0 0Q-19-4-20-14Q-5-17 0 0Z')
const husk = new Path2D('M0 0Q-4-7 0-10Q4-7 0 0Z')
const tuft = new Path2D('M0 0Q0-5 2-11M-5-14Q-3-10 2-11T8-13M-2-16L2-11 6-16M2-17V-11')

// Some of the parachutes have lifted out of the right side of the head.
function dandelion(g: Pen, p: Place, x: number, y: number, k: number) {
	const { c, line, box, fill } = g
	c.save()
	c.translate(x, y)
	c.scale(k, k)
	fill('M-1 0C-21 56 15 108-36 170C11 99-24 64 1 0Z', 0.86)
	line('M0 0C-23 61 15 105-36 170', 0.87, 1.24)
	fill(
		'M-7 85Q-28 46-55 52L-42 60  -47 61 -31 68 -37 69 -20 75 -23 78Z M-13 123Q-1 79 29 74L23 85H28L13 95 19 96 3 105H7Z',
		0.52,
	)
	line('M-8 84Q-23 65-48 55 M-13 122Q4 92 24 80', 0.88, 1.13)
	for (let i = 0; i < 44; i++) {
		if (i > 3 && i < 11 && i !== 8) continue
		c.save()
		c.rotate(((i + 0.45 * p.R(i, 8)) * TAU) / 44)
		const r = 20 + 13 * p.R(i, 4)
		const a = 0.64 + 0.36 * p.R(i, 6)
		line(`M0-2Q-1-11 0 ${-r}`, a * 0.57, 1.04)
		c.translate(0, -r)
		c.rotate(p.R(i, 1) - 0.5)
		line('M-4-2Q0 1 4-2M-2-3 0 0 2-3M0 0v-4', a, 1.08)
		box(-0.99, -1, 2, 2, a)
		c.restore()
	}
	for (let i = 0; i < 17; i++) {
		const r = 4 + 16 * p.R(i, 8)
		const a = i * 2.4
		box(r * Math.cos(a), r * Math.sin(a), 1.9, 1.8, 0.53)
	}
	fill('M-5 1L-2-5 4-3 5 1 1 4Z', 0.93)
	line('M-8 86l-17-15m14 43 19-18M-11 74l-21-11M-16 133l-18 15', 0.58, 0.91)
	for (let i = 0; i < 16; i++) {
		const a = i * 2.39
		const r = 34 + 6 * p.R(i, 55)
		box(Math.cos(a) * r, Math.sin(a) * r, 1.54, 1.54, 0.47)
	}
	c.restore()
}

function bells(g: Pen, x: number, y: number, k: number, a: number) {
	const { c, line, fill } = g
	c.save()
	c.translate(x, y)
	c.rotate(a)
	c.scale(k, k)
	line('M0 0Q-15-38-31-16C-43 5-21 72-65 118 M-33 18Q-16-6-10 12 M-32-10Q-48-24-57-8', 0.83, 1.24)
	fill('M-32 27Q-41 5-62 8Q-56 19-32 27 M-33 47Q-21 22-6 23Q-10 37-33 47', 0.44)
	line('M-32 27L-54 12 M-33 47L-13 28', 0.8, 0.95)
	for (const [dx, dy, size, tilt] of [
		[-56, -9, 0.74, 0.33],
		[0, -1, 1, -0.24],
		[-10, 11, 0.65, -0.42],
	]) {
		c.save()
		c.translate(dx, dy)
		c.rotate(tilt)
		c.scale(size, size)
		const bell = 'M0-2C-8-2-4 10-13 14L-6 13 -3 17 1 13 6 15 11 13Q7 10 6 6Q5-2 0-2Z'
		fill(bell, 0.44)
		line(bell, 0.79, 1.08)
		line('M-1 1Q-1 9-5 12 M2 2L4 11 M-1 15v5', 0.88, 1.07)
		c.restore()
	}
	c.restore()
}

// Joined at the foot, open at the tips. Each clump has its own direction
// of growth and a strip of bare paper down one side of its nearest leaves.
function meadow(g: Pen, p: Place, flip: boolean) {
	const { W, s, B, R, hair, detail, paper, dark, wash } = p
	const { c, line, fill, box } = g
	const clumps = flip
		? [
				[0.023, 94, 0.12],
				[0.097, 42, -0.32],
				[0.152, 67, 0.49],
				[0.204, 54, 0.16],
				[0.32, 34, -0.41],
				[0.394, 14, 0.5],
			]
		: [
				[0.012, 56, -0.22],
				[0.061, 102, 0.42],
				[0.131, 39, -0.48],
				[0.173, 62, 0.25],
				[0.257, 37, -0.22],
				[0.294, 18, 0.45],
			]
	const blade = new Path2D('M-3 1Q-6-35 11-49Q0-33 2 1Z')
	const folded = new Path2D('M-3 1Q-13-33 10-49Q19-30 3 2Z')
	const spine = new Path2D('M0 0Q-1-26 9-45')
	const seed = flip ? 151 : 211
	for (const [j, [place, height, sway]] of clumps.entries()) {
		const x = W * place
		const h = Math.min(height * s, B * 0.51)
		const spread = Math.min(W * 0.05, 43 * s)
		const tone = (1 - place * 1.65) * (0.66 + 0.34 * detail)
		for (let i = 0; i < 13 + 6 * R(j, seed); i++) {
			const id = seed + j * 19 + i
			const reach = R(id, 1) - 0.5
			const len = h * (0.27 + 0.91 * R(id, 2) ** 2) * (1 - Math.abs(reach) * 0.55)
			const lean = 1.7 * reach + sway * 0.72
			c.save()
			c.translate(x + reach * spread, 3)
			c.rotate(lean)
			c.scale(len / 49, len / 49)
			if (i > 13 && j < 5) {
				const broad = R(id, 7) > 0.49
				const path = broad ? folded : blade
				fill(path, 1, paper)
				fill(path, tone * (dark ? 0.52 : 0.31), wash)
				line(path, 0.64 * tone, 0.93)
				line(spine, 0.82 * tone, 0.99)
				if (broad) line('M2-27l-5-4M1-19l7-5 M4-33l4-3', 0.56 * tone, 0.86)
			} else {
				fill(blade, tone * (0.13 + 0.44 * R(id, 3)))
			}
			c.restore()
			box(x + reach * spread * 2, -R(id, 6) * 9 * s, s * (1 + R(id, 8) * 6), hair, tone * 0.65)
		}
	}
}

function daisy(g: Pen, p: Place, x: number, y: number, z: number, tilt: number) {
	const { c, fill, line, box } = g
	c.save()
	c.translate(x, y)
	c.scale(z, z)
	c.rotate(tilt)
	line('M0 0Q11 32-9 97M4 33Q18 8 26 14', 0.85, 1.42)
	fill('M3 40Q-3 21-20 22Q-13 36 3 40M25 14Q19 3 31 8Q36 15 25 14Z', 0.61)
	line('M3 40l-18-15 M4 47Q12 29 23 31Q18 42 4 47', 0.77, 1.04)
	// Each flower opens at a different angle. Foreshorten the far petals.
	const n = tilt > 0.25 ? 7 : 11
	c.scale(1, tilt > 0.25 ? 0.49 : 0.92)
	for (let i = 0; i < n; i++) {
		c.save()
		c.rotate((TAU * (i + p.R(i, 58) * 0.32)) / n)
		c.scale(1, 0.82 + p.R(i, 60) * 0.51)
		const d = 'M0-2Q-6-8-4-14L-1-13 1-15Q6-13 0-2Z'
		fill(d, 1, p.paper)
		fill(d, (p.dark ? 0.63 : 0.21) * (0.68 + p.R(i, 44) * 0.32))
		line(d, 0.83, 0.93)
		c.restore()
	}
	fill('M-4 0Q-3-6 2-4Q7-2 3 3Q-2 6-4 0Z', 1, p.light)
	box(-1, -2, 1.7, 1.7, 0.86, p.paper)
	c.restore()
}

function bed(p: Place, x: number, width: number, flip: boolean) {
	const { W, H, B, s, plate, R } = p
	const g = plate(x, H - B, width, B, smooth(B / 47))
	const { c, line, fill } = g
	c.save()
	c.translate(flip ? W : 0, H)
	c.scale(flip ? -1 : 1, 1)
	meadow(g, p, flip)
	// Wild oats, drawn in small groups that stop short of the stems.
	const oats = flip
		? [
				[0.007, 106, 19],
				[0.062, 99, -11],
				[0.151, 58, -21],
				[0.175, 83, 24],
				[0.327, 38, 13],
				[0.342, 41, 28],
			]
		: [
				[0.024, 122, 11],
				[0.034, 76, 31],
				[0.105, 54, -19],
				[0.197, 49, 33],
				[0.277, 60, -15],
				[0.295, 43, 9],
			]
	for (const [place, height, lean] of oats) {
		const size = Math.min(height * s, B * (flip ? 0.51 : 0.49))
		c.save()
		c.translate(place * W, 2)
		c.scale(size / 78, size / 78)
		c.rotate(lean * 0.011)
		line('M0 0Q-10-35 0-74', 0.59, 1.1)
		const count = 5 + Math.floor(R(place * 1000, 37) * 4)
		for (let i = 0; i < count; i++) {
			c.save()
			c.translate(-4 + i * 0.65, -74 + (count - i - 1) * 4.9)
			c.rotate(i === count - 1 ? 0.2 : i % 2 ? 0.76 : -0.65)
			fill(husk, 0.48 + i * 0.041)
			c.restore()
		}
		c.restore()
	}
	// Two arching grasses lean out beyond the denser leaves. Their grain
	// heads are much smaller than the broad oat husks in the foreground.
	for (const [at, height, lean] of flip
		? [
				[0.206, 112, -19],
				[0.271, 55, 43],
			]
		: [
				[0.071, 96, -43],
				[0.27, 76, 43],
				[0.296, 31, 36],
			]) {
		c.save()
		c.translate(W * at, 2)
		c.scale(Math.min(s, W / 686, B / 185), Math.min(s, B / 192))
		line(`M0 0Q${lean * 0.14} ${-height * 0.85} ${lean} ${-height}`, 0.61, 1.11)
		c.translate(lean, -height)
		c.rotate(Math.atan2(0.86 * lean, 0.15 * height))
		for (let j = 0; j < 8; j++) {
			c.save()
			c.translate(0, 1 - j * 2.88)
			c.rotate(j === 7 ? 0 : j % 2 ? 0.5 : -0.52)
			c.scale(0.49, 0.64)
			fill(husk, 0.82 - 0.04 * j)
			c.restore()
		}
		line('M0 1v-28', 0.72, 1)
		c.restore()
	}
	const z = Math.min(s, W / 584, B / 225)
	if (flip) {
		bells(g, W * 0.29, -z * 93, z * 1.12, -0.19)
		c.save()
		c.translate(W * 0.364, 1)
		c.scale(z, z)
		line('M0 0Q0-32 14-40 M1-13Q7-29 23-23M9-34Q8-42-1-43', 0.78, 1.25)
		fill(
			'M-1-43Q-9-39-11-50Q-1-51-1-43M14-40Q12-50 24-50Q24-42 14-40M23-23Q30-29 34-20Q27-17 23-23',
			0.65,
		)
		c.restore()
	} else {
		dandelion(g, p, W * 0.136, -z * 151, z)
		daisy(g, p, W * 0.222, -z * 83, z, 0.09)
		daisy(g, p, W * 0.271, -z * 52, 0.72 * z, 0.33)
	}
	c.restore()
}

const leaves = [
	[0.36, 1.43, 1.29, -0.04],
	[0.58, -1.62, 1.56, 0.17],
	[0.78, 1, 1.08, 0.25],
]
const crown = [left, right]
const ridges = new Path2D('M0 0Q-6-8-17-12 M-6-6l-1-4 M-10-8l-6 1')
const feelers = new Path2D('M0 6V-3L-2-7 M0-3L2-8')
const wing = new Path2D('M0 1Q4-10 14-12Q17-2 8 1C17 1 8 15 2 8Z')
const wingVeins = new Path2D('M0 1Q4-10 14-12Q17-2 8 1C17 1 8 15 2 8Z M1 2L8 1 M2 0L12-9')

function plant(p: Place, g: Pen, t: number, k: number) {
	const { W, H, B, s, light, paper } = p
	const { c, fill, line, three } = g
	const wave = Math.sin((TAU * t) / 23) + 0.34 * Math.sin((TAU * t) / 11)
	const x = W * 0.929
	const ex = W * 0.862 + 5 * k * wave
	const h = B * 0.61
	const bend = Math.min(0.08 * W, 78 * s)
	c.beginPath()
	c.moveTo(x, H + 1)
	c.bezierCurveTo(x - bend, H - 0.28 * h, ex + 12 * k, H - 0.71 * h, ex, H - h)
	c.strokeStyle = p.ink
	c.globalAlpha = 0.93
	c.lineWidth = Math.max(1 / p.D, 1.81 * k)
	c.stroke()
	// Grow the leaves from points on the moving stem, including the
	// returning leaf that bridges the curved stem and stepped shoot.
	for (const [v, dx, dy, tilt] of leaves) {
		const q = 1 - v
		c.save()
		c.translate(
			x * q ** 3 + 3 * (x - bend) * q * q * v + 3 * (ex + 12 * k) * q * v * v + ex * v ** 3,
			H + q ** 3 - h * (0.84 * q * q * v + 2.13 * q * v * v + v ** 3),
		)
		c.scale(dx * k, dy * k)
		c.rotate(tilt + wave * 0.038)
		fill(leaflet, 1, paper)
		fill(leaflet, 0.41, p.wash)
		line(leaflet, 0.89, 0.96)
		line(ridges, 0.83, 0.86)
		c.restore()
	}
	c.save()
	c.translate(ex, H - h)
	c.rotate(wave * 0.065 - 0.12)
	c.scale(k * 0.79, k * 0.79)
	for (const shape of crown) {
		fill(shape, 1, paper)
		fill(shape, 0.25, p.wash)
		line(shape, 0.93, 1.28)
	}
	fill(shade, 0.7, light)
	line(veins, 0.93, 1.21)
	three(-44, -35, 1.07, 0.96, light)
	c.restore()
}

// Two pairs of wings hinge at the thorax while the whole flight follows
// a slow, uneven figure eight above the bells.
function butterfly(g: Pen, x: number, y: number, k: number, t: number, light: string) {
	const { c, fill, line } = g
	c.save()
	c.translate(
		x + 18 * k * Math.sin(0.27 * t),
		y + k * (11 * Math.sin(0.47 * t) + 6 * Math.cos(0.28 * t)),
	)
	c.rotate(0.48 + 0.31 * Math.sin(t * 0.46))
	c.scale(k, k)
	line(feelers, 0.9, 1.3)
	for (const side of [-1, 1]) {
		c.save()
		c.scale(side * (0.69 + 0.28 * Math.sin(t * 2.3) + 0.08 * Math.sin(t * 3.8 + side)), 1)
		fill(wing, 0.81, light)
		g.box(10, -7, 2, 2, 0.93)
		g.box(6, 4, 1.6, 1.6, 0.85)
		line(wingVeins, 0.87, 0.97)
		c.restore()
	}
	c.restore()
}

function flight(g: Pen, x: number, y: number, k: number, angle: number, a: number) {
	const { c, line, box } = g
	c.save()
	c.translate(x, y)
	c.rotate(angle)
	c.scale(k, k)
	line(tuft, 0.98 * a, 1.3)
	box(-1.38, -2, 2.76, 3.48, a)
	c.restore()
}

// Follow a few seeds above the desk. The swaying arcs are small enough
// to repaint locally, even on the widest panes.
function air(p: Place): Draw[] {
	const { W, sky, top, u, R, fade } = p
	const strength = smooth((sky - 8) / 24)
	if (!strength) return []
	const gusts: Draw[] = []
	// Distant pollen follows a high arc. Dust falls away well before
	// the heading, but continues down the sides of a wider pane.
	const { H, B, plate } = p
	const mist = plate(0, top, W, H - top - B * 0.43)
	const grains = Math.min(320, W * 0.135 + 48)
	for (let i = 0; i < grains; i++) {
		const f = R(i, 60)
		const x = W * f
		const crest = 0.48 + 0.34 * Math.cos(5.2 * f) - 0.18 * Math.sin(8.4 * f)
		const edge = (1 - Math.sin(Math.PI * f)) ** 3
		const y = top + sky * (crest + (R(i, 61) + R(i, 62) - 1) * 0.64) + edge * R(i, 63) * H * 0.59
		const d = (1.05 + 1.33 * R(i, 64) ** 3) * u
		const alpha = strength * fade(x, y, d) * (0.22 + 0.57 * R(i, 65)) * smooth(grains - i)
		if (alpha > 0.03) mist.box(x, y, d, d, alpha)
	}
	// Three breezes of different lengths lift the seeds above the page.
	const groups = [
		[0.182, 0.59, 4, 0.36],
		[0.469, 0.32, 3, 0.26],
		[0.808, 0.52, 5, 0.37],
	]
	for (const [i, [f, rise, count, span]] of groups.entries()) {
		const width = Math.min(W * span, u * 377)
		const height = Math.min(153 * u, sky * (i === 1 ? 0.56 : 0.75))
		const x = f * W
		if (!p.inView(x - width / 2, width)) continue
		const y = top + sky * rise
		const g = p.layer(x - width / 2, y - height / 2, width, height, strength)
		const drift = (t: number) => {
			g.clear()
			for (let j = 0; j < count; j++) {
				const id = i * 23 + j
				const k = Math.min(height / 49, u) * (0.58 + R(id, 8) * 0.56) * (i === 1 ? 0.72 : 1)
				const a = t * (0.085 + 0.041 * R(id, 6)) + 4.7 * j
				const dx = x + width * (((j + R(id, 2) * 0.78) / count - 0.5) * 0.71 + Math.sin(a) * 0.094)
				const dy = y + height * ((R(id, 4) - 0.41) * 0.48 + Math.cos(a * 1.56) * 0.097)
				const alpha = fade(dx, dy, 17 * k) * (0.62 + 0.36 * R(id, 15))
				flight(g, dx, dy, k, 0.24 + 0.48 * Math.cos(a), alpha)
				for (let l = 0; l < 2; l++) {
					const tx = dx + (R(id, 20 + l) - 0.5) * width * 0.17
					const ty = dy + (R(id, 24 + l) - 0.5) * height * 0.22
					const r = (1.4 + R(id, 42 + l)) * k
					g.box(tx, ty, r, r, alpha * 0.65)
				}
			}
		}
		gusts.push(drift)
	}
	return gusts
}

function create(p: Place): Draw | undefined {
	const { W, H, B, s, layer, R, light } = p
	const gusts = air(p)
	const blow = (t: number) => {
		for (const move of gusts) move(t)
	}
	if (B < 7) return gusts.length ? blow : undefined
	const west = p.inView(0, W * 0.5)
	const east = p.inView(W * 0.5, W * 0.5)
	if (west) bed(p, 0, W * 0.425, false)
	if (east) bed(p, W * 0.523, W * 0.477, true)
	const z = Math.min(s, W / 584, B / 225)
	const a = smooth((B - 10) / 46)
	const reach = Math.min(321 * z, W * 0.34)
	const k = Math.min(1.28 * s, W / 386, B / 172)
	const stemX = W * 0.862 - 66 * k
	const stemHeight = B * 0.61 + 51 * k
	const left = west ? layer(0.136 * W, H - 228 * z, reach + 42 * z, 122 * z, a) : undefined
	const wings = east
		? layer(W * 0.705 - 45 * z, H - B * 0.63 - 42 * z, 90 * z, 84 * z, a)
		: undefined
	const end = Math.max(0.932 * W, 0.896 * W + 38 * k)
	const right = east ? layer(stemX, H - stemHeight, end - stemX, stemHeight, a) : undefined
	type Grain = { x: number; y: number; k: number; phase: number }
	const grains = new Map<Pen, Grain[]>()
	let seedIndex = 0
	function scatter(
		g: Pen | undefined,
		count: number,
		x: number,
		height: number,
		dx: number,
		dy: number,
	) {
		if (!g) return
		const own: Grain[] = []
		for (let n = 0; n < count; n++) {
			const i = seedIndex++
			own.push({
				x: x + dx * R(i, 2),
				y: H - height - dy * R(i, 4),
				k: z * (1.16 + 1.61 * R(i, 3)),
				phase: i * 2.46,
			})
		}
		grains.set(g, own)
	}
	scatter(left, 10, W * 0.14, 118 * z, reach, 93 * z)
	scatter(
		right,
		11,
		stemX + (end - stemX) * 0.1,
		stemHeight * 0.36,
		(end - stemX) * 0.8,
		stemHeight * 0.57,
	)
	scatter(wings, 7, W * 0.705 - 31.5 * z, B * 0.63 - 31.5 * z, 63 * z, 63 * z)
	function pollen(g: Pen, t: number) {
		for (const { x, y, k, phase } of grains.get(g) ?? []) {
			const v = (TAU * t) / (22 + phase * 0.26) + phase
			g.box(x + Math.cos(v) * k * 3.1, y + Math.sin(v) * k * 1.68, k, k, 0.58)
		}
	}
	// Paint each detail separately so that the compositor can skip all
	// the ground between them. Give the faster wing beats every other tick.
	const paths = [
		[0.027, -18],
		[0.146, -12],
		[0.234, 16],
		[0.408, -19],
		[0.51, 26],
		[0.766, -9],
		[0.827, 16],
	]
	const order = [
		wings,
		left,
		gusts[0],
		wings,
		right,
		gusts[1],
		wings,
		left,
		gusts[2],
		wings,
		right,
	].filter((part) => part !== undefined)
	let index = -1
	return (t) => {
		const bank = order[index]
		if (!bank) blow(t)
		else if (typeof bank === 'function') bank(t)
		if (left && (!bank || bank === left)) {
			left.clear()
			for (let i = 0; i < paths.length; i++) {
				const [phase, rise] = paths[i]
				const f = fract(phase + t / 59)
				const a = smooth(f / 0.105) * smooth((1 - f) / 0.29) * (0.62 + 0.38 * R(i, 7))
				const x = W * 0.136 + 18 * z + f * reach
				const y = H - 151 * z - z * (23 * f + rise + 11 * Math.cos(i + t * 0.27))
				flight(left, x, y, z * (0.67 + 0.48 * R(i, 3)), 0.39 + 0.57 * Math.sin(i * 7 + t * 0.3), a)
			}
			pollen(left, t)
		}
		if (right && (!bank || bank === right)) {
			right.clear()
			plant(p, right, t, k)
			pollen(right, t)
		}
		if (wings && (!bank || bank === wings)) {
			wings.clear()
			butterfly(wings, W * 0.705, H - B * 0.63, z * 1.07, t, light)
			pollen(wings, t)
		}
		index = (index + 1) % order.length
	}
}

export default {
	look: 'glass',
	fps: 1000 / 34,
	still: 0,
	seed: 4,
	create,
} satisfies Scene
