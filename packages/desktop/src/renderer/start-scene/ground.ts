/**
 * The hill both observatory scenes stand on: mountains, firs, the path, the lake, the house with its
 * dome, and the slow comet over them.
 */
import { fract, smooth, star } from './ink.js'
import type { Draw, GroundPen, Pen, Place } from './pen.js'

export function valley(p: Place, g: GroundPen): void {
	const { W, H, B, s, hair, paper, R, dark, detail, wash: mist } = p
	const { fill, box, c, line: gLine, path: land, etch, tint: wash } = g
	function ridge(d: string, a: number, b: number) {
		wash(`${d}V223H-1Z`, 1, paper)
		wash(`${d}V223H-1Z`, a, mist)
		etch(d, b * (0.55 + 0.45 * detail))
	}
	// Break the hard line of the pass with a distant, lower saddle.
	wash(
		'M292 182L376 165 405 168 452 147 471 150 500 143 531 155 546 153 604 174 652 177V190H292Z',
		0.08,
		mist,
	)
	etch(
		'M406 168L452 147 471 150 500 143 531 155 546 153 591 169 M421 168l30-10 9-6 M459 164l34-10 6-10 M502 145l12 11 27 4',
		0.22 * detail,
	)
	wash('M393 190Q441 169 468 172T520 171Q570 164 629 183V190Z', 0.1, mist)
	etch('M379 187Q421 174 450 174 M503 176h38l22 4h35 M462 179h36', 0.26)
	// Last light above the pass. Each cloud breaks into short straight cuts.
	etch(
		'M0 47H31l9-3h22l7-3h19 M38 53h36m5 0h12 M152 69h22l4-2h30m6 0h8 M263 95h36l12-4h26l8-2h13 M294 99h16 M916 62h19l8-3h57 M964 66h20',
		0.32 * detail,
	)
	ridge(
		'M-1 89Q38 79 61 73L77 64 90 63 116 37 126 45 135 44 153 65 166 62 187 79 203 82 217 95 236 101 272 119 309 109 338 128 352 129 368 143 415 151 470 175 529 177 653 139 696 124 724 128 752 119 828 134 905 103 950 92 987 75 1001 80',
		0.16,
		0.39,
	)
	wash(
		'M116 37l-12 25-10 6 3 1-19 9-25 19 32-13 16-12-4 8 17-18 12 2 13 13-10-18 13 8-7-23-9 1Z M166 62l-15 18 14-5 6 8 26 10-17-16Z M309 109l-19 20 14-6 5 4 6-5 19 10Z M696 124l-27 25 44-17Z M988 75l-6 16-53 16Z',
		dark ? 0.24 : 0.125,
	)
	etch(
		'M82 71l14-9 20-25 10 8 8-1 M110 57l-9 8 M166 63l12 12 8 5 M125 58l5 10 17 19 M274 124l30-11',
		0.62 * detail,
	)
	wash(
		'M26 101l39-25 19-3-27 11Z M74 100l33-24-11 16-27 12Z M150 86l-8-13 28 23 38 13-42-8Z M175 73l22 18 18 6-13-12Z',
		0.32 * detail,
		paper,
	)
	// Broken scree, with the shadow running down the opposite face of the pass.
	for (let i = 0; i < 85 * detail; i++) {
		const x = 123 + 74 * R(i, 33)
		const y = 63 + (x - 123) * 0.64 + R(i, 34) * (191 - x) * 0.44
		const d = 1.4 + R(i, 35) ** 2 * 9
		etch(`M${x} ${y}l${d} ${d * (0.72 + R(i, 30) * 0.37)}`, 0.12 + R(i, 36) * 0.19, hair * 0.84)
	}
	etch(
		'M0 101L52 85 66 85 94 72 M0 107l27-8 M142 87l19 6 7 6 32 12m8 2 14 5 M250 128l25-5 13 1 M634 150l48-16 M942 105l30-10 17-11',
		0.34 * detail,
	)
	ridge(
		'M-1 119C54 112 60 109 96 107S149 121 185 122C245 124 244 139 292 146S353 170 402 174L469 190H557Q633 171 669 163L1001 148',
		0.205,
		0.36,
	)
	// Sloping hatch marks on the broken face of the mountain.
	for (let i = 0; i < 92 * detail; i++) {
		const f = R(i, 5)
		const x = f * 207
		const y = 122 - 10 * Math.sin(f * 4) + R(i, 6) * 17
		const l = 1.2 + 8 * R(i, 7)
		etch(`M${x} ${y}l${l} ${-l * 0.45}`, 0.12 + R(i, 2) * 0.21, hair * 0.85)
	}
	etch('M248 156C303 158 304 175 357 177M182 141L210 146 M386 188h74m13 0h35', 0.34)
	// A distant stand is half lost in the low cloud. Leave the middle
	// almost unmarked where the water and the last ridge come together.
	for (let i = 0; i < 118; i++) {
		const f = R(i, 41)
		const x = 149 + f * 286
		const y = 123 + f * 61 + 2 * Math.sin(f * 12)
		const h = (5 + 17 * R(i, 43) ** 2) * (1 - f) * (0.7 + 0.3 * Math.sin(f * 23))
		wash(`M${x} ${y}l${h * 0.2} ${-h}l${h * 0.19} ${h}Z`, (0.06 + 0.13 * R(i, 44)) * detail)
	}
	wash(
		'M98 118Q183 122 205 132T343 161C278 146 240 147 201 133Z M270 151Q310 155 337 166T426 184Q387 183 357 177Z',
		0.32,
		paper,
	)
	// The lake is a knockout. Leave an opening between the two near hills.
	fill(land('M-1 190H1001V224H-1Z'), 1, paper)
	etch(
		'M337 190h94m14 0h103 M397 193l76 1m11 0h25 M516 197h33m6 0h9 M343 203l82-1m14 0 17 1 M404 210q50-2 67 0m12 1h20 M478 216l38 1',
		0.29 * detail,
	)
	function hill(d: string, close: string, alpha: number) {
		const slope = land(d + close)
		fill(slope, 1, paper)
		fill(slope, alpha * (dark ? 1 : 0.61), mist)
		etch(d, 0.58, hair * 1.06)
	}
	hill('M-1 135C55 145 113 134 169 158S226 179 286 190Q339 202 361 210L411 221', 'H-1Z', 0.21)
	etch(
		'M-1 152Q55 153 88 161T167 169 M0 159l37 3m6 0 13 1 M125 175C165 173 188 188 241 192 M184 190q31 7 65 8 M265 206l31 3',
		0.42 * detail,
	)
	hill(
		'M516 221C563 205 591 208 632 191C687 168 695 172 719 152Q729 144 749 140L775 125 799 117 864 117Q881 117 895 123L929 142C957 154 971 147 1001 157',
		'V221Z',
		0.18,
	)
	wash(
		'M578 221C641 206 700 186 758 153L813 122 832 122Q772 175 723 190L681 221Z M882 122L927 147 962 163 891 151 865 132Z',
		(dark ? 0.15 : 0.075) * detail,
	)
	etch(
		'M592 214q26 0 58-15l24-10 M683 186l12-6 M706 174l23-14 22-8 29-17 M754 185l34-15m5-3 18-12 M950 168l25 7 26 1',
		0.41 * detail,
	)
	// The broken edge of the trail is picked out by grazing light.
	const road = (f: number) => ({
		x: W * (0.833 + 0.094 * f + 0.033 * Math.sin(f * 6.5)),
		y: H - B * (0.461 - 0.467 * f),
		span: (0.004 + 0.016 * f) * Math.min(W, 1290 * s),
	})
	const bends = Array.from({ length: 42 }, (_, i) => road(i / 41))
	const verge = (side: number, points: ReturnType<typeof road>[]) =>
		points.map((v) => `${v.x + side * v.span} ${v.y}`).join('L')
	const paving = `M${verge(-1, bends)}L${verge(1, bends.slice().reverse())}Z`
	fill(paving, 1, paper)
	fill(paving, (dark ? 0.29 : 0.14) * detail, mist)
	gLine(`M${verge(-1, bends.slice(3, 15))}M${verge(1, bends.slice(19, 33))}`, 0.49 * detail)
	for (const [i, f] of [
		0.03, 0.067, 0.105, 0.164, 0.216, 0.289, 0.407, 0.457, 0.546, 0.728, 0.881, 0.953,
	].entries()) {
		const { x, y, span } = road(f)
		c.save()
		c.translate(x, y)
		c.scale(span * (i % 3 ? 1 : -1), (1 + f * 3) * s)
		fill(
			'M-1 0l.27-.37.46.18.07.54-.63.03Z M-.1.15L.18-.2.86.05.46.2Z',
			detail * (0.49 + R(i, 55) * 0.51),
		)
		if (i % 3) fill('M.55 1.1L.95.72 1.4 1Z', 0.51 * detail)
		c.restore()
	}
	// Small cairns on the outside of the bend.
	for (const f of [0.28, 0.67]) {
		const { x, y, span } = road(f)
		c.save()
		c.translate(x - span - 5 * s, y)
		c.scale(s * (0.69 + f), s * (0.69 + f))
		fill('M-5 0L-3-2H2L5 0Z M-3-2.6L-2-4H1L3-3Z M-1-4.6L.6-6 1-4.6Z', detail * 0.9)
		c.restore()
	}
	// Rock strata stop short of the path. Each patch has its own angle.
	for (const [cx, cy, dx, dy] of [
		[700, 199, 52, 16],
		[766, 174, 37, 9],
		[910, 161, 40, 13],
		[83, 175, 71, 15],
	]) {
		for (let i = 0; i < 48 * detail; i++) {
			const x = cx + (R(i, cx) - 0.5) * 2 * dx
			const slope = cx === 910 ? 0.39 : cx === 83 ? 0.11 : -0.46
			const y = cy + (x - cx) * slope + (R(i, cy) - 0.5) * dy * 2
			const len = 2 + 8 * R(i, cx + 1)
			etch(`M${x} ${y}l${len} ${len * (slope - 0.25)}`, 0.1 + R(i, cy + 1) * 0.19, hair * 0.72)
		}
	}
	function fir(x: number, y: number, h: number, a: number) {
		c.save()
		c.translate((x * W) / 1000, H - B + (y * B) / 220)
		c.rotate((R(x, 4) - 0.45) * 0.13)
		c.scale(h * s * (0.72 + 0.34 * R(x, 7)), h * s)
		fill(
			'M0-1L-.08-.73L-.047-.74L-.138-.57L-.071-.61L-.18-.45L-.12-.47L-.208-.35L-.09-.39L-.217-.23L-.14-.24L-.24-.1L-.02-.17V.03H.023V-.17L.18-.105L.12-.23L.225-.204L.091-.373L.146-.348L.095-.48L.19-.44L.06-.64L.11-.6L.049-.765L.08-.74Z',
			a,
		)
		// Thin ribbons of paper between branches on the trees in front.
		fill(
			'M-.15-.49L.01-.6-.14-.44Z M-.2-.28L-.018-.38-.12-.29Z M.18-.29L.04-.4.2-.27Z M.02-.75L.14-.55.03-.65Z M-.02-.13L.02-.49.04-.13Z',
			0.81 * detail,
			paper,
		)
		c.restore()
	}
	for (const [cx, cy, height, slope] of [
		[47, 140, 25, 0.05],
		[151, 151, 16, 0.32],
		[232, 132, 14, 0.25],
		[318, 154, 9, 0.32],
		[690, 171, 12, -0.5],
		[975, 153, 21, 0.06],
	]) {
		for (let i = 0; i < 18; i++) {
			const dx = R(i, cx) * 63 - 31
			fir(
				cx + dx,
				cy + dx * slope,
				(3 + height * R(i, cy) ** 2) * (0.7 + R(i, 10) * 0.4),
				(0.16 + 0.21 * R(i, 17)) * detail,
			)
		}
	}
	for (const [x, y, h, a] of [
		[12, 138, 24, 0.6],
		[25, 140, 15, 0.56],
		[52, 141, 27, 0.65],
		[56, 143, 35, 0.58],
		[74, 143, 57, 0.84],
		[111, 144, 23, 0.73],
		[125, 147, 15, 0.7],
		[159, 157, 21, 0.77],
		[175, 163, 10, 0.48],
		[224, 181, 11, 0.52],
		[708, 162, 8, 0.62],
		[734, 145, 14, 0.76],
		[747, 142, 10, 0.73],
		[941, 149, 19, 0.79],
		[957, 151, 11, 0.75],
		[990, 155, 26, 0.75],
	])
		fir(x, y, h, a)
	for (let i = 0; i < 137; i++) {
		const f = R(i, 2)
		const x = (i < 68 ? f * 0.291 : 1 - f * 0.287) * W
		const y = H - B * (0.016 + (1 - f) * R(i, 3) * 0.286)
		box(x, y, s * (1 + R(i, 4) * 4.5), hair, (0.17 + 0.42 * R(i, 5)) * detail)
	}
}

/** The house under the dome, drawn round the point its floor stands on. */
export function house(g: Pen, p: Place): void {
	const { fill, line, box } = g
	const { paper, light } = p
	const front = 'M-16 0V-17H16V0Z'
	fill(front, 1, paper)
	fill(front, 0.24, p.wash)
	box(6, -16, 9, 15, 0.16)
	line(front, 0.93, 1)
	line(
		'M-34 0v-8h18 M-36-8h20 M-31-8v-3h9v3 M-21 0v-7 M16-9h12v9 M19-9v-4m4 4v-4m4 4v-4m-11 0h13 M-39 0h78',
		0.85,
		0.9,
	)
	for (const dx of [-10, -2, 6]) {
		box(dx, -12, 3.6, 5, dx === -2 ? 1 : 0.7, dx === -2 ? light : p.ink)
		box(dx - 0.65, -6.4, 5, 0.75, 0.58)
	}
	box(-31, -6, 5, 2.6, 0.68)
	line('M-14-15v13m2 0v-13M13-14v12 M18-7h9m-8 2h7 M-34-2h10', 0.48, 0.61)
	box(-2.7, -13, 4.8, 7, 0.98, light)
	line('M-0.35-13v7M-2.7-10H2', 0.74, 0.59, paper)
	line('M-40 1h83m-58 1h38 M-29 2h9 M-37 4h14m3 0h8m5 0h5 M19 4h17m-19 2h8', 0.59, 0.88)
	box(-18, -18, 36, 2, 1)
	box(-21, -1.4, 44, 1.8, 1)
}

/** The dome and its telescope, drawn round the middle of its sill. `sill` hides what is behind it. */
export function dome(g: Pen, p: Place, angle: number, sill: boolean): void {
	const { c, fill, line, box } = g
	const roof = new Path2D('M-15 0A15 15 0 0 1 15 0Z')
	const shadow = new Path2D('M0-15A15 15 0 0 1 15 0H8Q8-11 0-15')
	const ribs = new Path2D('M-15 0A15 15 0 0 1 15 0M-6 0Q-6-12 0-15Q8-12 8 0')
	if (sill) fill(roof, 1, p.paper)
	fill(roof, 0.24)
	fill(shadow, 0.36)
	line(ribs, 0.98, 1.12)
	c.rotate(angle)
	box(4, -3.6, 13, 7.2, 1, p.paper)
	box(4, -2.1, 23, 4.2, 1)
	box(25, -3.6, 2.7, 7.2, 1)
	box(16, -2.9, 2, 5.8, 1)
}

/**
 * A very slow crossing. Both ends of its way dissolve over seconds, well before it starts again.
 * `at` and `down` place it, as parts of the pane's width and of the sky.
 */
export function comet(p: Place, at: number, down: number): Draw | undefined {
	const k = Math.min(p.u, p.W / 751, p.sky / 172)
	const x = p.W * at
	const y = p.top + p.sky * down
	if (k < 0.2 || !p.inView(x - 87 * k, 245 * k)) return undefined
	const g = p.layer(x - 87 * k, y - 65 * k, 245 * k, 106 * k)
	const trail = new Path2D('M4-1Q35-11 78-33Q41-12 9-1Z M15 0Q35-7 54-15L37-7Z')
	return (t) => {
		const f = fract(t / 53 + 0.19)
		const cx = x + (73 - 150 * f) * k
		const cy = y + (-24 + 57 * f - 10 * f * f) * k
		const a =
			smooth(f / 0.23) * smooth((1 - f) / 0.28) * p.fade(cx, cy, 8 * k) * smooth((k - 0.2) / 0.42)
		g.clear()
		g.c.save()
		g.c.translate(cx, cy)
		g.c.scale(k, k)
		g.fill(trail, a * 0.62)
		g.box(9, 2, 1.4, 1.4, a * 0.72)
		g.box(21, -11, 1, 1, a * 0.54)
		star(g, 0, 0, 1.03, a)
		g.c.restore()
	}
}
