/** Moon print: a crescent over a lake, a far shore with firs, and a moored boat with its lamp. */
import { TAU, smooth, star } from './ink.js'
import { skyfield } from './night-sky.js'
import type { Draw, Place, Scene } from './pen.js'

function crescent(p: Place, axis: number) {
	const { W, u, sky, top, plate, R, light, wash, ink, dark } = p
	const k = Math.min(1.09 * u, sky / 82, W / 404)
	const cy = top + sky * 0.49
	skyfield(p, 0.49, (x, y) => smooth((Math.hypot(x - axis, y - cy) - 61 * k) / (48 * u)))
	if (k < 0.05 || !p.inView(axis - 166 * k, 345 * k)) return
	const g = plate(axis - 166 * k, cy - 36 * k, 345 * k, 80 * k, smooth((sky - 4) / 33))
	const { c, fill, line, box, three } = g
	c.translate(axis, cy)
	c.scale(k, k)
	const face = new Path2D('M-4-28A28.26 28.26 0 1 0 26 11C6 22-18-4-4-28Z')
	// Earthshine on the dark side, a broken limb and a few crater rims.
	fill('M-4-28A28.26 28.26 0 0 1 26 11C6 22-18-4-4-28Z', 0.061, wash)
	line('M5-27.4A28 28 0 0 1 27.8-3 M28 1v3', 0.22, 0.87)
	fill(face, dark ? 0.74 : 0.53)
	line('M-4-28A28.26 28.26 0 0 0 14 24.5 M17 22.6Q22 19 26 11', 0.95, 1.17)
	c.save()
	c.clip(face)
	fill('M-28-7Q-21 23 19 20L8 33H-29Z', 0.32)
	for (const [x, y, r] of [
		[-18, 2, 3.8],
		[-17, 10, 1.5],
		[-10, 17, 2.2],
		[-3, 22, 1.4],
		[-17, -10, 1.7],
	]) {
		c.beginPath()
		c.arc(x, y, r, 1.28, 5.1)
		c.strokeStyle = p.paper
		c.globalAlpha = 0.37
		c.lineWidth = 1.2
		c.stroke()
	}
	for (let i = 0; i < 21; i++)
		box(R(i, 2) * 48 - 26, R(i, 4) * 56 - 28, 1 + R(i, 7) * 2, 0.94, 0.38, p.paper)
	c.restore()
	// One wisp passes behind the limb. The other cuts across the
	// foreground, thinner at either tip than a one-pixel stroke.
	fill('M-161 9Q-134 9-119 4T-88 2Q-61-9-33-1L-65-2Q-76-3-86 4Q-99 2-116 6Z', 0.35, wash)
	line('M-144 11q18 0 35-5 M-102 5q6-2 16 0Q-66-5-32 1 M-111 14l37-5 24 1', 0.44, 0.94)
	const cloud =
		'M-44 27Q-13 26 5 23C29 19 38 22 59 15Q84 6 112 13T170 15Q145 20 105 17C86 16 65 22 48 23L7 26Z'
	fill(cloud, 0.95, p.paper)
	fill(cloud, 0.21, wash)
	line(
		'M-31 27Q-9 27 8 23T40 20 M47 19Q80 7 100 12 M107 13Q130 18 151 16 M66 23l15-2 32-1 M17 30q22-1 31-4',
		0.54,
		0.98,
	)
	line('M40 32l9-1 M95 24h14 M-101 18l31-4 15 1m7 0h6', 0.32, 0.75)
	three(49, -18, 1.28, 0.99, light)
	star(g, 76, -8, 0.73, 0.86, ink)
}

function shore(p: Place, axis: number) {
	const { W, H, B, s, hair, R, paper, wash, detail, dark } = p
	const g = p.ground(220, smooth(B / 44))
	const { fill, box, line, c, etch, tint, path } = g
	const level = H - B * 0.5
	const scale = Math.min(1, W / 880)
	// Low islands disappear into the open water below the moon.
	tint('M242 110Q302 106 342 97L379 89 406 95 440 98 503 110Z', 0.085, wash)
	etch('M300 105l44-9 35-7 31 7M367 98l11-5 12 4', 0.19 * detail)
	tint('M-1 102L84 89Q123 92 171 104L220 110H-1Z', 0.09, wash)
	etch('M49 96L82 89Q112 90 168 104', 0.18)
	tint('M-1 89Q53 100 78 98T165 110H-1Z', 0.14, wash)
	etch('M-1 89Q53 100 78 98T165 110 M3 97l57 7', 0.35)
	const back =
		'M349 110Q391 104 426 93C449 83 477 90 503 83S545 70 587 74C657 78 670 50 709 59S802 99 878 69L1001 38'
	tint(`${back}V110Z`, 0.115, wash)
	etch(back, 0.33)
	tint(
		'M347 110Q455 101 529 81L515 88 543 85 488 97 401 110Z M648 68Q696 51 718 62L755 78 706 63 679 68 698 61Z',
		0.135 * detail,
	)
	etch('M437 99Q487 88 518 87T583 78 M565 85l79-6 42-13 M638 89Q669 81 696 83 M462 104h84', 0.27)
	const fold = 'M465 110C566 106 621 80 711 87S807 85 843 66S929 52 1002 29'
	tint(`${fold}V110Z`, 1, paper)
	tint(`${fold}V110Z`, 0.205, wash)
	etch(fold, 0.38)
	tint(
		'M471 110Q562 104 595 96L554 110Z M869 61Q970 44 1000 30L1000 37 974 48 972 44 927 55Z',
		0.13 * detail,
	)
	etch('M563 104Q651 84 683 96 M830 82Q861 65 916 59 M870 68Q932 58 958 51 M952 61l50-21', 0.39)
	const near = 'M637 110Q687 108 725 102C781 93 787 74 850 81S904 96 1004 61'
	fill(path(`${near}V110Z`), 1, paper)
	tint(`${near}V110Z`, 0.29, wash)
	etch(near, 0.54)
	// Use the actual cubic shore as the baseline of the little woods.
	function wood(a: number[], b: number[], d: number[], e: number[], height: number, j: number) {
		for (let i = 0; i < 63; i++) {
			const t = R(i, j)
			const q = 1 - t
			const at = (n: number) =>
				a[n] * q * q * q + 3 * b[n] * t * q * q + 3 * d[n] * q * t * t + e[n] * t * t * t
			const x = (W * at(0)) / 1000
			const y = H - B * (1 - at(1) / 220) + 2 * s
			const patch = 0.5 + 0.5 * Math.sin(14 * t + 2 * Math.sin(t * 4))
			const h =
				Math.min(s, B / 171) *
				(2 + height * t ** 0.7 * (0.24 + 0.76 * patch) * (0.14 + 0.86 * R(i, j + 3) ** 2))
			c.save()
			c.translate(x, y)
			c.scale(h * (0.73 + 0.48 * R(i, 8)), h)
			const fir = 'M0-1L-.1-.64H-.048L-.145-.41H-.076L-.197.02H.193L.078-.4H.15L.056-.62H.096Z'
			fill(fir, 1, paper)
			fill(fir, 0.33 + 0.4 * R(i, 1))
			c.restore()
			// A broken vertical return beneath each copse.
			const distance = (level - y + 0.63 * h) * (0.35 + 0.51 * R(i, 7))
			box(x, level + distance, s * (1 + 10 * R(i, j + 5)), hair, (0.12 + 0.28 * R(i, 6)) * detail)
			if (i % 3 === 0) box(x - 4 * s, level + distance * 0.52, 7 * s, hair, 0.31 * detail)
		}
	}
	wood([725, 102], [781, 93], [787, 74], [850, 81], 39, 42)
	wood([850, 81], [913, 88], [904, 96], [1004, 61], 62, 31)
	tint(
		'M662 110Q748 117 820 138L808 131 903 152 861 136 939 141 914 135 1001 149V110Z',
		(dark ? 0.18 : 0.12) * detail,
		wash,
	)
	etch(
		'M0 110h55m5 0h37m12 0h50 M302 110h26m23 0h49 M408 110h75m15 0h83 M62 113h61 M374 113h34 M603 110h127m15 0h35m6 0h147m14 0h54',
		0.37,
	)
	etch('M632 107h47l21-3h47 M787 100l37-7h35 M846 102h69l19-6h23 M834 118l49 1m12 1 54 1', 0.4)
	// Twice-reflected slivers of the bank, progressively farther apart.
	tint(
		'M751 114Q788 118 870 115T1001 119L1001 122Q963 118 882 121Z M825 130Q904 135 949 127L1001 131 945 133 883 139Z M943 142Q975 147 1001 141V151Z',
		0.18 * detail,
		wash,
	)
	// Broken crescent-shaped ripples. Open water between the little groups
	// keeps the stronger glints in the moon's column distinct.
	const ripples = 12 + 46 * scale * detail
	for (let i = 0; i < ripples; i++) {
		const x = W * R(i, 6)
		const f = R(i, 1) ** 1.54
		const d = Math.min(57 * s, W * 0.08) * (0.28 + R(i, 5) ** 2) * (0.6 + f)
		const gap = smooth(Math.abs(x - axis) / (80 * s) - 0.32)
		const y = level + B * (0.017 + f * 0.48)
		const a = (0.24 + R(i, 9) * 0.51) * (1 - f * 0.28) * gap * smooth(ripples - i)
		c.save()
		c.translate(x, y)
		c.scale((i % 3 ? 1 : -1) * d, (0.62 + 2.2 * f) * s)
		fill('M-.53 0Q-.19 .84 .54 .07Q.07 1.53-.53 0', a)
		if (R(i, 2) > 0.43) {
			fill('M-.76 .29L-.52 .56-.64 .77Z M-.29 1.83Q.18 2.12 .44 1.33Q.27 2.56-.29 1.83Z', a * 0.79)
		}
		c.restore()
	}
	// An open ripple in the foreground. Its broken ellipse describes the
	// plane of the lake more clearly than another horizontal stroke.
	c.save()
	c.translate(W * 0.502, H - 0.103 * B)
	c.scale(s, s)
	line(
		'M-30-1Q-18-5 8-4M16-3C42-1 32 4 5 4M-2 4Q-19 4-25 2 M-14-1C-12 2 12 2 14 0 M-58 0Q-53 6-21 8 M28 7Q55 4 54 1',
		0.57 * detail,
		1.08,
	)
	c.restore()
	// Reed clumps at arm's length, with turned and split leaves.
	for (let i = 0; i < 33; i++) {
		const f = R(i, 9)
		const x = f * f * Math.min(W * 0.17, 194 * s)
		const len = (1 - f * 0.78) * (15 + 92 * R(i, 5) ** 2) * s
		const dx = (R(i, 8) - 0.31) * len * 1.13
		c.save()
		c.translate(x, H)
		c.scale(dx / 26, len / 69)
		const reed = i % 3 ? 'M0 1Q5-55 26-69Q12-51 5 1Z' : 'M0 1Q2-48 18-53L26-46 17-50Q9-45 4 1Z'
		fill(reed, 1, paper)
		fill(reed, 0.31 + R(i, 1) * 0.5)
		c.restore()
	}
	for (const [x, h, dx] of [
		[18, 109, -7],
		[37, 78, 6],
		[46, 87, 20],
		[76, 48, 8],
	]) {
		c.save()
		c.translate(x * s, H)
		c.scale(s, s)
		line(`M0 1Q0 ${-h * 0.58} ${dx} ${-h}`, 0.79, 1.28)
		c.translate(dx, -h)
		c.rotate(dx * 0.017)
		fill('M-2 1Q0-3 2 1V12Q0 16-2 12Z', 0.96)
		line('M0-1v-4', 0.91, 0.87)
		c.restore()
	}
}

const oar = new Path2D('M-4-8l-22 20 M-24 10l-7 6')

function landing(p: Place): Draw {
	const { W, H, B, s, hair, plate, layer, R, paper, light } = p
	const z = Math.min(1.25 * s, W / 467, B / 140)
	const x = W * 0.82
	const y = H - B * 0.277
	const a = smooth((B - 9) / 54)
	const { box, line, c, fill } = plate(x - 8 * z, y - 35 * z, W - x + 8 * z, H - y + 35 * z, a)
	// The deck widens in perspective towards the bank.
	c.translate(x, y)
	const length = W - x
	fill(`M0 0L${length} ${14 * z}v${8 * z}L0 ${3 * z}Z`, 0.82)
	line(`M0 ${5 * z}L${length} ${24 * z}`, 0.52, hair)
	// Separate the cut ends of a few planks. A short hanging rope
	// connects two worn piles and sags behind the landing.
	line(`M${length * 0.265} ${-2 * z}q${length * 0.18} ${29 * z} ${length * 0.4} 0`, 0.82, hair)
	for (let i = 0; i < 16; i++) {
		const f = ((i + R(i, 31) * 0.26) / 16) ** 1.39
		const w = f * length
		line(`M${w} ${14 * f * z}l${(2 + 10 * f) * z} ${(3 + 6 * f) * z}`, 0.79, hair, paper)
	}
	for (const [i, f] of [0.027, 0.265, 0.665, 0.964].entries()) {
		const left = f * length
		const h = [16, 9, 18, 10][i] * z
		const thick = (2.2 + f * 2.8) * z
		const low = (14 + 29 * f) * z
		c.save()
		c.translate(left, 14 * f * z - h)
		c.rotate((R(i, 51) - 0.5) * 0.105)
		box(0, 0, thick, low + h - 14 * f * z, 0.94)
		box(0, 0, thick * 0.28, low + h - 14 * f * z, 0.61, paper)
		box(-z, 0, thick + 2 * z, 1.5 * z, 0.95)
		c.restore()
		c.save()
		c.translate(left, low)
		c.scale(z * (0.77 + f), z)
		fill('M-3 1Q1 0 9 1L2 2-5 2Z M-1 4H6L3 7H1Z M-3 9H7L0 11Z', 0.49)
		line('M-10 2q4 2 10 2 M2 3q10 0 13-2 M-6 13l7 1', 0.52, 0.87)
		c.restore()
	}
	const g = layer(x - 118 * z, y - 28 * z, 125 * z + 0.03 * length, 74 * z, a)
	g.c.translate(x, y)
	g.c.scale(z, z)
	const hull = new Path2D('M-37-8Q-8-3 31-6L25 6Q1 10-23 6Z')
	const rail = new Path2D('M-32-5Q-5-1 29-4 M-24 2Q-4 6 23 3')
	const lamp = new Path2D('M7-6V-16H16V-6 M6-16H17L12-21Z M11-22q0-3 2-2')
	const reflection = new Path2D(
		'M-82 16Q-63 20-28 15L-35 19-56 21-47 23-75 21Z M-71 24L-43 25-61 27Z M-90 20L-84 22-96 21Z',
	)
	const rings = new Path2D(
		'M-109 25q10 3 23 2m6 0q14-1 16-3 M-98 30q11 2 23 0 M-69 15q22 2 51-1 M-79 18l29 1m6-1h9 M-66 22h28 M-41 29h14 M-54 34h12',
	)
	return (t) => {
		const v = (t * TAU) / 10.7
		const drift = 5.7 * Math.sin(v * 0.53)
		const lift = 1.68 * Math.sin(v) + 0.49 * Math.cos(v * 1.84)
		const roll = 0.045 * Math.sin(v + 0.91)
		g.c.clearRect(-118, -28, 125 + (0.03 * length) / z, 74)
		g.c.beginPath()
		g.c.moveTo(-24 + drift, 1 + lift + 31 * roll)
		g.c.quadraticCurveTo(-6 + drift * 0.47, 12 + drift, (0.027 * length) / z, -9)
		g.c.globalAlpha = 0.87
		g.c.strokeStyle = p.ink
		g.c.lineWidth = 1
		g.c.stroke()
		g.c.save()
		g.c.translate(-55 + drift, 7 + lift)
		g.c.rotate(roll)
		g.fill(hull, 1, paper)
		g.fill(hull, 0.54)
		g.line(hull, 0.99, 1.21)
		g.line(rail, 0.94, 1, paper)
		g.line(lamp, 0.93, 1.12)
		g.box(9, -14, 5, 7, 1, light)
		g.line(oar, 0.98, 1.48)
		g.c.restore()
		g.c.save()
		g.c.translate(drift * 1.39, lift * 0.44)
		g.fill(reflection, 0.31)
		g.line(rings, 0.54, 1.24)
		g.box(-47, 17, 6, 1.86, 0.85, light)
		g.box(-44, 23, 3.4, 1.4, 0.59, light)
		g.c.restore()
	}
}

function create(p: Place): Draw | undefined {
	const { W, H, B, D, s, layer, light, ink, R } = p
	const axis = W * 0.254
	crescent(p, axis)
	if (B < 5) return undefined
	shore(p, axis)
	const boat = p.inView(W * 0.54, W * 0.46) ? landing(p) : undefined
	const width = Math.min(157 * s, W * 0.21)
	if (!p.inView(axis - width, width * 2)) return boat
	const g = layer(axis - width, H - B * 0.5, width * 2, B * 0.5, smooth(B / 54))
	const strokes: {
		crest: Path2D
		x: number
		y: number
		strength: number
		omega: number
		phase: number
		shift: number
		col: string
	}[] = []
	// A narrow column at the far shore fans out into torn reflections.
	// Pre-cut the little wave crests, including the gaps between fragments.
	const count = 9 + 15 * p.detail
	for (let i = 0; i < count; i++) {
		const f = ((i + 0.26 + 0.58 * R(i, 2)) / count) ** 1.18
		const offset = (R(i, 4) + R(i, 3) - 1) * (0.103 + 0.46 * f) + f * 0.145
		const crest = new Path2D()
		const wide = width * (0.061 + 0.188 * f + R(i, 5) * 0.084)
		const thick = Math.max(0.83 / D, s * (1.05 + 1.84 * R(i, 6)))
		const crestWidth = wide * (0.51 + R(i, 11) * 0.89)
		const sign = i % 3 === 1 ? -1 : 1
		crest.moveTo(-crestWidth, 0)
		crest.quadraticCurveTo(-wide * 0.27, -thick * sign, wide * 0.48, 0)
		crest.quadraticCurveTo(wide * 0.26, thick * 0.81 * sign, -crestWidth, 0)
		crest.moveTo(0.54 * wide, 0)
		crest.lineTo(wide * (0.59 + R(i, 14) * 0.67), -thick * 0.4 * sign)
		crest.lineTo(0.73 * wide, thick * 0.42 * sign)
		if (R(i, 16) > 0.4) {
			crest.moveTo(-0.63 * wide, thick)
			crest.quadraticCurveTo(-wide * 0.24, thick * 1.61, wide * 0.3, thick * 0.81)
			crest.lineTo(-0.17 * wide, 2 * thick)
		}
		strokes.push({
			crest,
			x: axis + width * offset,
			y: H - B * (0.48 - 0.46 * f),
			strength: (1 - 0.51 * f) * (0.72 + 0.28 * R(i, 7)) * smooth(count - i),
			omega: TAU / (13 + 9 * f + R(i, 8) * 6),
			phase: 12 * f + 1.68 * R(i, 1),
			shift: (0.042 + 0.105 * f) * width,
			col: i === 3 || i === 11 ? light : ink,
		})
	}
	let frame = 0
	return (t) => {
		if (boat && frame++ % 2 === 0) {
			boat(t)
			if (frame > 1) return
		}
		g.clear()
		for (const d of strokes) {
			const a = d.phase + t * d.omega
			g.c.save()
			g.c.translate(d.x + d.shift * Math.sin(a), d.y + s * Math.sin(a * 0.83))
			g.c.scale(0.81 + 0.25 * Math.cos(a), 1)
			g.fill(d.crest, d.strength, d.col)
			g.c.restore()
		}
	}
}

export default {
	look: 'glass',
	fps: 1000 / 34,
	still: 0,
	seed: 3,
	sideLift: 0.48,
	create,
} satisfies Scene
