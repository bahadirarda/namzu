/** The last local. Two wires at different distances, and an audience of two. */
import { fineLines } from './fine-lines.js'
import { TAU, fract, smooth } from './ink.js'
import type { Draw, Pen, Place, Scene } from './pen.js'

const crossing = 177

function sparrows(
	p: Place,
	wire: Pen,
	at: (f: number) => number,
	sag: number,
	z: number,
	a: number,
) {
	const bird = new Path2D('M-18 3L-10-3Q-8-10-3-11C-1-18 7-19 9-13L13-11 9-10Q10-2 1-2L-7-3-16 5Z')
	const cap = new Path2D('M-10-3Q-5-12 3-9Q1-5-10-3 M-3-11Q1-19 8-13L5-12 3-10Z')
	const feathers = new Path2D('M-7-5L0-8 M-2-5L1-6 M1-12Q3-14 8-12 M-14 1L-8-3')
	const cheek = new Path2D('M6-8Q5-5 2-4')
	function paint(g: Pen, left: boolean) {
		g.fill(bird, 1, p.paper)
		g.fill(bird, p.dark ? 0.56 : 0.5)
		g.line(bird, 0.93, 1.02)
		g.fill(cap, 0.82)
		g.line(feathers, 0.9, 0.94, p.paper)
		g.box(5.2, -14.1, 1.85, 1.85, 1)
		if (left) g.line(cheek, 0.8, 1, p.paper)
	}
	let nod: Draw | undefined
	for (const sign of [1, -1]) {
		const x = 0.724 * p.W - sign * z * 15
		if (!p.inView(x - 23 * z, 46 * z)) continue
		const y = at(x / p.W)
		const slope = Math.atan((sag * (2.67 - (6.2 * x) / p.W)) / p.W)
		const k = z * (sign === 1 ? 1 : 0.87)
		wire.c.save()
		wire.c.translate(x, y)
		wire.c.rotate(slope)
		wire.c.scale(k * sign, k)
		wire.line('M-2-4L-3 0H-1 M2-4L3 0H5', 0.94, 1.12)
		if (sign === -1) paint(wire, false)
		wire.c.restore()
		if (sign === -1) continue

		// Feet stay on the wire. An occasional double take, then a long still perch.
		const g = fineLines(p, p.layer(x - 22 * z, y - 22 * z, 44 * z, 39 * z, a))
		let last: number | undefined
		nod = (t) => {
			const time = t % crossing
			const dt = time - (time < 40 ? 19.1 : time < 98 ? 59.3 : 124.8)
			const tilt =
				0.29 * (smooth(dt / 0.42) - smooth((dt - 1.4) / 0.66)) -
				0.1 * (smooth((dt - 0.55) / 0.25) - smooth((dt - 0.86) / 0.22))
			if (tilt === last) return
			last = tilt
			g.clear()
			g.c.save()
			g.c.translate(x, y)
			g.c.rotate(slope + tilt)
			g.c.scale(z, z)
			paint(g, true)
			g.c.restore()
		}
	}
	return nod
}

function wire(p: Place): Draw | undefined {
	const { W, top, sky, u, hair, safe } = p
	const h = Math.min(sky, safe.upper - top)
	const z = Math.min(1.46 * u, W / 302, h / 59)
	if (z < 0.32 || h < 20) return
	const y = top + h * 0.14
	const sag = Math.min(h * 0.37, 109 * u)
	const at = (f: number) => y + sag * (0.43 + f * (2.67 - 3.1 * f))
	const strength = smooth((h - 16) / 18)
	const edge = Math.max(top, Math.min(y - 2, at(0.724 + (15 * z) / W) - 20 * z))
	const g = fineLines(p, p.plate(0, edge, W, y + sag + 10 * z + 3 - edge, strength))
	const cable = new Path2D()
	cable.moveTo(0, at(0))
	cable.quadraticCurveTo(W / 2, y + 1.765 * sag, W, at(1))
	g.line(cable, 0.62, 1.09 * hair)
	const nod = sparrows(p, g, at, sag, z, strength)
	// A crimp in the cable and a loose end curled back on itself.
	for (const f of [0.124, 0.87]) {
		g.c.save()
		g.c.translate(W * f, at(f))
		g.c.rotate(Math.atan((sag * (2.67 - 6.2 * f)) / W))
		g.c.scale(z, z)
		g.line('M-4-1H4M-3 1H4M-2-2V2M1-2V2 M4 0q8 8 16 3', 0.63, 0.98)
		g.c.restore()
	}
	return nod
}

/** Packed roofs behind the arches. The distant eaves are broken into short groups. */
function town(p: Place, g: Pen, rail: number, z: number) {
	const { R, W, B, hair, wash, paper, dark } = p
	const { fill, line, c } = g
	const count = Math.min(52, Math.ceil(W / (50 * z)))
	const facets = new Path2D()
	const lights = new Path2D()
	const edges = new Path2D()
	const stacks = new Path2D()
	for (let i = 0; i <= count; i++) {
		const w = W / count
		const x = (i - 0.5) * w
		const f = i / count
		const y = rail + B * (0.135 - 0.26 * Math.abs(2 * f - 1) ** 2 + 0.103 * (R(i, 11) - 0.5))
		if (y > rail + 10 * z) continue
		const cap = y - z * (5 + 10 * R(i, 12))
		const e = x + w * (0.21 + R(i, 14) * 0.18)
		const r = x + w * 1.02
		facets.moveTo(e, cap)
		facets.lineTo(r - w * 0.12, cap)
		facets.lineTo(r, y)
		facets.lineTo(e + w * 0.24, y)
		facets.closePath()
		edges.moveTo(x, y)
		edges.lineTo(e, cap)
		edges.lineTo(r - w * 0.12, cap)
		edges.lineTo(r, y)
		edges.lineTo(e + w * 0.24, y)
		edges.lineTo(e, cap)
		edges.moveTo(e + w * 0.24, y)
		edges.lineTo(e + w * 0.24, rail)
		if (R(i, 15) > 0.23) stacks.rect(e + w * 0.19, cap - 7 * z, 3 * z, 9 * z)
		for (let j = 0; j < 6; j++) {
			if (R(i, j + 40) < 0.38) continue
			const sill = y + z * (6 + 14 * Math.floor(j / 3))
			if (sill < rail) lights.rect(x + w * (0.16 + (j % 3) * 0.302), sill, 3 * z, 6 * z)
		}
	}
	fill(facets, dark ? 0.34 : 0.26, wash)
	fill(stacks, dark ? 0.35 : 0.47)
	line(edges, dark ? 0.34 : 0.4, hair * 0.88)
	fill(lights, dark ? 0.29 : 0.42)

	// The belfry stands just beyond the line. A tiny weather vane above its lantern.
	const tower = W * 0.843
	if (p.inView(tower - 32 * z, 64 * z)) {
		c.save()
		c.translate(tower, rail + 16 * z)
		c.scale(z, z)
		const body = new Path2D(
			'M-15 2V-57L-19-59-10-66Q-4-72-4-81L0-87 4-81Q4-72 10-66L19-59 15-57V2Z',
		)
		fill(body, 1, paper)
		fill(body, 0.18, wash)
		fill('M4-80Q6-67 18-59H6L0-80Z M5-57H15V0H5Z', 0.19)
		line(body, 0.51, 0.99)
		line(
			'M-18-59H18M-16-56H16M-16-36H16M-16-33H16 M-5-79H5 M0-86V-96 M-6-92H7L4-94V-90L7-92 M5-57V-35 M4-32V-10',
			0.57,
			1.02,
		)
		fill('M-11-40V-49Q-9-54-6-49V-40Z M-3-40V-49Q0-54 2-49V-40Z M8-40V-49Q10-54 12-49V-40Z', 0.64)
		line('M-8-28v6m6-6v6M-12-53H2 M7-53H13', 0.47, 1.3)
		c.restore()
	}
}

/** The street on this side of the bridge dips away under the middle arches. */
function street(p: Place, g: Pen, z: number) {
	const { W, H, B, R, hair, paper, dark } = p
	const { fill, line } = g
	const chimneys = new Path2D()
	const blocks = new Path2D()
	const slates = new Path2D()
	const details = new Path2D()
	const windows = new Path2D()
	const rows = Math.min(29, Math.ceil(W / (85 * z)))
	for (let i = 0; i < rows; i++) {
		const width = W / rows
		const x = i * width
		const y = H - B * (0.145 + 0.13 * R(i, 62) - 0.29 * Math.exp(-(((i / rows - 0.53) * 7) ** 2)))
		const rise = (9 + 13 * R(i, 63)) * z
		const e = x + width * 0.26
		const r = x + width
		blocks.moveTo(x, H + 2)
		blocks.lineTo(x, y)
		blocks.lineTo(e, y - rise)
		blocks.lineTo(r - width * 0.16, y - rise)
		blocks.lineTo(r, y)
		blocks.lineTo(r, H + 2)
		slates.moveTo(e, y - rise)
		slates.lineTo(r - width * 0.16, y - rise)
		slates.lineTo(r, y)
		slates.lineTo(x + width * 0.5, y)
		slates.closePath()
		details.moveTo(x + width * 0.5, H)
		details.lineTo(x + width * 0.5, y)
		details.lineTo(e, y - rise)
		details.moveTo(x + width * 0.48, y + 3 * z)
		details.lineTo(r, y + 3 * z)
		const stack = e + width * 0.41
		const cap = y - rise - z * (4 + R(i, 64) * 10)
		chimneys.rect(stack, cap, 4 * z, y - rise - cap + 2 * z)
		details.moveTo(stack - 2 * z, cap)
		details.lineTo(stack + 6 * z, cap)
		windows.rect(e - 2 * z, y - rise * 0.5, 4 * z, rise * 0.4)
		for (let j = 0; j < 12; j++) {
			if (R(i, j + 100) < 0.21) continue
			const sill = y + (9 + Math.floor(j / 4) * 18) * z
			if (sill < H) windows.rect(x + (width * ((j % 4) + 0.36)) / 4, sill, 4.5 * z, 9 * z)
		}
	}
	fill(blocks, 1, paper)
	fill(slates, dark ? 0.28 : 0.19)
	line(blocks, 0.51, hair)
	line(details, 0.46, hair)
	fill(chimneys, 1, paper)
	line(chimneys, 0.46, hair)
	fill(windows, dark ? 0.44 : 0.54)
}

/** All arches share one spring line. The stones fan out from the centres of the openings. */
function viaduct(p: Place, g: Pen, rail: number, z: number) {
	const { W, H, dark, hair, paper, R, detail } = p
	const n = Math.max(3, Math.min(22, Math.round(W / (162 * z))))
	const span = W / n
	const radius = Math.min(span * 0.419, (H - rail) * 0.49)
	const cornice = rail + 14 * z
	const spring = cornice + radius + 12 * z
	const wall = new Path2D()
	const rim = new Path2D()
	const joints = new Path2D()
	const shade = new Path2D()
	const hatch = new Path2D()
	const copings = new Path2D()
	wall.moveTo(-1, rail)
	wall.lineTo(-1, H + 1)
	for (let i = 0; i < n; i++) {
		const x = (i + 0.5) * span
		const l = x - radius
		const r = x + radius
		const d = Math.min(radius * 0.15, 9 * z)
		wall.lineTo(l, H + 1)
		wall.lineTo(l, spring)
		wall.arc(x, spring, radius, Math.PI, TAU)
		wall.lineTo(r, H + 1)
		rim.moveTo(l - d, spring)
		rim.arc(x, spring, radius + d, Math.PI, TAU)
		rim.moveTo(l, H)
		rim.lineTo(l, spring)
		rim.arc(x, spring, radius, Math.PI, TAU)
		rim.lineTo(r, H)
		// The barrel is visible along its left cheek. Its inner edge catches the light.
		shade.moveTo(l, H)
		shade.lineTo(l, spring)
		shade.arc(x, spring, radius, Math.PI, TAU)
		shade.ellipse(x + d / 2, spring, radius - d / 2, radius - d * 0.56, 0, TAU, Math.PI, true)
		shade.lineTo(l + d, H)
		for (let j = 0; j <= 16; j++) {
			const a = Math.PI + (Math.PI * j) / 16
			const dx = Math.cos(a)
			const dy = Math.sin(a)
			joints.moveTo(x + radius * dx, spring + radius * dy)
			joints.lineTo(x + (radius + d) * dx, spring + (radius + d) * dy)
		}
		const pier = span - radius * 2
		copings.rect(r - z, spring, pier + 2 * z, 3 * z)
		copings.rect(r + pier / 2 - 2 * z, cornice + 6 * z, 4 * z, 6 * z)
		for (let j = 0; j < 19; j++) {
			const id = i * 27 + j
			const dy = R(id, 47) * (H - cornice)
			const half =
				span * 0.5 -
				Math.sqrt(Math.max(0, (radius + d) ** 2 - Math.max(0, spring - cornice - dy) ** 2))
			const px = x + span / 2 - half + R(id, 42) * half * 1.4
			hatch.moveTo(px, cornice + dy)
			hatch.lineTo(px + Math.min(half * 0.6, (2 + R(id, 43) * 11) * z), cornice + dy)
		}
	}
	wall.lineTo(W + 1, H + 1)
	wall.lineTo(W + 1, rail)
	wall.closePath()
	g.fill(wall, 1, paper)
	g.fill(shade, dark ? 0.28 : 0.19)
	g.line(joints, 0.39 * detail, 0.8 * hair)
	g.line(hatch, 0.29 * detail, hair)
	g.fill(copings, 0.44)
	g.line(rim, 0.57, 1.12 * hair)
	g.box(0, rail, W, 2.6 * z, 0.86)
	g.box(0, cornice - 2 * z, W, 2 * z, 0.6)
	g.box(0, rail + 6 * z, W, hair, 0.49)
	const corbels = new Path2D()
	for (let i = 0; i < 10 * n; i++) corbels.rect((span * (i + 0.5)) / 10, rail + 7 * z, z * 3, z * 4)
	g.fill(corbels, 0.41 * detail)
}

function gables(p: Place, g: Pen, z: number) {
	const { W, H, R, paper, wash, dark } = p
	const { c, fill, line } = g
	const house = new Path2D('M-56 90V0H-60L-37-26H31L61 0H56V90Z')
	const shade = new Path2D('M-60 0L-37-26H31L4 0Z M4 0H56V88H4Z')
	const fascia = new Path2D(
		'M-60 0H5L31-26 M-58 3H4V60 M-54-3L-37-22H25 M10 0L31-21 54 0 M-55 30H4',
	)
	const attic = new Path2D('M-34-16V-37H-26V-16Z M-17-5V-13L-10-19-3-13V-5Z')
	const pots = new Path2D(
		'M-34-16V-37H-26V-16Z M-36-34H-24M-36-38H-24 M-17-5V-13L-10-19-3-13V-5Z M-19-13L-10-21-1-13',
	)
	const sills = new Path2D('M-14-12H-7V-6H-14Z M27-8H34V1H27Z M-30-34H-26V-17H-30Z')
	const panes = new Path2D()
	const bars = new Path2D('M-48 15H-6M12 15H45 M-42 11V22M18 11V22')
	for (const dx of [-46, -31, -15, 15, 36]) {
		panes.rect(dx, 11, 7, 11)
		sills.rect(dx - 2, 23, 11, 1)
		sills.rect(dx - 1, 8, 9, 1)
	}
	// Different pitches, differently spaced attic lights. Leave the central arches open.
	for (const [j, [at, base, k, mirror]] of [
		[0.187, 29, 0.78, -1],
		[0.974, 45, 1.09, -1],
		[0.837, 11, 0.72, 1],
		[0.036, 58, 1.25, 1],
		[0.115, 6, 0.95, -1],
		[0.928, 5, 0.88, 1],
	].entries()) {
		const x = W * at
		if (!p.inView(x - 99 * z, 198 * z)) continue
		c.save()
		c.translate(x, H - base * z)
		c.scale(z * k * mirror, z * k)
		fill(house, 1, paper)
		fill(house, dark ? 0.19 : 0.12, wash)
		fill(shade, dark ? 0.23 : 0.15)
		line(house, 0.84, 1.02)
		line(fascia, 0.73, 0.99)
		const tiles = new Path2D()
		for (let i = 0; i < 22; i++) {
			const y = -4 - (i % 5) * 3.5
			const x0 = -53 - y + R(i, j + 70) * 46
			tiles.moveTo(x0, y)
			tiles.lineTo(x0 + 2 + R(i, j + 80) * 6, y)
		}
		line(tiles, 0.47, 0.74)
		fill(attic, 1, paper)
		line(pots, 0.84, 1.1)
		fill(panes, 0.58)
		fill(sills, 0.76)
		line(bars, 0.85, 0.9, paper)
		c.restore()
	}
}

/** One streamlined electric pair. The two cabs face out, with the collector on the trailing car. */
function local(p: Place, g: Pen, x: number, rail: number, z: number): Draw {
	const { c, fill, line } = g
	const shell = new Path2D('M3-5V-26Q3-29 7-29H94Q103-29 106-23L113-12V-7L109-4H7Z')
	const band = new Path2D('M3-24H104L111-13H3Z M3-10H112V-8H3Z')
	const panes = new Path2D('M96-23H103L109-14H96Z')
	const shades = new Path2D()
	for (let i = 0; i < 8; i++) {
		const px = 8 + 10.9 * i
		panes.rect(px, -22, 7.5, 7.7)
		if (p.R(i, 91) < 0.52) shades.rect(px, -22, 7.5, 1 + 4 * p.R(i, 92))
	}
	const seam = new Path2D(
		'M4-25H103 M5-11H112 M5-7H111 M18-25V-5M28-25V-5 M83-25V-5M94-25V-5 M7-30H89',
	)
	const chassis = new Path2D('M9-4H102 M15-30V-32H34V-30 M57-30V-32H74V-30 M32-4V-2H70V-4')
	const wheels = new Path2D()
	for (const wheel of [14, 24, 86, 96]) {
		wheels.moveTo(wheel + 2.9, -2.9)
		wheels.arc(wheel, -2.9, 2.9, 0, TAU)
	}
	const pickup = new Path2D('M-55-30L-72-40-51-48 M-49-30L-68-40-55-47 M-63-48H-43 M-61-31H-44')
	// Paint in train coordinates. Only the pixels occupied on the previous tick need clearing.
	function pair(at: number) {
		c.save()
		c.translate(at, rail)
		c.scale(z, z)
		g.box(-4, -24, 8, 17, 0.76)
		line(pickup, 0.93, 1.22)
		for (let i = 0; i < 2; i++) {
			if (i) c.scale(-1, 1)
			fill(wheels, 0.94)
			line(chassis, 0.98, 1.89)
			fill(shell, 1, p.paper)
			fill(shell, p.dark ? 0.23 : 0.26, p.wash)
			fill(band, p.dark ? 0.25 : 0.63)
			fill(panes, 1, p.paper)
			fill(panes, p.dark ? 0.99 : 0.04)
			fill(shades, p.dark ? 0.77 : 0.54, p.dark ? p.paper : p.ink)
			line(seam, 0.76, 0.8)
			line(shell, 0.98, 1.23)
			if (!i) g.box(109, -12, 4.3, 3.9, 1, p.light)
		}
		c.restore()
	}
	const reach = 116 * z
	const step = p.W + 2 * reach
	let last: number | undefined
	return (t) => {
		const at = step * fract((x + reach) / step + t / crossing) - reach
		if (last !== undefined)
			c.clearRect(last - reach - 1, rail - 51 * z - 1, reach * 2 + 2, 53 * z + 2)
		if (p.inView(at - reach, 2 * reach)) pair(at)
		last = at
	}
}

function create(p: Place): Draw | undefined {
	const nod = wire(p)
	const { W, H, s, hair } = p
	const B = Math.min(p.B, H - p.safe.lower)
	const short = B < 77
	const z = short ? Math.min(B / 94, W / 380) : Math.min(s * 1.15, B / 229, W / 451)
	if (z < 0.19 || B < 32) return nod
	const a = smooth((B - 29) / 20)
	const rail = H - (short ? 20 * z : B * 0.576)
	const rise = short ? 64 * z : Math.max(82 * z, 0.18 * B + 23 * z)
	const g = fineLines(p, p.plate(0, rail - rise, W, H - rail + rise, a))
	if (short) {
		// Room for the line and a single girder, with the town out of sight.
		g.box(0, rail, W, 2.6 * z, 0.86)
		g.box(0, rail + 11 * z, W, 2 * z, 0.67)
		const braces = new Path2D()
		const n = Math.min(86, Math.ceil(W / (25 * z)))
		for (let i = 0; i < n; i++) {
			braces.moveTo((i * W) / n, rail + 11 * z)
			braces.lineTo(((i + 0.5) * W) / n, rail + 2 * z)
			braces.lineTo(((i + 1) * W) / n, rail + 11 * z)
		}
		g.line(braces, 0.46, 0.78 * hair)
	} else {
		town(p, g, rail, z)
		viaduct(p, g, rail, z)
		street(p, g, z)
		gables(p, g, z)
	}
	g.box(0, rail - 48.5 * z, W, hair, p.dark ? 0.45 : 0.61)
	const poles = new Path2D()
	const spans = Math.min(12, Math.max(3, Math.round(W / (273 * z))))
	const interval = W / spans
	for (let i = -1; i < spans; i++) {
		const x = interval * (i + 0.49)
		const y = rail - 57 * z
		poles.moveTo(x, rail)
		poles.lineTo(x, y - 4 * z)
		poles.moveTo(x - 4 * z, y)
		poles.lineTo(x + 12 * z, y)
		poles.lineTo(x, y + 9 * z)
		poles.moveTo(x, y)
		poles.quadraticCurveTo(x + interval / 2, y + 15 * z, x + interval, y)
		for (const f of [0.25, 0.5, 0.75]) {
			poles.moveTo(x + interval * f, y + 30 * f * (1 - f) * z)
			poles.lineTo(x + interval * f, rail - 48 * z)
		}
	}
	g.line(poles, 0.57, hair)
	const track = p.layer(p.origin, rail - 51 * z, p.viewWidth, 53 * z, a)
	const train = local(p, track, W * 0.32, rail, z)
	return (t) => {
		nod?.(t)
		train(t)
	}
}

export default {
	look: 'ink',
	fps: 20,
	still: 32,
	seed: 183,
	create,
} satisfies Scene
