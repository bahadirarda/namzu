import { ipcRenderer } from 'electron'

let last: { x: number; y: number } | undefined
let arrival = 0
let hide: ReturnType<typeof setTimeout> | undefined

ipcRenderer.on('control-pointer', (_event, x: number, y: number, kind: string) => {
	if (!Number.isFinite(x) || !Number.isFinite(y)) return
	if (!['move', 'click', 'drag', 'scroll', 'control'].includes(kind)) return
	const pointer = document.getElementById('pointer')
	const mark = document.getElementById('mark')
	const arrow = document.getElementById('arrow')
	const ring = document.getElementById('ripple')
	if (!pointer || !mark || !arrow || !ring) return

	const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
	const now = performance.now()
	const first = !last
	const delta = last ? Math.hypot(x - last.x, y - last.y) : 0
	if (first || delta > 0) {
		const travel = reduced || delta < 3 ? 0 : Math.min(180, 55 + delta * 0.17)
		const flipX = x > innerWidth - 34 ? -1 : 1
		const flipY = y > innerHeight - 34 ? -1 : 1
		arrival = now + travel
		last = { x, y }
		pointer.style.setProperty('--travel', `${travel}ms`)
		pointer.style.transform = `translate3d(${x}px,${y}px,0)`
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
	clearTimeout(hide)
	hide = setTimeout(() => {
		pointer.classList.remove('visible')
		last = undefined
	}, 2750)
})
