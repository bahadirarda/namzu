import { ipcRenderer } from 'electron'

let last: { x: number; y: number } | undefined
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
	const delta = last ? Math.hypot(x - last.x, y - last.y) : 0
	const travel = reduced || delta < 3 ? 0 : Math.min(165, 45 + delta * 0.16)
	const flipX = x > innerWidth - 22 ? -1 : 1
	const flipY = y > innerHeight - 22 ? -1 : 1
	const lean = last ? Math.sign(x - last.x) * flipX * flipY * 10 : 0
	last = { x, y }
	clearTimeout(hide)
	pointer.style.setProperty('--travel', `${travel}ms`)
	pointer.style.transform = `translate3d(${x}px,${y}px,0)`
	mark.style.transform = `scale(${flipX},${flipY})`
	pointer.classList.add('visible')
	for (const animation of [...arrow.getAnimations(), ...ring.getAnimations()]) animation.cancel()

	const press = kind === 'click' || kind === 'control'
	if (!reduced) {
		arrow.animate(
			[
				{ transform: `rotate(${lean}deg) scale(${delta ? 1 : 0.8})` },
				{ transform: `rotate(0deg) scale(${press ? 0.83 : 1.03})`, offset: 0.5 },
				{ transform: 'rotate(0deg) scale(1)' },
			],
			{ duration: 180 + travel, easing: 'ease-out' },
		)
	}
	if (press) {
		ring.animate(
			[
				{ opacity: 0.85, transform: reduced ? 'none' : 'scale(0.4)' },
				{ opacity: 0, transform: reduced ? 'none' : 'scale(2.1)' },
			],
			{ delay: travel, duration: reduced ? 170 : 380, easing: 'ease-out' },
		)
	}
	hide = setTimeout(() => {
		pointer.classList.remove('visible')
		last = undefined
	}, 2050)
})
