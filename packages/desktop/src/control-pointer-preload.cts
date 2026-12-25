import { ipcRenderer } from 'electron'

let last: { x: number; y: number } | undefined
let arrival = 0
let hide: ReturnType<typeof setTimeout> | undefined
let glide: Animation | undefined

const ENTRY_MS = 180
const ENTRY_OFFSET = 120

function entryPoint(x: number, y: number, width: number, height: number) {
	let dx = width / 2 - x
	let dy = height / 2 - y
	let length = Math.hypot(dx, dy)
	const centered = length < ENTRY_OFFSET
	if (centered) {
		dx = -1
		dy = -1
		length = Math.SQRT2
	}
	return {
		x: Math.max(0, Math.min(width - 1, x + (dx / length) * ENTRY_OFFSET)),
		y: Math.max(0, Math.min(height - 1, y + (dy / length) * ENTRY_OFFSET)),
	}
}

let latestPreview: string | undefined

/** `ms` is how long a live move takes, and `stays` keeps the pointer in view while the live session
 * controls the screen. Without them the pointer keeps its own pace and fades. */
function showPointer(x: number, y: number, kind: string, ms?: number, stays = false) {
	const pointer = document.getElementById('pointer')
	const mark = document.getElementById('mark')
	const arrow = document.getElementById('arrow')
	const ring = document.getElementById('ripple')
	if (!pointer || !mark || !arrow || !ring) return 0

	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
	const now = performance.now()
	const first = !last
	const delta = last ? Math.hypot(x - last.x, y - last.y) : 0
	// A live aim can already be moving to the same coordinates when the
	// verified target arrives. Its receipt must wait for the rest of that glide.
	let travel = reduced ? 0 : Math.max(0, arrival - now)
	if (first || delta > 0) {
		travel = reduced
			? 0
			: first
				? ENTRY_MS
				: (ms ?? (delta < 3 ? 0 : Math.min(320, 125 + delta * 0.16)))
		const flipX = x > innerWidth - 22 ? -1 : 1
		const flipY = y > innerHeight - 22 ? -1 : 1
		arrival = now + travel
		last = { x, y }
		// An explicit start survives a cold renderer coalescing the first two
		// style updates. Retarget from the actual in-flight position.
		const from = first ? entryPoint(x, y, innerWidth, innerHeight) : pointer.getBoundingClientRect()
		glide?.cancel()
		const end = `translate3d(${x}px,${y}px,0)`
		pointer.style.transform = end
		if (travel > 0)
			glide = pointer.animate(
				[{ transform: `translate3d(${from.x}px,${from.y}px,0)` }, { transform: end }],
				{
					duration: travel,
					// A drag moves as its input does, easing in and out alike.
					easing: pointer.classList.contains('pressed')
						? 'cubic-bezier(.333,0,.667,1)'
						: 'cubic-bezier(.35,.15,.25,1)',
				},
			)
		mark.style.transform = `scale(${flipX},${flipY})`
		// Lean the rounded tip into a glide, keeping the action point stationary.
		for (const animation of arrow.getAnimations()) animation.cancel()
		if (travel > 0) {
			const tilt = Math.max(-13, Math.min(13, (x - from.x - (y - from.y)) / 12)) * flipX * flipY
			arrow.animate(
				[
					{ transform: `rotate(${tilt}deg) scale(${first ? 0.8 : 1})` },
					{ transform: `rotate(${-tilt * 0.18}deg) scale(1.04)`, offset: 0.74 },
					{ transform: 'rotate(0deg) scale(1)' },
				],
				{ duration: travel, easing: 'ease-out' },
			)
		}
		for (const animation of ring.getAnimations()) animation.cancel()
	}
	pointer.classList.add('visible')
	if (kind === 'click' || kind === 'control') {
		for (const animation of ring.getAnimations()) animation.cancel()
		const delay = reduced ? 0 : Math.max(0, arrival - now)
		// A pointer already seen pressed only comes back up.
		const held = pointer.classList.contains('pressed')
		if (held) pointer.classList.remove('pressed')
		if (!reduced)
			arrow.animate(
				[
					{ transform: held ? 'scale(.84)' : 'scale(1)' },
					{ transform: 'scale(.84)', offset: 0.26 },
					{ transform: 'scale(1.05)', offset: 0.72 },
					{ transform: 'scale(1)' },
				],
				{ delay, duration: 200, easing: 'ease-out' },
			)
		ring.animate(
			[
				{ opacity: 0.8, transform: reduced ? 'none' : 'scale(.5)' },
				{ opacity: 0, transform: reduced ? 'none' : 'scale(1.55)' },
			],
			{
				delay,
				duration: reduced ? 220 : 430,
				easing: 'ease-out',
			},
		)
	}
	clearTimeout(hide)
	if (stays) return travel
	hide = setTimeout(() => {
		latestPreview = undefined
		pointer.classList.remove('visible')
		// Only a delivered live click can keep the renderer after it fades.
		if (kind !== 'click' && kind !== 'control') last = undefined
	}, 2750)
	return travel
}

function acknowledgePreview(nonce: string, x: number, y: number, arrived = false) {
	if (latestPreview !== nonce) return
	const pointer = document.getElementById('pointer')
	const arrow = document.getElementById('arrow')
	if (!pointer || !arrow) return ipcRenderer.send('control-pointer-preview-painted', nonce, false)
	const rect = pointer.getBoundingClientRect()
	const glyph = arrow.getBoundingClientRect()
	const opacity = Number.parseFloat(getComputedStyle(pointer).opacity)
	const painted =
		document.visibilityState === 'visible' &&
		pointer.classList.contains('visible') &&
		glide?.playState !== 'running' &&
		opacity >= 0.99 &&
		glyph.width > 0 &&
		glyph.height > 0 &&
		glyph.right > 0 &&
		glyph.bottom > 0 &&
		glyph.left < innerWidth &&
		glyph.top < innerHeight &&
		Math.abs(rect.left - x) <= 1 &&
		Math.abs(rect.top - y) <= 1
	// The animation clock can start a frame after IPC. Allow a full frame
	// at the target before replying. Main bounds the entire preview lifetime.
	if (painted && arrived) ipcRenderer.send('control-pointer-preview-painted', nonce, true)
	else requestAnimationFrame(() => acknowledgePreview(nonce, x, y, painted))
}

ipcRenderer.on(
	'control-pointer',
	(_event, x: number, y: number, kind: string, ms?: unknown, stays?: unknown) => {
		if (!Number.isFinite(x) || !Number.isFinite(y)) return
		if (!['move', 'click', 'drag', 'scroll', 'control'].includes(kind)) return
		latestPreview = undefined
		const paced = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : undefined
		showPointer(x, y, kind, paced, stays === true)
	},
)

ipcRenderer.on('control-pointer-pressed', (_event, down: unknown) => {
	document.getElementById('pointer')?.classList.toggle('pressed', down === true)
})

ipcRenderer.on('control-pointer-angle', (_event, degrees: unknown) => {
	const mark = document.getElementById('mark')
	if (mark && typeof degrees === 'number' && Number.isFinite(degrees))
		mark.style.rotate = `${degrees}deg`
})

ipcRenderer.on(
	'control-pointer-preview',
	(_event, nonce: unknown, x: number, y: number, stays?: unknown) => {
		if (typeof nonce !== 'string' || !nonce || !Number.isFinite(x) || !Number.isFinite(y)) return
		latestPreview = nonce
		const travel = showPointer(x, y, 'move', undefined, stays === true)
		const check = () => requestAnimationFrame(() => acknowledgePreview(nonce, x, y))
		if (travel > 0) setTimeout(check, travel)
		else check()
	},
)
