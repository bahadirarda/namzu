/** Where a scene may stand: its measures, from the pane's size and the words on the first screen. */
import { clamp, smooth } from './ink.js'
import type { Measures, Scene } from './pen.js'

/** One readable or pressable thing on the first screen, in pane pixels. */
export interface Word {
	/** `title`: the top bar and banners under it; the art starts below the lowest of them. */
	kind: 'title' | 'heading' | 'dock' | 'ideas' | 'note'
	x: number
	y: number
	w: number
	h: number
	/** `dock`: the height under the box, where its row is. */
	row?: number
	/** `ideas`: the size of each, and the gaps between them. */
	ideas?: IdeaSizes
	/** `ideas`: the same of the first screens beside this one, so their grounds meet. */
	beside?: IdeaSizes[]
}

export interface IdeaSizes {
	widths: number[]
	height: number
	columnGap: number
	rowGap: number
}

/** The first screens standing side by side: the width of all of them and where this one begins. */
export interface Span {
	width: number
	origin: number
}

export function measure(
	scene: Pick<Scene, 'look' | 'sideLift'>,
	width: number,
	height: number,
	words: Word[],
	span?: Span,
): Measures {
	const glass = scene.look === 'glass'
	// Side by side, a `glass` scene is one picture across the row and each pane a window onto it.
	const whole = glass ? Math.max(width, span?.width ?? width) : width
	const origin = whole > width ? (span?.origin ?? 0) : 0
	const header = Math.max(36, ...words.filter((r) => r.kind === 'title').map((r) => r.y + r.h))
	const column = words.filter((r) => r.kind !== 'title' && r.w > 0 && r.h > 0)
	const px = clamp(width * 0.029, 12, 50)
	const py = clamp((height - 340) * 0.059, 8, 56)
	// A short pane, where the ideas step out.
	const compact = smooth((420 - height) / 60)
	let left = width
	let right = 0
	let upper = height
	let lower = 0
	let reserve = 0
	for (const word of column) {
		left = Math.min(left, word.x - px)
		right = Math.max(right, word.x + word.w + px)
		upper = Math.min(upper, word.y - py)
		let bottom = word.y + word.h
		// `glass` scenes hold room for a row or ideas about to wrap, so the ground does not move
		// under them.
		if (glass && word.kind === 'dock' && word.row !== undefined) {
			const pad = 32 * smooth(1 - (word.w - 360) / 52) + 2 * smooth((300 - width) / 60)
			reserve = Math.max(0, 44 + pad - word.row)
			bottom += reserve
		}
		if (glass && word.kind === 'ideas' && word.ideas) {
			let tall = width < 300 ? 112 : 0
			// Project ideas wrap a little earlier than the others: side by side, both sides take the
			// longer set.
			for (const { widths, height: one, columnGap, rowGap } of [
				word.ideas,
				...(word.beside ?? []),
			]) {
				if (width < 300 || !widths.length) continue
				const sum = widths.reduce((total, w) => total + w + columnGap, -columnGap)
				const pair = sum - Math.max(widths[0], widths[widths.length - 1]) - columnGap
				const line = one + rowGap
				const extra = smooth(1 - (word.w - sum) / 42) + smooth(1 - (word.w - pair) / 32)
				tall = Math.max(tall, one + line * extra)
			}
			const laid = Math.max(bottom, word.y + tall) + reserve
			const approach = 54 + 68 * smooth((width - 183) / 54)
			const fits = smooth(1 + (height - laid) / approach)
			const floor = lower - py
			const real = bottom
			bottom = floor + (laid - floor) * (1 - compact) * fits
			if (real <= height)
				bottom = Math.max(bottom, lower - py + (real - lower + py) * (1 - compact))
		}
		lower = Math.max(lower, bottom + py)
	}
	if (!column.length) {
		left = right = width / 2
		upper = lower = height / 2
	}
	if (glass) upper = Math.min(upper, height / 2 - 112 - py + 16 * compact)
	const top = header + (glass ? 16 : 8)
	const u = clamp(Math.sqrt(Math.min(whole / 1000, height / 900)), 0.65, 1.3)
	// On a letterbox-shaped pane the sides have their own headroom.
	const wide = glass
		? smooth((Math.min(left, width - right) / width - 0.19) / 0.118) *
			smooth((width / height - 1.85) / 2.5)
		: 0
	const clearance = smooth((left - whole * 0.255) / (112 * u))
	const sky = Math.max(0, upper - top, wide * height * 0.3 * clearance)
	const lift = 1 + wide * (scene.sideLift ?? 0)
	const B = Math.max(
		0,
		Math.min(height * 0.29 * lift, whole * 0.46, 384, (height - lower) * 0.975 * lift),
	)
	const feather = {
		side: clamp(width * 0.079, 24, 132),
		sky: clamp(sky * 0.39, 8, 136),
		bank: clamp((height - lower) * 0.28, 10, 90),
	}
	function fade(x: number, y: number, r = 0) {
		const dx = Math.max(0, origin + left - x - r, x - origin - right - r)
		const dy = Math.max(0, upper - y - r, y - lower - r)
		const shoulder = clamp(Math.abs((x - origin) / width - 0.5) * 2)
		const fy = (y < upper ? feather.sky : feather.bank) * (1.3 - 0.65 * shoulder)
		return (
			smooth(Math.hypot(dx / feather.side, dy / fy)) *
			smooth((y - top - r) / Math.min(feather.sky, 28))
		)
	}
	return {
		W: whole,
		H: height,
		origin,
		viewWidth: width,
		u,
		s: Math.min(u, B / 126),
		B,
		top,
		sky,
		detail: smooth((B - 53) / 96),
		header,
		safe: { left: origin + left, right: origin + right, upper, lower },
		fade,
	}
}
