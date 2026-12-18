import { ipcRenderer } from 'electron'

let last: { x: number; y: number } | undefined
let arrival = 0
let hide: ReturnType<typeof setTimeout> | undefined
let approach = 0

const ENTRY_MS = 110
const ENTRY_OFFSET = 30

function entryPoint(x: number, y: number, width: number, height: number) {
	let dx = width / 2 - x
	let dy = height / 2 - y
	let length = Math.hypot(dx, dy)
	const centered = length < 1
	if (centered) {
		dx = -1
		dy = -1
		length = Math.SQRT2
	}
	const distance = centered ? ENTRY_OFFSET : Math.min(ENTRY_OFFSET, Math.max(0, length - 1))
	return {
		x: Math.max(0, Math.min(width - 1, x + (dx / length) * distance)),
		y: Math.max(0, Math.min(height - 1, y + (dy / length) * distance)),
	}
}

let latestPreview: string | undefined

function showPointer(x: number, y: number, kind: string) {
	const pointer = document.getElementById('pointer')
	const mark = document.getElementById('mark')
	const arrow = document.getElementById('arrow')
	const ring = document.getElementById('ripple')
	if (!pointer || !mark || !arrow || !ring) return 0

	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
	const now = performance.now()
	const first = !last
	const delta = last ? Math.hypot(x - last.x, y - last.y) : 0
	let travel = 0
	if (first || delta > 0) {
		travel = reduced ? 0 : first ? ENTRY_MS : delta < 3 ? 0 : Math.min(180, 55 + delta * 0.17)
		const flipX = x > innerWidth - 34 ? -1 : 1
		const flipY = y > innerHeight - 34 ? -1 : 1
		arrival = now + travel
		last = { x, y }
		pointer.style.setProperty('--travel', `${travel}ms`)
		const move = ++approach
		if (first && travel > 0) {
			const from = entryPoint(x, y, innerWidth, innerHeight)
			pointer.style.transform = `translate3d(${from.x}px,${from.y}px,0)`
			requestAnimationFrame(() => {
				if (move === approach) pointer.style.transform = `translate3d(${x}px,${y}px,0)`
			})
		} else pointer.style.transform = `translate3d(${x}px,${y}px,0)`
		mark.style.transform = `scale(${flipX},${flipY})`
		for (const animation of ring.getAnimations()) animation.cancel()
	}
	pointer.classList.add('visible')
	if (first && !reduced) {
		arrow.animate(
			[
				{ transform: 'scale(.72)' },
				{ transform: 'scale(1.07)', offset: 0.64 },
				{ transform: 'scale(1)' },
			],
			{ duration: 220, easing: 'ease-out' },
		)
	}
	if (kind === 'click' || kind === 'control') {
		for (const animation of ring.getAnimations()) animation.cancel()
		ring.animate(
			[
				{ opacity: 0.95, transform: reduced ? 'none' : 'scale(.55)' },
				{ opacity: 0, transform: reduced ? 'none' : 'scale(2.15)' },
			],
			{
				delay: reduced ? 0 : Math.max(0, arrival - now),
				duration: reduced ? 220 : 430,
				easing: 'ease-out',
			},
		)
	}
	return travel
}

function acknowledgePreview(nonce: string, x: number, y: number) {
	const pointer = document.getElementById('pointer')
	if (!pointer || latestPreview !== nonce) return
	const rect = pointer.getBoundingClientRect()
	const opacity = Number.parseFloat(getComputedStyle(pointer).opacity)
	const painted =
		pointer.classList.contains('visible') &&
		opacity >= 0.99 &&
		Math.abs(rect.left - x) <= 1 &&
		Math.abs(rect.top - y) <= 1
	ipcRenderer.send('control-pointer-preview-painted', nonce, painted)
}

ipcRenderer.on('control-pointer', (_event, x: number, y: number, kind: string) => {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return
	if (!['move', 'click', 'drag', 'scroll', 'control'].includes(kind)) return
	latestPreview = undefined
	showPointer(x, y, kind)
	clearTimeout(hide)
	hide = setTimeout(() => {
		approach++
		document.getElementById('pointer')?.classList.remove('visible')
		last = undefined
	}, 2750)
})

ipcRenderer.on('control-pointer-preview', (_event, nonce: unknown, x: number, y: number) => {
	if (typeof nonce !== 'string' || !nonce || !Number.isFinite(x) || !Number.isFinite(y)) return
	latestPreview = nonce
	const travel = showPointer(x, y, 'move')
	if (travel <= 0) {
		requestAnimationFrame(() => requestAnimationFrame(() => acknowledgePreview(nonce, x, y)))
		return
	}
	setTimeout(() => {
		requestAnimationFrame(() => requestAnimationFrame(() => acknowledgePreview(nonce, x, y)))
	}, travel)
})
