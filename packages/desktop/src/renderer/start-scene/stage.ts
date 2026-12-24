/**
 * The one stage every first-screen scene stands on. It owns the canvases, the colours, the quiet
 * place around the words, the clock and every rule about when nothing moves. A scene only draws.
 *
 * `words()` gives every readable or pressable thing on the first screen in pane pixels. The stage
 * rebuilds by itself on a new size, theme or screen density; `hold(true)` while the pane is not the
 * one in front, so its picture stands; `cover(true)` while nothing of it is seen, so nothing is
 * worked on; `reflow()` when the words move inside a pane of the same size; `release()` to stop and
 * leave the picture standing (it goes away with the heading), `destroy()` to take it down.
 */
import { reducedMotion } from '../motion-setting.js'
import { createClock } from './clock.js'
import { clamp, fract, sequence, smooth } from './ink.js'
import { type Span, type Word, measure } from './measure.js'
import type { Draw, GroundPen, Pen, Place, Scene } from './pen.js'

const MAX_DPR = 2
const CELL = 6
/** How faint a `glass` scene's canvases are, and how faint an `ink` scene's marks are. */
const GLASS = { dark: 0.445, light: 0.43 }
const INK = { dark: 0.47, light: 0.55 }

function luminance(value: string): number {
	const probe = document.createElement('canvas')
	probe.width = probe.height = 1
	const ctx = probe.getContext('2d', { willReadFrequently: true })
	if (!ctx) return 0
	ctx.fillStyle = value
	ctx.fillRect(0, 0, 1, 1)
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
	const line = (v: number) =>
		v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
	return 0.2126 * line(r) + 0.7152 * line(g) + 0.0722 * line(b)
}

/** The app's own tokens, mixed for the scenes and resolved by the browser. */
function readColors(host: HTMLElement) {
	const node = document.createElement('i')
	host.append(node)
	const resolve = (value: string) => {
		node.style.color = value
		return getComputedStyle(node).color
	}
	const paper = resolve('var(--background)')
	const dark = luminance(paper) < 0.3
	const colors = {
		dark,
		paper,
		// Ink on white reads heavier than light on dark, so it leans toward the muted grey there.
		ink: resolve(
			dark
				? 'var(--foreground)'
				: 'color-mix(in srgb, var(--foreground) 74%, var(--muted-foreground))',
		),
		light: resolve('color-mix(in srgb, var(--foreground) 34%, var(--primary))'),
		wash: resolve('color-mix(in srgb, var(--muted-foreground) 92%, var(--primary))'),
	}
	node.remove()
	return colors
}

type Colors = ReturnType<typeof readColors>

/**
 * One soft edge round the words for everything that stands still in an `ink` scene. Only the ring
 * round them is painted: the middle is already clipped away, and painting the whole pane costs tens
 * of milliseconds.
 */
function softenRing(pens: Pen[], safe: Place['safe'], width: number, height: number): void {
	const { left, right, upper, lower } = safe
	if (!pens.length || right <= left || lower <= upper) return
	const reach = Math.ceil(clamp(Math.min(width, height) * 0.05, 20, 44))
	const cols = Math.ceil(width / CELL) + 1
	const rows = Math.ceil(height / CELL) + 1
	const mask = document.createElement('canvas')
	mask.width = cols
	mask.height = rows
	const image = new ImageData(cols, rows)
	for (let j = 0; j < rows; j++) {
		for (let i = 0; i < cols; i++) {
			const x = i * CELL
			const y = j * CELL
			const d = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, upper - y, y - lower))
			image.data[(j * cols + i) * 4 + 3] = 255 * (1 - smooth(d / reach))
		}
	}
	mask.getContext('2d')?.putImageData(image, 0, 0)
	const ring = [
		[left - reach, upper - reach, right - left + reach * 2, reach],
		[left - reach, lower, right - left + reach * 2, reach],
		[left - reach, upper, reach, lower - upper],
		[right, upper, reach, lower - upper],
	]
	for (const { c } of pens) {
		c.save()
		c.globalCompositeOperation = 'destination-out'
		c.globalAlpha = 1
		c.imageSmoothingEnabled = true
		for (const [x, y, w, h] of ring) {
			const x0 = Math.max(0, x)
			const y0 = Math.max(0, y)
			const wide = Math.min(width, x + w) - x0
			const high = Math.min(height, y + h) - y0
			if (wide > 0 && high > 0)
				c.drawImage(
					mask,
					x0 / CELL + 0.5,
					y0 / CELL + 0.5,
					wide / CELL,
					high / CELL,
					x0,
					y0,
					wide,
					high,
				)
		}
		c.restore()
	}
}

/**
 * Where the far hills of a `glass` scene rise beside the controls, take their ink away near the
 * lower corners of the words.
 */
function softenBank(
	c: CanvasRenderingContext2D,
	edge: number,
	{ safe, u, B }: Pick<Place, 'safe' | 'u' | 'B'>,
): void {
	const { left: start, right: end, lower } = safe
	const radius = Math.min(52 * u, B * 0.28)
	if (edge >= lower + radius || radius < 1) return
	c.save()
	c.globalCompositeOperation = 'destination-out'
	c.globalAlpha = 1
	function erase(mask: CanvasGradient, x: number, y: number, w: number, h: number) {
		mask.addColorStop(0, 'black')
		mask.addColorStop(0.45, 'rgba(0,0,0,0.48)')
		mask.addColorStop(1, 'transparent')
		c.fillStyle = mask
		c.fillRect(x, y, w, h)
	}
	const bottom = Math.max(lower, edge)
	erase(c.createLinearGradient(0, lower, 0, lower + radius), start, bottom, end - start, radius)
	for (const [x, dir] of [
		[start, -1],
		[end, 1],
	]) {
		erase(c.createRadialGradient(x, lower, 0, x, lower, radius), x, bottom, dir * radius, radius)
		if (edge < lower)
			erase(c.createLinearGradient(x, 0, x + dir * radius, 0), x, edge, dir * radius, lower - edge)
	}
	c.restore()
}

export interface MountOptions {
	/** Start held: the pane is not the one in front, so its picture stands. */
	held?: boolean
	/** Start covered: nothing is drawn until the pane is seen. */
	covered?: boolean
	/** Draw this moment and stand still (pictures and tests). */
	freeze?: number
	/** Where the pane stands among the first screens beside it. */
	span?: () => Span | undefined
}

export function mountScene(
	host: HTMLElement,
	scene: Scene,
	words: () => Word[],
	options: MountOptions = {},
) {
	const root = document.documentElement
	const motion = reducedMotion(window)
	const forced = window.matchMedia('(forced-colors: active)')
	let draw: Draw | undefined
	let env: Place | undefined
	/** The canvases of the standing picture, and where each was made to stand. */
	let layers: { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number }[] = []
	/** The size of the pane the standing picture was made for. */
	let built: { w: number; h: number } | undefined
	let held = options.held ?? false
	let covered = options.covered ?? false
	let offscreen = false
	/** The standing picture, if any, is not the one to show any more. */
	let stale = true
	let resizing: ReturnType<typeof setTimeout> | undefined
	let settling: ReturnType<typeof setTimeout> | undefined
	let paper = ''
	let accent = ''
	let composed = ''
	let density: MediaQueryList | undefined
	let released = false
	let painted = false
	// Where less motion is asked for from the start, the one picture is the scene's own still moment;
	// asked for later, the picture stands as it is.
	const clock = createClock(scene.fps, (t) => draw?.(t), motion?.matches ? scene.still : 0)

	host.setAttribute('aria-hidden', 'true')
	host.inert = true

	const inFront = () => !root.hasAttribute('data-window-inactive')
	const seen = () => !covered && !offscreen && !document.hidden
	const paperKey = (colors: Colors) => [colors.paper, colors.ink].join('|')
	const composedKey = (list: Word[], span: Span | undefined) =>
		[
			...list.map((w) => [w.kind, w.x, w.y, w.w, w.h].map(String).join(',')),
			span ? `${span.width},${span.origin}` : '',
		].join(';')

	function build() {
		const width = host.clientWidth
		const height = host.clientHeight
		draw = undefined
		env = undefined
		built = undefined
		painted = false
		layers = []
		host.style.clipPath = ''
		host.replaceChildren()
		if (!width || !height || forced.matches) return
		const colors = readColors(host)
		paper = paperKey(colors)
		accent = colors.light
		const read = words()
		const span = options.span?.()
		composed = composedKey(read, span)
		const D = Math.min(MAX_DPR, window.devicePixelRatio || 1)
		const m = measure(scene, width, height, read, span)
		// The part of the scene's width that this pane shows.
		const from = m.origin
		const to = m.origin + m.viewWidth
		const glass = scene.look === 'glass'
		const opacity = colors.dark ? GLASS.dark : GLASS.light
		const strength = colors.dark ? INK.dark : INK.light
		const hair = Math.max(1 / D, 0.95 * m.s)
		const R = sequence(scene.seed)
		const fragment = document.createDocumentFragment()
		const still: Pen[] = []
		const finishers: (() => void)[] = []
		const publishers: (() => void)[] = []

		// A canvas over one part of the pane, drawn in pane coordinates, with a pen. Nothing it draws
		// can land in the rectangle of the words or in the top bar.
		function canvasPen(
			x: number,
			y: number,
			w: number,
			h: number,
			alpha: number,
			opaque: boolean,
			once: boolean,
		): Pen {
			// The opaque snow field covers CSS pixels; all fine line work keeps the native resolution.
			const ratio = opaque ? 1 : D
			const x0 = Math.max(from, Math.floor(x))
			const y0 = Math.max(0, Math.floor(y), glass ? Math.ceil(m.top) : 0)
			const wide = Math.max(1, Math.min(to, Math.ceil(x + w)) - x0)
			const high = Math.max(1, Math.min(height, Math.ceil(y + h)) - y0)
			const canvas = document.createElement('canvas')
			canvas.width = Math.ceil(wide * ratio)
			canvas.height = Math.ceil(high * ratio)
			const shade = glass ? (opaque ? 1 : opacity * alpha) : alpha
			const box = { x: x0 - from, y: y0, w: canvas.width / ratio, h: canvas.height / ratio }
			canvas.style.cssText = `position:absolute;display:block;left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px;opacity:${shade}`
			fragment.append(canvas)
			layers.push({ canvas, ...box })
			// A layer painted once keeps no live drawing surface: it is handed over as a finished picture.
			const cache =
				once && typeof OffscreenCanvas !== 'undefined' ? canvas.getContext('bitmaprenderer') : null
			const surface = cache ? new OffscreenCanvas(canvas.width, canvas.height) : canvas
			if (cache && surface instanceof OffscreenCanvas)
				publishers.push(() => cache.transferFromImageBitmap(surface.transferToImageBitmap()))
			const c = surface.getContext('2d', {
				alpha: !opaque,
			}) as CanvasRenderingContext2D | null
			if (!c) throw new Error('No drawing surface.')
			if (opaque) {
				c.fillStyle = colors.paper
				c.fillRect(0, 0, canvas.width, canvas.height)
			}
			c.setTransform(ratio, 0, 0, ratio, -x0 * ratio, -y0 * ratio)
			if (!glass) {
				c.beginPath()
				c.rect(0, m.header, m.W, height)
				c.clip()
			}
			const { left, right, upper, lower } = m.safe
			// Cut the words out, with a pixel of slack even at a fractional zoom.
			if (
				right > left &&
				lower > upper &&
				x0 < right &&
				x0 + wide > left &&
				y0 < lower &&
				y0 + high > upper
			) {
				c.beginPath()
				c.rect(from - 2, -2, m.viewWidth + 4, height + 4)
				c.rect(left - 1, upper - 1, right - left + 2, lower - upper + 2)
				c.clip('evenodd')
			}
			c.fillStyle = c.strokeStyle = colors.ink
			// The paper colour hides what is behind; every other ink of an `ink` scene is laid faint.
			const at = (a: number, col: string) => (glass || col === colors.paper ? a : a * strength)
			const path = (d: Path2D | string) => (typeof d === 'string' ? new Path2D(d) : d)
			const pen: Pen = {
				c,
				line(d, a = 0.65, lw = hair, col = colors.ink) {
					c.strokeStyle = col
					c.lineWidth = lw
					c.globalAlpha = at(a, col)
					c.stroke(path(d))
				},
				fill(d, a = 0.15, col = colors.ink) {
					c.fillStyle = col
					c.globalAlpha = at(a, col)
					c.fill(path(d))
				},
				box(px, py, pw, ph, a = 0.65, col = colors.ink) {
					c.fillStyle = col
					c.globalAlpha = at(a, col)
					c.fillRect(px, py, pw, ph)
				},
				three(px, py, k, a = 1, col = colors.ink) {
					pen.box(px - k, py - 6 * k, 2 * k, 2 * k, a, col)
					pen.box(px - 7 * k, py + 3 * k, 2 * k, 2 * k, a, col)
					pen.box(px + 5 * k, py + 3 * k, 2 * k, 2 * k, a, col)
				},
				clear() {
					c.clearRect(x0, y0, wide + 1, high + 1)
				},
			}
			return pen
		}

		function plate(x: number, y: number, w: number, h: number, alpha = 1): Pen {
			const pen = canvasPen(x, y, w, h, alpha, false, true)
			still.push(pen)
			return pen
		}

		/** The landscape along the bottom, as deep as there is room. */
		function ground(units: number, alpha = 1): GroundPen {
			const edge = height - m.B
			const pen = plate(0, edge, m.W, m.B, alpha)
			const scaled = (d: string) => {
				const result = new Path2D()
				result.addPath(new Path2D(d), {
					a: m.W / 1000,
					d: m.B / units,
					f: edge,
				})
				return result
			}
			// The tips of the far hills run out into the room under the ideas.
			const landscape: GroundPen = {
				...pen,
				path: scaled,
				etch: (d, a, lw, col) => pen.line(scaled(d), a, lw, col),
				tint: (d, a, col) => pen.fill(scaled(d), a, col),
				ease: Math.min(m.B * 0.2, 47),
				edge,
			}
			if (glass)
				finishers.push(() => {
					if (landscape.ease <= 1) return
					soften(landscape)
					softenBank(pen.c, edge, { safe: m.safe, u: m.u, B: m.B })
				})
			return landscape
		}

		// Only marks lose ink; no colour ramp is laid over the paper.
		function soften({ c, ease, edge }: GroundPen) {
			if (ease <= 1) return
			c.save()
			c.globalCompositeOperation = 'destination-out'
			c.globalAlpha = 1
			const mask = c.createLinearGradient(0, edge, 0, edge + ease)
			mask.addColorStop(0, 'black')
			mask.addColorStop(0.52, 'rgba(0,0,0,0.31)')
			mask.addColorStop(1, 'transparent')
			c.fillStyle = mask
			c.fillRect(0, edge - 1, m.W, ease + 2)
			c.restore()
		}

		env = {
			...m,
			D,
			hair,
			dark: colors.dark,
			paper: colors.paper,
			ink: colors.ink,
			light: colors.light,
			wash: colors.wash,
			opacity,
			R,
			X: (i) => fract(0.618033989 * (i + 1) + 0.13 * scene.seed + 0.037 * R(i, 0)),
			inView: (x, w) => x < to && x + w > from,
			layer: (x, y, w, h, alpha = 1, opaque = false) => canvasPen(x, y, w, h, alpha, opaque, false),
			plate,
			ground,
			soften,
		}
		draw = scene.create(env)
		for (const finish of finishers) finish()
		if (!glass) softenRing(still, m.safe, width, height)
		for (const publish of publishers) publish()
		host.append(fragment)
		built = { w: width, h: height }
	}

	function compose() {
		stale = false
		try {
			build()
		} catch {
			// No memory for the surfaces: the screen stays empty until something changes its size.
			draw = undefined
			env = undefined
			layers = []
			host.replaceChildren()
		}
	}

	// Stop the clock, then start it again only if something may move. A picture that is seen is made
	// and painted once even while nothing may; one that is not seen waits.
	function update() {
		clock.stop()
		if (released || !seen()) return
		if (stale) compose()
		if (!draw) return
		if (!painted) {
			painted = true
			draw(options.freeze ?? clock.time())
		}
		if (!held && inFront() && options.freeze === undefined && !motion?.matches) clock.start()
	}

	function cancel() {
		clearTimeout(resizing)
		clearTimeout(settling)
		resizing = undefined
		settling = undefined
	}
	function rebuild() {
		cancel()
		if (released) return
		stale = true
		update()
	}
	// Until the new picture is there, the standing one is stretched to the pane.
	function fit() {
		if (!built) return
		const sx = host.clientWidth / built.w
		const sy = host.clientHeight / built.h
		for (const { canvas, x, y, w, h } of layers)
			Object.assign(canvas.style, {
				left: `${x * sx}px`,
				top: `${y * sy}px`,
				width: `${w * sx}px`,
				height: `${h * sy}px`,
			})
	}
	// Cut the new place of the words, and the top bar, out of the picture that stands. It costs
	// nothing, so it happens with every change, ahead of the new picture.
	function uncover() {
		// Tight to the words: the straight edge of this cut shows only where a mark would have run
		// into them.
		const column = words().filter((r) => r.kind !== 'title' && r.w > 0 && r.h > 0)
		if (!column.length) return
		const left = Math.min(...column.map((r) => r.x))
		const right = Math.max(...column.map((r) => r.x + r.w))
		const upper = Math.min(...column.map((r) => r.y))
		const lower = Math.max(...column.map((r) => r.y + r.h))
		const bar = env?.header ?? 0
		host.style.clipPath = `polygon(evenodd, 0 ${bar}px, 100% ${bar}px, 100% 100%, 0 100%, 0 ${bar}px, ${left}px ${upper}px, ${right}px ${upper}px, ${right}px ${lower}px, ${left}px ${lower}px, ${left}px ${upper}px)`
	}
	function reflow() {
		if (released || composedKey(words(), options.span?.()) === composed) return
		uncover()
		// A new size is already on its way, and takes the words as they are then.
		if (resizing !== undefined) return
		clearTimeout(settling)
		settling = setTimeout(rebuild, 500)
	}

	const sizes = new ResizeObserver(() => {
		const width = host.clientWidth
		const height = host.clientHeight
		// Nothing of it is laid out: the picture waits as it is.
		if (!width || !height) return
		if (built?.w === width && built.h === height) {
			// Back at the size the picture was made for.
			if (resizing === undefined) return
			clearTimeout(resizing)
			resizing = undefined
			fit()
			host.style.clipPath = ''
			return reflow()
		}
		fit()
		uncover()
		// Not put off by the next step of a drag: a new picture every so often until the size rests.
		resizing ??= setTimeout(rebuild, 150)
	})
	const looks = new MutationObserver((changes) => {
		// A new theme needs a new picture, in front or not: the old one stands on the old paper. Only
		// the accent waits, as losing the front greys it.
		if (built && !stale && changes.some((c) => c.attributeName !== 'data-motion')) {
			const colors = readColors(host)
			if (paperKey(colors) !== paper || (inFront() && colors.light !== accent)) return rebuild()
		}
		update()
	})
	looks.observe(root, {
		attributes: true,
		attributeFilter: ['class', 'style', 'data-motion', 'data-window-inactive'],
	})
	// A workspace wider than its window scrolls a pane out of sight.
	const sight =
		typeof IntersectionObserver === 'undefined'
			? undefined
			: new IntersectionObserver((entries) => {
					offscreen = entries.at(-1)?.isIntersecting === false
					update()
				})
	function screenChanged() {
		density?.removeEventListener('change', screenChanged)
		density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
		density.addEventListener('change', screenChanged)
		if (built) rebuild()
	}
	screenChanged()
	document.addEventListener('visibilitychange', update)
	motion?.addEventListener('change', update)
	forced.addEventListener('change', rebuild)
	update()
	sizes.observe(host)
	sight?.observe(host)

	function release() {
		released = true
		clock.stop()
		cancel()
		sizes.disconnect()
		sight?.disconnect()
		looks.disconnect()
		density?.removeEventListener('change', screenChanged)
		document.removeEventListener('visibilitychange', update)
		motion?.removeEventListener('change', update)
		forced.removeEventListener('change', rebuild)
	}

	return {
		/** Another pane is the one in front: the picture stands. */
		hold(value: boolean) {
			if (held === value) return
			held = value
			update()
		},
		/** Settings or a side pane cover the screen: nothing is worked on until it is seen. */
		cover(value: boolean) {
			if (covered === value) return
			covered = value
			update()
		},
		/** The words moved without the pane changing size: a grown draft, a notice. */
		reflow,
		running: clock.running,
		env: () => env,
		canvases: () => layers.map((layer) => layer.canvas),
		release,
		destroy() {
			release()
			host.replaceChildren()
		},
	}
}
