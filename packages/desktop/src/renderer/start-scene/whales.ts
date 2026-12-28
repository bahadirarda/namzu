/** The sound. From a low cliff, level with a pair of surfacing humpbacks. */
import { TAU, smooth } from './ink.js'
import { alternate, movingPart } from './moving-part.js'
import type { Draw, Place, Scene } from './pen.js'

// The heads of the beds slope gently inland. Their broken ends stand
// almost upright out of the water. The swell hides the foot of each one.
function headland(p: Place, k: number) {
	const { W, top, sky, paper, dark, wash } = p
	if (k < 0.32) return
	const y = top + 0.61 * sky
	const x = W - 380 * k
	const g = p.plate(x, y - 137 * k, 380 * k + 3, 196 * k, smooth((k - 0.32) / 0.43))
	const { c, line, fill } = g
	c.translate(x, y)
	c.scale(k, k)
	c.lineJoin = 'round'
	const cape = new Path2D(
		'M213 3L218-9 231-15 237-31 254-34 258-43 271-46 279-75 289-78 287-84 297-90 302-106 310-107 317-116 344-119 351-115 365-118 371-126 390-129V4L357 1 341 5 300 2 276 7 247 3 231 6Z ' +
			'M123 4L134-6 142-26 148-27 152-49 159-52 163-72 179-75 190-68 188-58 193-56 196-25 204-19 207-8 214-3 215 5 184 8 160 5 148 8Z ' +
			'M79 7L87-2 95-4 101-23 110-25 118-17 116-8 124 5 115 9Z M29 11L40 3 51 2 57-3 68 0 75 10Z',
	)
	fill(cape, dark ? 0.22 : 0.27, wash)
	// A pale ledge, then a deep face broken up by open vertical cracks.
	fill(
		'M317-116L344-119 351-115 365-118 371-126 390-129V-118L371-115 361-109 329-112 310-107Z M296-86L312-95 342-98 328-91 298-82Z M254-34L277-38 298-34 277-33 237-25 237-31Z M163-72L179-75 190-68 175-70 162-67Z M101-23L110-25 118-17 109-20 100-17Z',
		0.92,
		paper,
	)
	fill(
		'M297-90L302-106 310-107 317-116 329-112 313-105 310-94Z M279-75L299-81 291-59 299-55 285-33 271-46Z M231-15L237-31 250-28 247-17 259-23 252-8 235-7 221 0Z M312-34L318-69 324-78 321-89 334-89 331-66 322-60Z M358-73L366-97 361-109 375-111 379-98 372-85 370-66Z M320-4L331-24 341-25 346-41 370-44 356-34 352-17 368-24 390-23V-10L357-7 343 1Z ' +
			'M142-26L148-27 152-49 159-52 163-72 175-70 168-52 170-45 164-29 161-29 159-14 146-5 134-6Z M189-45L196-25 204-19 207-8 193-12 185-5 189-21 184-33Z M87-2L95-4 101-23 109-20 106-13 102-10 101 1Z M40 3L57-3 62 0 51 6 34 9Z',
		dark ? 0.31 : 0.34,
	)
	line(
		'M304-100L315-106 330-110 343-108 359-110 M280-69L295-74 306-90 339-94 M367-106L390-111 M346-114L340-103 M313-83L306-61 293-46 289-37 M318-69L324-78 321-89 M339-85L334-62 342-58 332-43 M342-58L357-62 362-70 M390-80L375-77 366-60 355-56 352-50 M337-36L350-41 378-46 390-45 M296-10L303-28 320-32 332-44 M311-9L322-24 340-28 M349-5L359-14 390-19 M256-37L273-41 288-36 299-34 M251-14L265-26 278-28 271-11 M230-12L243-17 247-27 ' +
			'M162-62L174-67 181-65 M180-73L178-52 183-46 181-36 M151-44L160-49 171-44 M150-34L159-39 M144-22L161-26 174-37 171-19 M166 1L179-22 193-26 M182-19L185-10 M94 0L108-9 111-18 M60 2L67 4',
		dark ? 0.59 : 0.76,
		1,
	)
	line(
		'M301-77l-4 14m9-16-3 10m-1 14-4 8 M329-86l-2 12m7-13-2 9 M345-78l-3 14m8-17-4 19m10-15-4 11 M368-50l6-13m0 10 6-15m1 10 5-11 M257-17l-4 10m10-13-5 15m10-12-3 9 M318-15l-4 8m11-12-6 14m12-15-4 9 M166-60l-3 11m9-14-3 9 M156-32l-4 17m9-18-3 15m-9-3-3 11 M188-31l-2-12m8 28-3-12 M105-5l-2 7m6-7-1 6',
		dark ? 0.52 : 0.63,
		0.87,
	)
	line(cape, dark ? 0.82 : 0.95, 1.32)

	// The seaward lip of the swell breaks in front of the stacks.
	const surf =
		'M13 14Q44 12 67 8Q75 6 80 8Q86 3 92 5Q95 1 102 3Q107-1 112 3Q118 1 123 5Q137 7 151 5Q171 12 198 6Q206 2 214 2Q218-6 225-5Q228-12 235-8Q239-12 245-6Q256-6 261-1Q277 4 295 1T329 2Q341 4 357 0T390-3'
	fill(`${surf}V20H13Z`, 1, paper)
	line(surf, dark ? 0.72 : 0.85, 1.16)
	// Reflections are broken across the water, wider at the rock.
	fill(
		'M35 15Q71 9 127 10L98 13 103 16 72 15 63 17Z M126 10L157 9 165 12 210 9 185 15 140 13Z M155 18L193 18 175 21Z M207 8L236 0 254 2 269 6 307 6 277 11 248 10 233 14 194 14Z M274 15Q311 4 390 3V14L365 11 337 15 319 14 304 17Z M323 20L375 17 355 22 365 24 312 26Z M244 25L292 20 271 25Z M309 33L334 31 347 34Z',
		dark ? 0.23 : 0.3,
		wash,
	)
	line(
		'M69 12l18-2m4-1 9-2 M111 8l11 1 M131 1q6-6 13-4 4-6 11-3 M147 0l9-2 M180 5q7-5 13-3 M218 5q6-3 11-3 5-5 11-2 M246 3l16 2 M283-2q5-5 12-3 4-5 10-3 6-4 13 1 M315-3l10 2 M292 9l17-1 M348 7l18-1 M223-14l2-2 M229-18l1-3 M238-13l2-2 M215-10l-3-2 M85 0l2-2',
		dark ? 0.59 : 0.76,
		1.02,
	)
	fill(
		'M3 24Q47 16 81 20Q46 18 3 24Z M90 23Q133 17 160 24Q129 20 90 23Z M160 30C201 32 228 12 272 16C230 15 201 34 160 30Z M282 22Q357 7 390 10V11Q345 10 282 22Z M205 35L246 31 230 34Z M262 40Q325 28 390 38V40Q319 30 262 40Z M337 51Q363 45 390 47V48Z',
		dark ? 0.55 : 0.73,
	)
}

// Close in, a larger swell runs up a tilted shelf. All the planes that
// meet the bottom or the right side continue beyond the pane.
function ledge(p: Place, k: number) {
	const { W, H, B, dark, paper, wash } = p
	// In a short pane even the highest point stays below the softening
	// ring around the words, including its lower right corner.
	const ring = Math.min(44, Math.max(20, Math.ceil(Math.min(W, H) * 0.05)))
	const rise = Math.min(k, B / 184, (H - p.safe.lower - ring - 2) / 135)
	if (rise < 0.23) return
	const x = W - 330 * k
	const g = p.plate(x, H - 148 * rise, 330 * k + 3, 148 * rise + 3, smooth((rise - 0.23) / 0.3))
	const { c, line, fill } = g
	c.translate(x, H)
	c.scale(k, rise)
	c.lineJoin = 'round'
	const stone = new Path2D(
		'M52 9L74-11 95-15 112-41 140-48 154-66 174-66 188-80 216-83 222-94 249-99 267-116 286-113 304-126 340-133V9Z ' +
			'M28-41L37-53 53-57 68-51 77-40 57-37Z M83-50L93-61 104-58 109-51Z',
	)
	fill(stone, dark ? 0.23 : 0.28, wash)
	fill(
		'M74-11L95-15 112-41 140-48 154-66 174-66 150-52 145-37 121-31 110-15 87 3Z M188-80L216-83 222-94 249-99 258-97 226-85 215-72 179-62Z M258-82L267-116 286-113 304-126 340-133V-123L309-118 287-103 273-104Z M135 8L154-23 187-28 208-52 228-54 199-18 173-15 158 8Z M227-17L248-50 291-61 305-83 340-87V-75L315-72 299-53 262-44Z M272 9L287-10 314-17 340-42V-20L319-8 303-8 299 9Z ' +
			'M34-44L42-52 54-54 48-46 69-45 55-40Z M87-51L94-59 99-57Z',
		0.31,
	)
	fill(
		'M109-8L123-26 153-33 131-21Z M177-41L187-55 220-66 206-57Z M236-65L250-90 271-91 255-84Z M278-74L296-100 340-112V-104L304-94 299-83Z M203 7L222-23 216-3 241-13 223 7Z',
		0.79,
		paper,
	)
	line(stone, dark ? 0.83 : 0.95, 1.43)
	line(
		'M87 6L107-9 114-25 143-36 156-47 177-51 189-65 211-72 M119 6L135-14 157-21 M138-10L155-15 M164-39L171-47 M175-17L188-21 198-34 M197-5L221-40 244-49 252-63 290-69 305-92 323-96 M234-57L246-81 271-88 288-108 M287-103L307-117 340-122 M324-62L340-64 M261-34L291-43 305-57 324-62 M249 7L267-20 295-30 315-48 340-50 M310-4L328-10 M124-36l-6 9m11-11-5 7 M160-24l-10 16m18-17-7 11m13-11-4 6 M226-79l-8 14m14-16-7 13m14-17-7 13 M278-99l-6 12 M307-78l-7 12m15-15-7 11 M278-15l-7 11m15-13-5 8',
		dark ? 0.6 : 0.77,
		1.04,
	)
	const breaker =
		'M5-37Q27-42 50-40C76-38 89-44 113-56Q121-66 130-65Q131-73 140-73Q142-82 149-79Q157-84 161-77Q172-77 176-70Q169-73 165-67Q160-60 151-58Q149-52 140-49Q132-40 115-39Q96-36 83-24Q68-14 45-14'
	fill(`${breaker}L4-17Z`, 1, paper)
	line(breaker, dark ? 0.74 : 0.91, 1.2)
	fill(
		'M17-32C72-33 112-43 142-66Q132-46 107-44L113-47C87-35 54-31 17-32Z M48-20Q83-23 101-37Q87-20 48-20Z M79-13L104-30 125-33 102-22Z',
		dark ? 0.18 : 0.26,
		wash,
	)
	line(
		'M67-36Q96-41 118-54Q124-61 131-60Q134-68 141-67 M143-56q-7 3-10 8 M155-74l6-1 M126-77l-4-3 M136-85l-2-4 M150-91l2-4 M161-84l2-2 M177-78l4-2 M96-68l8-2 M66-46l-7-5-11 1',
		dark ? 0.61 : 0.77,
		1.03,
	)
	fill(
		'M4-62Q58-60 83-72Q56-58 4-62Z M60-57L91-66 78-60Z M64-75C131-75 148-116 207-107C151-113 131-72 64-75Z M149-103Q175-116 204-112Q179-114 149-103Z M207-99Q233-97 253-108Q235-95 207-99Z M13-26Q53-24 87-35Q56-22 13-26Z M28-5Q67-7 85-19Q70-5 28-5Z',
		dark ? 0.57 : 0.74,
	)
}

/** The smallest scale the two whales are still drawn at; a 1280 by 600 window gives 0.46. */
const PAIR = 0.4

// Two sides of each stroke meet at the tips. Give the open water long
// rests between ridges and keep a gap for the pair and their wakes.
function swells(p: Place, far: number, near: number, whaleScale: number) {
	const { W, H, top, sky, B, dark, u } = p
	const ink = dark ? 0.55 : 0.73
	if (far > 0.42) {
		const w = W - 331 * far
		const y = top + 0.27 * sky
		const g = p.plate(0, y - 20 * far, w, 41 * far, smooth((far - 0.42) / 0.32))
		g.c.translate(0, y)
		g.c.scale(w / 800, far)
		g.fill(
			'M-12 1C40 0 85-16 151-9Q101-12 59-4Q21 2-12 2Z M69 1Q109-9 152-4Q107-7 69 1Z M121-14C203-20 222 19 307 7C222 22 203-18 121-14Z M212 8Q241 15 263 14Q238 17 212 8Z ' +
				'M317 7C362 4 400-12 475-4C408-9 366 5 317 7Z M416 1Q469-5 513 4Q465-3 416 1Z M477-10C554-5 569 19 651 9C572 22 553-3 477-10Z M566 1Q619 10 665 2Q621 13 566 1Z M693 3Q737-8 796-4Q744-6 693 3Z',
			ink,
		)
		g.fill(
			'M-12 12Q22 10 53 4Q30 12-12 13Z M174-7Q191-5 212 4L186-3Z M271 3L311 1 299 3Z M340 11L399 3 377 8Z M526 4L562 11 551 11Z M672 11Q699 3 734 4Q695 6 672 11Z',
			ink + 0.12,
		)
	}
	if (B < 40 || W < 180) return
	const k = Math.min(u, B / 118)
	const y = H - B * 0.29
	const start = whaleScale >= PAIR ? W * 0.245 + 166 * whaleScale : W * 0.38
	const end = W - 307 * near
	const left = whaleScale >= PAIR ? W * 0.245 - 128 * whaleScale : W * 0.19
	const g = p.plate(0, y - 24 * k, end, 47 * k)
	g.c.translate(0, y)
	g.c.save()
	g.c.scale(left / 160, k)
	g.fill(
		left < 110 * k
			? 'M-12-3Q70 2 156-4Q72 5-12-1Z M-12 7L82 6 30 9-12 8Z'
			: 'M-12-9C68 10 101-18 155-7C105-16 68 13-12-7Z M-12 1Q24 7 50 3Q19 10-12 2Z M36 12Q68 12 113 1Q67 15 36 12Z M82-8L115-13 100-9Z',
		ink,
	)
	g.c.restore()
	if (end - start < 72) return
	g.c.translate(start, 0)
	g.c.scale((end - start) / 420, k)
	if (end - start < 255 * k) {
		g.fill('M5 3C152 3 174-12 410-3C170-9 155 6 5 3Z M98 10Q216 1 317 2Q224 4 98 10Z', ink)
		return
	}
	g.fill(
		'M4 9C84 9 118-19 213-11C121-16 88 12 4 9Z M76 12Q114 6 158-5Q108 10 76 12Z M149 2Q193-12 239-1Q195-9 149 2Z M184-18C269-17 294 21 413 1C295 25 269-15 184-18Z M281 11Q313 19 371 13Q317 22 281 11Z M365 2Q395-3 416-11Q400-2 365 2Z',
		ink,
	)
	g.fill(
		'M31 16L67 11 57 14Z M93-6Q124-15 153-15L130-11Z M223-6L267 3 249 2Z M339 2L374-3 359 1Z',
		ink + 0.12,
	)
}

// A rolling three-quarter view. The far paddle is submerged. The near
// one crosses the white folds of the throat, well behind the eye.
const head = new Path2D(
	'M-28-12Q-28-16-34-19Q-28-22-21-18C-9-26 6-27 18-24Q25-26 30-23Q36-24 40-22L43-22 47-20Q52-21 55-19L60-18 63-16Q68-16 69-13Q76-11 74-5C73 8 53 23 25 24C-2 25-16 15-28 12',
)
const chin = new Path2D(
	'M71-6C60 7 45 8 30 6Q23 5 22 10C5 10-9 19-23 13Q3 25 24 24C50 24 70 11 73-6Z M-27-11Q-12-21 3-21Q-14-17-20-10Z',
)
const pleats = new Path2D(
	'M71-6C55 8 42 5 31 4Q27 4 26 7 M71-1Q59 13 32 8 M67 5Q52 16 30 11 M56 14Q44 18 25 15 M42 19L23 18 M-27-15l6-1 M-17-14l6-3 M-13-12l10-4 M-7-11l4-2 M33-19Q55-17 65-11 M33-15Q48-14 55-10 M23-20l-5 2 M-27 7q11 6 24 6 M-3-19l8-2 M-4-16l4-1 M-21 5l7 3 M7-5l2-2 M1-6l3-2 M5-10l4-1',
)
const wake = [
	new Path2D('M-11-3Q-4 2 9 1Q-4 5-11-3Z M-4 5L5 5 1 6Z'),
	new Path2D('M-8 0Q-1 3 6 2Q-1 5-8 0Z'),
	new Path2D('M-10-2Q-3 2 10-1Q-3 5-10-2Z M2 4L11 3 6 5Z'),
]
const eye = new Path2D(
	'M27 1Q32-2 36 1Q31 0 28 3Z M32 1a2 2 0 1 1-4 0a2 2 0 1 1 4 0 M59-15h2v2h-2Z M63-12h2v2h-2Z M66-9h2v2h-2Z M53-17h2v2h-2Z M49-13h1.5v1.5H49Z M40-19h2v1.5h-2Z M-12 0l3 1-2 1Z M-6 2h2v1h-2Z M14-14h1.7v1.4H14Z M20-22q4-3 8 1l-4-1Z',
)
const paddle = new Path2D(
	'M19 6C8 4 4 14-2 19C-10 26-29 27-34 38Q-36 46-24 45Q-17 45-13 42Q-7 43-3 39Q3 39 6 35Q12 34 14 29Q20 27 20 22Q26 17 23 12',
)
const paddleCuts = new Path2D(
	'M17 12Q14 22-2 30Q-16 36-26 37 M-24 41l9-2 M-10 37l7-3 M3 31l7-4 M13 22l3-4',
)
const flukes = new Path2D(
	'M-6 4C-11-4-28 1-37-23Q-39-31-35-29Q-23-19-13-20L-10-19Q-5-20 0-13Q4-21 11-20L15-21Q27-21 35-30Q39-32 37-24C33-5 12-6 6 4',
)
const scallops = new Path2D(
	'M-34-25Q-27-14-16-14L-8-12 M-27-15l8 6 M-11-9l3 3 M5-11Q9-16 16-16L27-20 M14-12l9-4 M4-7l8-4',
)
const foam = new Path2D(
	'M73-12Q85-3 72 9 M68 13Q59 21 45 24 M38 27l-13 1 M-32 22Q-19 27-5 26 M-28 28l12 2 M76 12q-8 10-21 13',
)
const spray = new Path2D(
	'M0 0C-1-11-9-29-23-25C-16-30-5-24 0-9C-1-22 10-35 22-29C9-31 3-15 2-1Z M-5-22q-9-15-20-8 11-9 20 8 M3-23Q8-38 22-35Q11-35 3-23 M-1-19l-3-16 3 9Z M-28-24h2v2h-2Z M-21-20h2v2h-2Z M-11-33h2v2h-2Z M15-25h2v2h-2Z M25-28h2v2h-2Z M7-36h1.5v2H7Z',
)

function whale(p: Place, x: number, y: number, k: number, calf: boolean): Draw {
	const a = calf ? 0.96 : 1
	const body = movingPart(p, x, y, k, -128, -82, 210, 117, a)
	const front = movingPart(p, x, y, k, -37, -30, 123, 64, a)
	const fin = movingPart(p, x, y, k, -38, 1, 67, 49, a)
	const blow = calf ? undefined : movingPart(p, x, y, k, -21, -73, 75, 56)
	const tone = (p.dark ? 0.75 : 0.84) * (calf ? 0.89 : 1)
	front.fill(chin, p.dark ? 0.54 : 0.42, p.paper)
	front.line(foam, 0.95, 1.26)
	front.line(pleats, 0.86, calf ? 1.45 : 1.06, p.paper)
	front.fill(eye, 1, p.paper)
	fin.fill(paddle, 1, p.paper)
	fin.fill(paddle, p.dark ? 0.45 : 0.31)
	fin.line(paddle, 1, 1.56)
	fin.line(paddleCuts, 0.81, 1.16)
	const shoulder = `translate(${18 * k}px,${9 * k}px)`
	const back = `translate(${-18 * k}px,${-9 * k}px)`

	let wasBlowing = false
	const phase = calf ? 1.68 : 0
	return (t) => {
		const beat = (calf ? 0.91 : 0.717) * t + phase + 0.42 * Math.sin(t * 0.253)
		const kick = Math.sin(beat)
		const rise = Math.sin(0.337 * t + phase)
		const dy = 5 * rise + 3 * Math.sin(t * 0.101) + (calf ? 6 * Math.cos(t * 0.211) : 0)
		const yaw = -0.19 + 0.114 * Math.cos(0.133 * t + phase) + 0.035 * rise
		body.move(0, dy, yaw)
		front.move(0, dy, yaw)
		const stroke = 0.245 * Math.sin(beat - 1.2) - 0.09 * rise
		fin.c.canvas.style.transform = `translateY(${dy * k}px) rotate(${yaw}rad) ${shoulder} rotate(${stroke}rad) scaleY(${0.91 + 0.145 * rise}) ${back}`
		body.clear()
		const { c, line, fill } = body
		// Hold station in the current. Water peels away aft and fades
		// completely before the next ripple forms beside the flank.
		const flow = t / (calf ? 8.3 : 11.7) + 0.07 * Math.sin(beat * 0.48) + phase
		for (let i = 0; i < wake.length; i++) {
			const f = (flow + i / wake.length) % 1
			c.save()
			c.translate(-39 - 73 * f, 24 - 9 * f + 1.8 * Math.sin(beat + i))
			fill(wake[i], (p.dark ? 0.65 : 0.78) * smooth(f * 5) * smooth((1 - f) * 2))
			c.restore()
		}
		// A wave runs down the stock. The fluke opens broadside on the
		// upstroke, then rolls almost edge-on on its way down.
		const tip = -13 - 15 * kick
		const angle = -0.84 + 0.205 * kick
		const span = 0.94 + 0.055 * kick
		const depth = 0.78 + 0.24 * Math.sin(beat - 0.77)
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rootX = -71 - 4 * depth * sin
		const rootY = tip + 4 * depth * cos
		// Continue the head path all the way to the flukes. The only
		// cross stroke closes the fill at their root and is never inked.
		const upperX = rootX + 6 * span * cos
		const upperY = rootY + 6 * span * sin
		const skin = new Path2D(head)
		skin.bezierCurveTo(-42, 8.5, -62, tip + 24, rootX - 6 * span * cos, rootY - 6 * span * sin)
		const outline = new Path2D(skin)
		skin.lineTo(upperX, upperY)
		outline.moveTo(upperX, upperY)
		const transform = {
			a: span * cos,
			b: span * sin,
			c: -depth * sin,
			d: depth * cos,
			e: -71,
			f: tip,
		}
		for (const path of [skin, outline]) {
			path.bezierCurveTo(-53, tip + 17, -43, -3, -28, -12)
			path.addPath(flukes, transform)
		}
		fill(skin, 1, p.paper)
		fill(skin, tone)
		line(outline, 0.96, 1.32)
		c.save()
		c.translate(-71, tip)
		c.rotate(angle)
		c.scale(span, depth)
		line(scallops, 0.92, 1.11, p.paper)
		c.restore()
		if (blow) {
			const f = (t / 16.71 + 0.134 + 0.056 * Math.sin(t * 0.188)) % 1
			if (wasBlowing) blow.clear()
			wasBlowing = f < 0.45
			if (wasBlowing) {
				blow.move(0, dy, yaw)
				blow.c.save()
				blow.c.translate(23 - 10 * f, -23 - 25 * Math.max(0, f - 0.21))
				blow.c.rotate(-0.09)
				blow.c.scale(0.43 + 1.62 * f, 0.25 + 0.81 * smooth(f / 0.17))
				blow.fill(spray, 0.96 * smooth(f / 0.09) * smooth((0.45 - f) / 0.25))
				blow.c.restore()
			}
		}
	}
}

const fry = new Path2D('M-8-2.6L-5-1Q3-4 8 0Q4 3-5 1L-8 2.5-7 0Z')
function shoal(p: Place): Draw | undefined {
	const { W, top, sky, u, R } = p
	const x = W * 0.252
	const y = top + sky * 0.545
	const k = Math.min(u, W / 617, sky / 225)
	if (k < 0.47) return
	const g = movingPart(p, x, y, k, -91, -53, 182, 107, smooth((k - 0.45) / 0.31))
	const fish = Array.from({ length: 18 }, (_, i) => ({
		f: (i + 0.61 * R(i, 1)) / 18,
		rank: ((i % 3) - 1) * (6 + 8 * R(i, 2)) + 4 * R(i, 8),
		size: 0.48 + 0.48 * R(i, 4),
		phase: R(i, 5) * TAU,
	}))
	return (t) => {
		g.clear()
		g.move(
			53 * Math.sin(0.123 * t) + 14 * Math.sin(0.239 * t),
			10 * Math.sin(0.199 * t),
			-0.16 + 0.24 * Math.cos(0.143 * t),
		)
		const school = new Path2D()
		const leader = new Path2D()
		for (const { f, rank, size, phase } of fish) {
			const bend = 4.3 * f - t * 0.392 + 0.55 * Math.sin(t * 0.148)
			const dx = -78 + f * 156 + 2 * Math.cos(t * 0.58 + phase)
			const dy = rank + 25 * Math.sin(bend) + 3 * Math.sin(t * 0.496 + phase)
			const angle = Math.atan(0.79 * Math.cos(bend)) + 0.13 * Math.sin(t * 1.61 + phase)
			const a = size * Math.cos(angle)
			const b = size * Math.sin(angle)
			const roll = 0.85 + 0.15 * Math.cos(bend + phase)
			const group = f > 0.93 ? leader : school
			group.addPath(fry, { a, b, c: -b * roll, d: a * roll, e: dx, f: dy })
		}
		g.fill(school, 0.74)
		g.fill(leader, 0.86, p.light)
	}
}

function create(p: Place): Draw | undefined {
	const { H, W, B, top } = p
	if (H <= top || W < 64) return
	const k = Math.min(1.17 * p.u, W / 682, B / 249, (H - top) / 292)
	const far = Math.min(1.18 * p.u, W / 842, p.sky / 242)
	const near = Math.min(1.13 * p.u, W / 798, B / 105)
	swells(p, far, near, k)
	headland(p, far)
	ledge(p, near)
	const fish = shoal(p)
	if (k < PAIR) return fish
	const x = W * 0.245
	const y = H - 0.55 * B
	const adult = whale(p, x, y, k, false)
	const young = whale(p, x + 102 * k, y + 72 * k, k * 0.58, true)
	return alternate(adult, (t) => {
		young(t)
		fish?.(t)
	})
}

export default {
	look: 'ink',
	fps: 24,
	still: 0.65,
	seed: 131,
	create,
} satisfies Scene
