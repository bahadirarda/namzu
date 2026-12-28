/** First lift. The river is a thread, the basket just as wide as the bridge. */
import { TAU, smooth } from './ink.js'
import { movingPart } from './moving-part.js'
import type { Draw, GroundPen, Place, Scene } from './pen.js'

// The seams follow the volume, converging into the little mouth above
// the burner. Each gore has its own crown and a slightly different hem.
const silk = new Path2D(
	'M-8 49C-12 40-19 36-26 27Q-39 12-41-6Q-44-25-32-36Q-26-43-18-44Q-11-49-4-47Q1-49 6-47Q13-48 20-43Q29-42 35-33C45-23 43-3 37 10C31 26 16 37 9 49Q1 52-8 49Z',
)
const gores = new Path2D(
	'M-18-44C-45-27-35 10-24 24Q-14 37-7 49 M-5-47C-23-40-25-11-19 11C-15 26-8 37-4 50 M6-47C22-39 25-13 20 9C16 28 7 38 4 50 M20-43C42-29 37 6 25 24L7 49 M1-48Q6-6 0 50',
)
const stripes = new Path2D(
	'M-18-44C-45-27-35 10-24 24Q-14 37-7 49L-4 50C-8 37-15 26-19 11C-25-11-23-40-5-47Q-12-49-18-44Z M6-47C22-39 25-13 20 9C16 28 7 38 4 50L7 49 25 24C37 6 42-29 20-43Q12-48 6-47Z',
)
const shade = new Path2D(
	'M14-45Q37-34 32-8Q29 17 11 34L4 49 9 49C16 37 31 26 37 10C43-3 45-23 35-33Q28-44 14-45Z M-40-1Q-34 16-23 25L-8 49Q-13 39-26 27Q-38 13-40-1Z',
)
const band = new Path2D('M-41-9C-24-2 19 1 42-10L39 1C19 12-24 10-39 2Z')
const pennons = new Path2D(
	'M-40-5L-35-1-31-4-27 2-21-2-12 4-2 0 11 5 22-2 28 1 34-6 37-2 41-7 39 0 35-3 28 5 22 2 12 9-1 4-12 8-21 2-28 6-32 0-36 2Z',
)
const stitching = new Path2D(
	'M-41-12Q-10-1 24-7L41-13 M-39 5Q0 20 39 4 M-26 20Q2 30 28 19 M-13 40Q1 45 14 40 M-12-43Q0-39 13-43 M-6-47v-2h12v2',
)
const folds = new Path2D(
	'M21-38l5 7 M26-36l4 6 M32-30l4 6 M34-32l5 9 M34-24l2 5 M36-26l4 7 M36-20l2 5 M28 6l-4 8 M31 6l-5 10 M32 11l-5 9 M20 26l-5 8 M17 26l-4 7 M-29 13l4 8 M-26 14l4 8 M-23 15l3 6',
)
const net = new Path2D(
	'M-35 13Q-31 24-20 21Q-11 33 1 24Q12 33 20 21Q30 25 35 12 M-20 21l2 8 M1 24v8 M20 21l-2 8',
)
const throat = new Path2D('M-13 31Q0 36 14 31L8 49Q1 52-8 49Z')
const lines = new Path2D(
	'M-15 39L-6 61 M15 39L6 61 M-7 50l4 11 M7 50L3 61 M-9 49q9 3 18 0 M-3 56V53H3V56 M0 53v-5 M-7 61h14',
)
const basket = new Path2D('M-7 61H7L5 69Q0 70-5 69Z M-9 64q0-4 3-2l1 5-4 1Z M6 62q2-3 3 1v4l-4-1Z')
const wicker = new Path2D('M-5 64h10 M-4 67h7 M-2 62v3 M1 66v2 M6 63h2 M-8 64h2')
const streamers = new Path2D(
	'M5 60C9 56 13 67 18 64Q23 62 27 68L23 66 24 69Q21 65 17 66C12 69 10 59 5 62Z',
)
const ribbon = new Path2D('M-37 11Q0 24 37 11L30 22Q0 33-30 22Z M-40-18Q1-8 41-18L42-10Q0 0-41-10Z')
const checks = new Path2D(
	'M-40-15L-34-13-33-3-40-6Z M-34-3L-21-1-19 10-31 8Z M-21-11L2-10 2 0-21-1Z M2 0L21-1 20 10 2 11Z M21-11L35-14 34-3 21-1Z M34-3L42-6 39 5 31 8Z',
)

// Balloons carry their own plates. Only the fire and the windsock
// change shape. All the panel seams travel with the basket.
const seams = new Path2D(gores)
for (const path of [stitching, folds, net, band]) seams.addPath(path)
const checkered = new Path2D(checks)
checkered.addPath(throat)
const middle = new Path2D(gores)
middle.addPath(stitching)
const rim = new Path2D(silk)
rim.addPath(lines)

function lift(
	p: Place,
	x: number,
	y: number,
	k: number,
	size: number,
	phase: number,
	tone: number,
): Draw {
	const g = movingPart(p, x, y, k, -45, -52, 90, 125, tone)
	const { fill, line } = g
	const near = size === 1
	if (p.W < 910) fill(silk, 1, p.paper)
	fill(silk, p.dark ? 0.24 : 0.21, p.wash)
	if (near) {
		fill(shade, 0.36)
		fill(stripes, p.dark ? 0.65 : 0.6)
		fill(band, 1, p.paper)
		fill(pennons, 0.83)
		line(seams, p.dark ? 0.81 : 0.9, p.dark ? 0.93 : 1.04)
	} else if (size > 0.5) {
		fill(checkered, 0.89)
	} else fill(ribbon, 0.88)
	if (!near) line(size > 0.5 ? middle : gores, 0.9, 1.47)
	line(rim, 0.98, near ? 1.37 : 1.93)
	fill(basket, 0.98)
	if (near) line(wicker, 0.85, 0.77, p.paper)
	const fire = near ? movingPart(p, x, y, k, -16, 29, 48, 52, tone) : undefined
	return (t) => {
		const v = (TAU * t) / (63.47 + size * 49) + phase
		const gust = Math.sin(0.1741 * t + phase)
		const dx = 15 * Math.sin(v) + 4.7 * gust
		const dy = 12.1 * Math.cos(v * 1.374) - 4.2 * Math.sin(t * 0.227 + phase)
		const tilt = -0.04 * Math.cos(v) - 0.024 * gust
		g.move(dx, dy, tilt)
		if (!fire) return
		fire.move(dx, dy, tilt)
		const heat = (0.5 + 0.5 * Math.sin(t * 0.465 + 1.49 * gust)) ** 6
		const flutter = 0.18 * Math.sin(t * 1.041) + 0.16 * Math.sin(t * 0.618)
		fire.clear()
		fire.fill(throat, 0.18 + 0.67 * heat, p.light)
		fire.box(-1.9, 49, 3.8, 5, heat, p.light)
		fire.c.save()
		fire.c.translate(6, 61)
		fire.c.rotate(flutter)
		fire.c.translate(-6, -61)
		fire.fill(streamers, 0.85)
		fire.c.restore()
	}
}

// Dry brush under the rolled edges of the clouds. The sloping strokes
// shorten on each side of a hollow, leaving a white line over the next roll.
function underside(
	strokes: Path2D,
	p: Place,
	x: number,
	y: number,
	w: number,
	h: number,
	n: number,
) {
	for (let i = 0; i < n; i++) {
		const f = (i + p.R(i, x) * 0.23) / n
		const at = x + w * f
		const y0 = y + h * (0.18 * p.R(i, y) + 0.65 * Math.sin(f * 3.8))
		const d = h * (0.14 + Math.sin(Math.PI * f) * (0.22 + p.R(i, n) * 0.74))
		strokes.moveTo(at, y0)
		strokes.lineTo(at - d * 0.68, y0 + d)
	}
}

function cumulus(p: Place) {
	const { W, u, top, sky, wash, dark } = p
	const k = Math.min(1.21 * u, W / 757, sky / 261)
	if (k < 0.35) return
	const y = top + 0.604 * sky
	const a = smooth((k - 0.19) / 0.66)
	const g = p.plate(0, y - 123 * k, 372 * k, 196 * k, a)
	const { c, line, fill } = g
	c.translate(0, y)
	c.scale(k, k)
	const cuts = new Path2D()
	const crown =
		'M-2-88Q5-95 18-94C20-117 51-129 70-110Q88-112 95-95C111-92 119-78 116-61Q132-62 138-48Q158-47 161-24C176-29 190-23 195-10Q207-11 213 1C227-2 236 2 241 14Q257 10 265 20Q290 15 298 28Q311 34 355 32'
	fill(`${crown}Q317 44 262 43Q213 56 108 49Q50 56-2 53Z`, dark ? 0.1 : 0.16, wash)
	line(crown, dark ? 0.46 : 0.63, dark ? 1.02 : 1.14)
	fill(
		'M-1-68Q24-72 34-86Q55-76 78-95Q73-75 48-72Q26-49-1-53Z M-2-21Q12-36 40-26C42-49 83-63 98-38Q119-38 119-22Q122-34 138-33Q136-17 119-10Q90-27 74 5Q50-13 37-1Q15-15-2 7Z M123 19Q129-4 154-1Q174-15 187-3C175-5 165 4 159 13Q135 8 123 19Z',
		dark ? 0.22 : 0.21,
		wash,
	)
	line(
		'M-2-76Q15-90 29-82 M9-76Q17-81 23-80 M19-92Q30-97 38-90 M57-103Q70-110 84-99 M80-89Q110-93 109-68 M113-55Q134-57 132-39 M140-42Q155-38 155-25 M42-32C44-56 81-60 96-40Q114-40 119-27 M-2-23Q12-36 34-28 M8-23Q18-26 26-24 M77-4Q85-25 108-17' +
			'M25-98q9-21 31-15 M93-67q20 0 26 11 M64-24Q92-35 108-24 M-2 16Q23-12 47 7C54-1 69 1 75 10Q89 3 103 15 M120 19Q127-4 154-1Q175-15 187-3 M166 9q16-14 31-5 M227 10q9 2 12 8 M247 22q17-7 29 3',
		dark ? 0.46 : 0.58,
		0.95,
	)
	underside(cuts, p, 21, -68, 47, 9, 10)
	underside(cuts, p, 73, -42, 41, 13, 9)
	underside(cuts, p, 137, 1, 46, 9, 11)
	line(cuts, dark ? 0.42 : 0.52, 0.88)
	fill(
		'M-2 39Q34 21 72 32Q86 27 105 34C142 21 158 35 174 38Q235 24 280 36L249 37 208 43Q135 43 64 53L-1 53Z',
		0.145,
		wash,
	)
	line(
		'M-1 36Q26 20 63 27Q78 19 95 26Q116 20 131 28 M141 28Q168 18 197 23Q224 12 238 28 M75 38l60-4 23 3 M176 41l29-3 39-1m7 0 31-2 M-2 50Q22 44 55 46 M248 44l44-3 51-2 M104 57l59-5 46 1 M12 65h58l45-5 M132 69l36-4 26 1 M287 55l82-6',
		dark ? 0.45 : 0.58,
		1.01,
	)
	// A separate bank coming in from the right, well below the basket.
	const low = top + 0.663 * sky
	const b = p.plate(W - 329 * k, low - 38 * k, 329 * k, 117 * k, a)
	b.c.translate(W, low)
	b.c.scale(-k, k)
	const bank =
		'M-1-35C21-33 37-25 40-9Q58-10 65 1Q81-3 89 12C104-7 139 4 144 23Q163 17 173 29Q197 21 208 37Q229 34 237 42Q264 39 282 51L326 53'
	b.fill(`${bank}Q250 58 165 58T-2 67Z`, dark ? 0.115 : 0.16, wash)
	b.line(bank, dark ? 0.46 : 0.64, 1.08)
	b.fill(
		'M-1-4C10 10 24-12 36 7Q48 3 52 16Q87 12 97 31Q54 19 38 32Q14 21-1 37Z M114 23Q138 20 141 31Q169 29 176 39Q201 31 222 47Q210 40 176 46Q158 35 139 39Z',
		0.23,
		wash,
	)
	b.line(
		'M8-29Q28-25 32-11 M18 3Q34-3 39 8 M65 8q9-2 16 5 M26 32Q51 19 61 31Q75 22 91 36 M90 12q11-7 19-3 M122 12q13 4 14 13 M107 40Q127 21 145 32Q160 23 174 36 M186 37Q199 34 211 42 M-2 50Q54 42 104 53 M126 47l84 5h44 M13 58l44-1m16 0h47 M42 68l94-5 83 1 M189 72l61-4 43 1 M96 75h35',
		dark ? 0.44 : 0.57,
		1.02,
	)
	const hatching = new Path2D()
	underside(hatching, p, 8, 12, 37, 10, 7)
	underside(hatching, p, 116, 36, 39, 8, 10)
	b.line(hatching, dark ? 0.42 : 0.52, 0.88)
	// Fleeting wisps in the gap between the two banks.
	const air = p.plate(W * 0.528 - 117 * k, y - 18 * k, 218 * k, 37 * k, a * p.fade(W * 0.528, y))
	air.c.translate(W * 0.528, y)
	air.c.scale(k, k)
	air.fill(
		'M-89 2Q-60 1-51-4Q-40-9-29-6Q-14-21 5-10Q16-11 22-4Q35-7 44-3L96 1Q22 0-18 4L-69 4Z',
		0.14,
		wash,
	)
	air.line(
		'M-115 6l45-4 19-6 20-2 M-26-7Q-14-19 5-10Q17-11 21-4 M33-3Q41-6 49-1L93 1 M-43 4l42-3 33 1 M-74 12l41-1 M2 10l48-3 47 3 M64 15h21',
		dark ? 0.37 : 0.55,
		1.06,
	)
}

function valley(p: Place, g: GroundPen) {
	const { W, B, s, wash, paper, R, detail, hair } = p
	const { path, fill, line, etch, tint, edge } = g
	// Distance flattens the furrows and erases the far ends of the hedges.
	const horizon =
		'M265 86Q291 78 315 81Q360 72 421 79Q442 75 460 80T522 81Q616 69 683 78T776 74L812 94 817 139 641 215 537 222H390L257 134Z'
	tint(horizon, p.dark ? 0.1 : 0.16, wash)
	etch(
		'M270 80Q299 77 313 81 M346 78Q386 74 419 79 M488 82l38-1 13-2 M592 76q62-4 91 2 M733 77l48-6',
		0.24,
	)
	tint(
		'M266 98L353 83 390 87 321 102Z M420 84L458 87 441 94 389 91Z M526 89L595 79 647 83 590 96Z M584 107L726 82 779 93 657 123Z M304 122L414 102 517 125 408 151Z M219 153L297 130 360 147 259 175Z M309 179L395 154 450 165 354 203Z M534 178L615 160 715 191 563 217Z M629 152L716 127 781 152 702 175Z',
		0.21,
		wash,
	)
	tint(
		'M342 96L392 90 437 98 380 105Z M484 98L544 90 583 99 527 107Z M581 118L628 108 682 121 628 134Z M354 113L409 104 464 115 415 127Z M401 151L514 125 568 138 466 166Z M276 201L348 181 410 206 358 221H276Z M622 155L672 169 640 178 588 163Z',
		0.12,
	)
	etch(
		'M289 103l92-18 34 4 30-7 M353 83l105 16 M316 100l126-15 M448 86l-28-4 M364 106l72-12 M560 83l41 8 74-11 M547 104l139-24 M655 111l89-19 M490 95l84-13 M304 121l102-18 122 25 M348 111l83 21 M289 132l119-25 M350 164l155-39 M375 140l90-25 M522 123l-119 29 53 14 M302 178l96-23 40 10 M300 193l84-26 M632 119l93-21 M580 119l119 25 M635 148l114-32 M596 154l111 35 M625 196l73-19 M545 213l112-32 M617 160l78-26 M713 171l49-14 M296 216l133-43',
		(p.dark ? 0.39 : 0.49) * detail,
	)
	// Parallel plough lines share a vanishing direction within each plot.
	const rows = new Path2D()
	for (const [x, y, dx, dy, w, h, n] of [
		[363, 97, 33, -5, 31, 6, 4],
		[497, 98, 50, -7, 29, 8, 4],
		[582, 107, 46, -8, 48, 12, 6],
		[360, 114, 49, -8, 48, 10, 7],
		[417, 151, 96, -24, 43, 11, 9],
		[306, 179, 83, -22, 35, 9, 6],
		[637, 151, 68, -20, 56, 18, 7],
		[527, 186, 75, -22, 62, 19, 7],
	]) {
		for (let j = 0; j < n; j++) {
			const f = (j + 0.43) / n
			const ax = x + f * w
			const ay = y + f * h
			rows.moveTo(ax, ay)
			rows.lineTo(ax + dx, ay + dy)
		}
	}
	const furrows = new Path2D()
	furrows.addPath(rows, { a: W / 1000, d: B / 220, f: edge })
	line(furrows, (p.dark ? 0.46 : 0.55) * detail, hair * 0.85)
	// A long oxbow made of two banks. The river grows from two hairs
	// at the far bend to almost the width of a field below us.
	const left =
		'M500 80C516 91 427 88 435 100C447 117 581 120 589 136C597 155 387 158 411 204Q416 214 432 225'
	const right =
		'M503 80C525 91 434 91 442 100C456 112 600 117 603 136C607 164 407 168 437 203Q448 216 478 224'
	const stream = path(
		`${left}L478 224Q448 216 437 203C407 168 607 164 603 136C600 117 456 112 442 100C434 91 525 91 503 80Z`,
	)
	fill(stream, 1, paper)
	etch(left + right, p.dark ? 0.56 : 0.72, hair * 1.12)
	tint(
		'M416 200Q406 182 488 165Q415 184 416 200 M459 111Q514 118 536 124L496 118Z M516 165Q478 176 456 186Q477 171 516 165',
		0.31,
		wash,
	)
	etch(
		'M468 108l19 4 M581 147l-17 5 M433 189q11-10 35-15 M442 212q-18-10-12-18 M407 182q13-9 30-14 M616 129q11 17-25 27 M480 87l-29 4',
		0.35,
	)
	if (B < 99 || W < 410) return
	const trees = new Path2D()
	for (const [x0, y0, dx, dy, n, height] of [
		[311, 119, 84, -14, 7, 4],
		[371, 104, 52, -8, 7, 3],
		[547, 100, 85, -14, 9, 4],
		[397, 151, 83, -21, 5, 6],
		[337, 170, 54, -14, 4, 6],
		[610, 157, 81, -24, 7, 6],
		[690, 120, 77, -19, 6, 5],
		[531, 184, 57, -17, 3, 8],
		[572, 201, 73, -20, 5, 10],
	]) {
		for (let i = 0; i < n * detail; i++) {
			const f = (i + R(i, x0) * 0.43) / n
			const x = (W * (x0 + dx * f)) / 1000
			const y = edge + (B * (y0 + dy * f)) / 220
			const h = height * Math.min(s, W / 826) * (0.52 + 0.72 * R(i, y0))
			const r = h * (0.32 + 0.42 * R(i, dx))
			trees.moveTo(x - r / 2, y)
			trees.bezierCurveTo(x - r, y - h, x + r * 0.67, y - h * 1.33, x + r / 2, y)
		}
	}
	fill(trees, p.dark ? 0.62 : 0.73)
	// The little lane follows the hedge, crosses the water, then
	// disappears under cloud. Two stone piers show beside the parapet.
	const lane = path('M342 172L513 129Q521 127 529 130L585 164Q592 168 610 171L682 192')
	line(lane, 1, hair * 4, paper)
	line(lane, 0.49, hair * 1.36)
	etch('M547 142L571 157 M548 140L573 156 M553 146v4m12 4v3 M551 147l17 11', 0.9, hair * 1.31)
	const roof = new Path2D(
		'M-9-3L-5-9 8-7 12-2-2-4-5-7Z M-2-4L12-2 11 2-2 1Z M-7-3v4h6V0h-3v-3h-2v3h-1Z M3-7v-3h1.5v4Z',
	)
	const panes = new Path2D('M1-2v2m4-1v1')
	const roofs = new Path2D()
	const windows = new Path2D()
	for (const [x, y, size] of [
		[651, 134, 1],
		[670, 129, 0.72],
		[627, 135, 0.61],
		[391, 146, 0.74],
		[501, 181, 1.07],
	]) {
		const k = Math.min(W / 939, s, B / 194) * size
		const m = { a: k, d: k, e: (x * W) / 1000, f: edge + (y * B) / 220 }
		roofs.addPath(roof, m)
		windows.addPath(panes, m)
	}
	fill(roofs, 0.87)
	line(windows, 0.94, 1.12 * hair, paper)
}

function banks(p: Place, g: GroundPen) {
	const { paper, wash, detail, dark, hair } = p
	const { tint, etch, fill, line, c } = g
	// Draw the whole opening as a single silhouette. Only the inner
	// fringe overlaps the valley. All the other folds share a wash.
	const fringeWest =
		'Q240 60 258 75Q289 71 302 89C339 84 339 109 379 100Q354 114 318 114C291 128 255 112 245 134Q272 126 288 153Q302 153 311 164C347 157 368 176 355 195Q376 198 397 222'
	const fringeEast =
		'C807 67 775 77 770 92Q748 84 724 98Q700 95 687 106Q705 104 734 113T806 121C792 139 779 136 760 147Q731 149 724 160Q690 156 674 171Q705 170 714 178Q676 175 656 195Q603 183 577 206Q552 203 537 223'
	const west = `M-2 52Q18 39 44 44C63 9 117 12 133 40Q161 36 174 54Q199 49 211 71${fringeWest}`
	const east = `M1002 47C972 32 953 49 946 60Q907 46 875 68Q843 62 834 80${fringeEast}`
	const opening = g.path(`${west}H-2Z${east}H1002Z`)
	tint(`M211 71${fringeWest}H195Z M834 80${fringeEast}H843Z`, 1, paper)
	fill(opening, dark ? 0.117 : 0.17, wash)
	etch(west + east, dark ? 0.43 : 0.61, hair * 1.1)
	etch(
		'M232 74Q264 86 347 77Q402 62 471 72 M397 70l38-2 32 3 M471 76l51 1 21-3 39-2 M601 69Q638 64 667 68 M607 76l59-4 43 1 M684 86l47 1 41 6',
		dark ? 0.32 : 0.46,
	)
	tint(
		'M-2 83Q17 52 56 58Q81 34 112 48C84 44 66 71 66 71Q34 61 11 89Z M152 64Q166 69 177 85Q204 68 228 78Q211 79 202 90Q181 85 182 105Q177 88 148 87C154 77 150 70 137 67Z M221 110Q257 84 290 104Q256 98 245 118ZM1002 64Q976 51 956 71C936 68 899 70 891 89Q861 77 832 98C861 91 879 94 893 108Q929 109 948 91Q970 72 1002 85Z M754 114Q767 103 797 113Q846 101 872 122Q828 113 803 121Z ' +
			'M-2 141Q74 108 109 138Q140 121 176 136T251 158Q211 151 179 163Q141 147 102 156Q37 136-2 175Z M257 177Q277 159 301 171Q318 165 333 176Q306 178 289 193ZM1001 155Q968 139 946 154Q891 128 857 161Q807 152 777 178Q822 168 846 186Q873 158 918 180Q947 166 1001 196Z M735 204Q774 182 810 202Q762 191 741 216Z',
		dark ? 0.235 : 0.205,
		wash,
	)
	const rolls =
		'M-2 102Q33 71 86 94C118 72 174 94 178 119Q213 112 239 133M1002 128Q973 105 926 117Q901 109 883 121C843 116 814 138 803 157Q745 153 727 180'
	etch(
		`${rolls}M54 40C64 24 94 19 107 28 M104 34Q126 31 132 52 M24 53Q60 44 64 65 M69 82Q102 44 142 66Q168 63 174 84 M171 62Q194 56 204 73 M192 91Q211 76 232 83 M249 85Q269 74 288 88 M284 90Q303 89 307 98 M319 105l38-1M1001 55Q980 47 962 58 M937 65Q905 53 877 76 M869 74q-19-2-28 10 M897 94Q913 76 948 78 M796 82Q819 76 831 90 M747 96Q768 90 784 104 M713 104q23-3 43 5 M860 108Q825 103 806 117 M754 151Q796 141 803 130 M704 168Q732 161 751 166`,
		dark ? 0.44 : 0.57,
		hair * 1.04,
	)
	etch(
		'M-1 115Q37 85 84 102 M105 102C122 88 164 106 164 124 M132 119Q190 135 204 150 M231 143q30-16 50 11 M280 169q24-8 40 5 M324 179q28-3 29 19 M37 129q29-10 45-3M1001 139Q977 124 952 129 M846 148Q873 123 903 137 M783 175Q808 160 833 171 M750 181Q774 162 799 162 M653 207Q674 180 715 189 M697 212q31-17 50-10 M573 214q20-16 49-13',
		dark ? 0.47 : 0.62,
	)
	if (p.B < 90 || p.W < 365) return
	const hatch = new Path2D()
	underside(hatch, p, 81, 52, 39, 9, 8)
	underside(hatch, p, 187, 79, 36, 8, 8)
	underside(hatch, p, 44, 135, 46, 12, 10)
	underside(hatch, p, 163, 144, 36, 9, 7)
	underside(hatch, p, 277, 177, 38, 9, 8)
	underside(hatch, p, 875, 87, 47, 11, 11)
	underside(hatch, p, 914, 152, 38, 13, 8)
	underside(hatch, p, 769, 197, 33, 7, 7)
	c.save()
	c.translate(0, g.edge)
	c.scale(p.W / 1000, p.B / 220)
	line(hatch, (dark ? 0.42 : 0.52) * detail, 0.85)
	c.restore()
	// The closest tufts break through the shadow of the cloud behind.
	const tufts =
		'M-2 173Q35 149 68 166Q113 158 127 181Q175 166 202 197Q238 184 261 205Q297 199 325 222H-2Z M1002 182C967 163 947 184 938 193Q899 183 881 202Q840 183 804 222H1002Z'
	tint(tufts, 0.57, paper)
	etch(
		`${tufts}M12 179q12-13 42-8 M79 182Q110 167 128 193 M195 205Q236 191 250 211 M883 208q16-15 41-7 M944 199q24-25 48-12`,
		dark ? 0.43 : 0.61,
	)
}

// In a letterbox the clear air is beside the words. Allow 52 units
// either side of the centre for the envelope, its tilt and its drift.
function shortFlight(p: Place): Draw | undefined {
	const room = p.W - p.safe.right
	const clear = p.H - p.B - p.top
	const k = Math.min(0.37, (room - 6) / 104, clear / 230)
	if (k < 0.255) return
	const x = p.W - Math.min(room / 2, 0.14 * p.W)
	const g = movingPart(p, x, p.top + clear * 0.39, k, -46, -53, 92, 128)
	g.fill(silk, 0.22, p.wash)
	g.fill(ribbon, 0.88)
	g.line(gores, 0.86, 0.68 / k)
	g.line(rim, 0.98, 0.96 / k)
	g.fill(basket, 0.98)
	return (t) => {
		const wind = Math.sin(t * 0.078 + 0.6)
		g.move(6 * wind, 12 * Math.cos(t * 0.103) + 5 * Math.sin(t * 0.181), -0.045 * wind)
	}
}

function create(p: Place): Draw | undefined {
	if (p.H <= p.top || p.W < 90) return
	cumulus(p)
	if (p.B > 12 && p.H - p.top >= p.B) {
		const g = p.ground(220, smooth((p.B - 12) / 95))
		valley(p, g)
		banks(p, g)
	}
	const { W, sky, top } = p
	if (sky < 88) return p.H < 420 ? shortFlight(p) : undefined
	const scale = Math.min(1.29 * p.u, W / 537, sky / 219)
	const flights: Draw[] = []
	for (const [f, h, size, phase] of [
		[0.467, 0.229, 0.36, 1.37],
		[0.335, 0.405, 0.641, 2.89],
		[0.723, 0.39, 1, 0.23],
	]) {
		const x = W * f
		const y = top + h * sky
		const k = size * scale
		const tone = smooth((k - 0.13) / 0.29) * p.fade(x, y + 37 * k)
		if (tone > 0.01 && k >= 0.255) flights.push(lift(p, x, y, k, size, phase, tone))
	}
	if (!flights.length) return
	return (t) => {
		for (const fly of flights) fly(t)
	}
}

export default {
	look: 'ink',
	fps: 20,
	still: 2.92,
	seed: 127,
	create,
} satisfies Scene
