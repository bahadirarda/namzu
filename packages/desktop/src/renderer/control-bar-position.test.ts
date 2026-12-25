import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { watchControlBarPosition } from './control-bar-position.js'

afterEach(() => vi.unstubAllGlobals())

it('places the two controls flush against a non-interactive black camera strip', () => {
	const css = readFileSync(new URL('./control-bar.css', import.meta.url), 'utf8')
	expect(css).toMatch(
		/\[data-notch="true"\]::before \{[^}]*grid-column: 2[^}]*background: #000[^}]*pointer-events: none/u,
	)
	expect(css).toMatch(
		/\[data-notch="true"\] \.control-primary \{[^}]*grid-column: 1[^}]*justify-self: end[^}]*border-radius: 0 0 0 var\(--radius-panel\)/u,
	)
	expect(css).toMatch(
		/\[data-notch="true"\] \.control-actions \{[^}]*grid-column: 3[^}]*justify-self: start[^}]*border-radius: 0 0 var\(--radius-panel\) 0/u,
	)
})

class Target {
	focus = vi.fn()
	constructor(
		private readonly selectors: string[],
		readonly value = '',
	) {}
	closest(selector: string) {
		return selector.split(', ').some((token) => this.selectors.includes(token)) ? this : null
	}
}

function surface(
	name: string,
	left: number,
	top: number,
	width: number,
	height: number,
	radius: string,
) {
	return {
		name,
		style: {
			visibility: 'visible',
			opacity: '1',
			borderTopLeftRadius: radius,
			borderBottomLeftRadius: radius,
		},
		matches: (selector: string) => selector === name,
		getBoundingClientRect: () => ({
			left,
			top,
			width,
			height,
			right: left + width,
			bottom: top + height,
		}),
	}
}

function setup(split = false) {
	const api = { hitRegions: vi.fn(), dragStart: vi.fn(), dragEnd: vi.fn(), pointerHeld: vi.fn() }
	const pill = surface('.control-pill', 110, 0, 240, 36, '999px')
	pill.style.borderTopLeftRadius = '0px'
	const close = surface('.control-close', 96, 0, 22, 22, '50%')
	const mark = surface('.control-mark', 200, 0, 56, 56, '0px')
	const card = surface('.control-note', 20, 31, 100, 70, '10px')
	const hidden = surface('.mac-helper', 0, 0, 0, 0, '0px')
	const leftWing = surface('.control-primary', 0, 0, split ? 158 : 0, 38, '0px')
	const rightWing = surface('.control-actions', 379, 0, split ? 158 : 0, 38, '0px')
	const notes = {
		...surface('.control-notes', 14, 36, 432, 100, '0px'),
		contains: (item: unknown) => item === card,
		clientHeight: 100,
		scrollHeight: split ? 100 : 140,
		offsetWidth: 432,
		clientWidth: 426,
	}
	const bar = Object.assign(new EventTarget(), {
		dataset: { dragging: undefined as string | undefined },
		setPointerCapture: vi.fn(),
		hasPointerCapture: () => true,
		releasePointerCapture: vi.fn(),
		querySelector: () => notes,
		querySelectorAll: (selector: string) =>
			(split
				? [leftWing, rightWing, hidden, notes]
				: [pill, close, mark, card, hidden, notes]
			).filter((item) => selector.includes(item.name)),
	})
	class Observer {
		observe() {}
		disconnect() {}
	}
	let frame: () => void
	vi.stubGlobal('Element', Target)
	vi.stubGlobal('ResizeObserver', Observer)
	vi.stubGlobal('MutationObserver', Observer)
	vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
		frame = fn
		return 1
	})
	vi.stubGlobal('cancelAnimationFrame', vi.fn())
	vi.stubGlobal('window', new EventTarget())
	vi.stubGlobal('document', new EventTarget())
	vi.stubGlobal('innerWidth', split ? 537 : 460)
	vi.stubGlobal('innerHeight', 180)
	vi.stubGlobal('getComputedStyle', (item: typeof pill) => item.style)
	const stop = watchControlBarPosition(bar as unknown as HTMLElement, api)
	const pointer = (type: string, target: Target, id = 9) => {
		const event = Object.assign(new Event(type, { cancelable: true }), {
			pointerId: id,
			button: 0,
			isPrimary: true,
		})
		Object.defineProperty(event, 'target', { value: target })
		const receiver = type === 'pointerdown' || type === 'lostpointercapture' ? bar : window
		receiver.dispatchEvent(event)
		return event
	}
	return { bar, api, stop, pointer, card, close, flush: () => frame() }
}

it('leaves the physical notch gap out of the reported hit regions', () => {
	const { api, stop } = setup(true)
	const regions = api.hitRegions.mock.calls[0]?.[0] as { x: number; y: number; width: number }[]
	expect(regions.filter((region) => region.y < 38)).toEqual([
		{ x: 0, y: 0, width: 158, height: 38, radius: 0 },
		{ x: 379, y: 0, width: 158, height: 38, radius: 0 },
	])
	stop()
})

it('reports only painted surfaces, with a square dock edge and clipped, scrollable notes', () => {
	const { api, bar, card, flush, stop } = setup()
	expect(api.hitRegions).toHaveBeenCalledWith([
		{ x: 110, y: 0, width: 240, height: 36, radius: 18 },
		{ x: 110, y: 0, width: 240, height: 18, radius: 0 },
		{ x: 96, y: 0, width: 22, height: 22, radius: 11 },
		{ x: 200, y: 0, width: 56, height: 56, radius: 28 },
		{ x: 20, y: 36, width: 100, height: 65, radius: 10 },
		{ x: 20, y: 36, width: 100, height: 10, radius: 0 },
		{ x: 440, y: 36, width: 6, height: 100, radius: 0 },
	])
	bar.dispatchEvent(new Event('scroll'))
	flush()
	expect(api.hitRegions).toHaveBeenCalledOnce()
	card.style.visibility = 'hidden'
	bar.dispatchEvent(new Event('scroll'))
	flush()
	expect(api.hitRegions.mock.calls[1]?.[0]).toHaveLength(5)
	stop()
})

it.each(['.control-mark', '.control-pill', 'textarea', '.control-status'])(
	'drags the %s and ends capture exactly once',
	(selector) => {
		const { api, pointer, bar, stop } = setup()
		const target = new Target(
			selector === '.control-mark' ? [selector] : ['.control-pill', selector],
		)
		expect(pointer('pointerdown', target).defaultPrevented).toBe(true)
		expect(bar.dataset.dragging).toBe('true')
		expect(api.dragStart).toHaveBeenCalledOnce()
		expect(api.pointerHeld).not.toHaveBeenCalled()
		if (selector === 'textarea') expect(target.focus).toHaveBeenCalledOnce()
		pointer('pointerup', target, 10)
		expect(api.dragEnd).not.toHaveBeenCalled()
		pointer('lostpointercapture', target)
		pointer('pointerup', target)
		expect(api.dragEnd).toHaveBeenCalledOnce()
		expect(bar.dataset.dragging).toBeUndefined()
		stop()
	},
)

it.each([
	['typed text', new Target(['textarea', '.control-pill'], 'draft')],
	['button icon', new Target(['button', '.control-pill'])],
	['status selection', new Target(['select', '.control-pill'])],
	['reply', new Target(['.control-note'])],
	['native file drag', new Target(['button', '[draggable="true"]'])],
] as const)('preserves native %s gestures even across transparent gaps', (_name, target) => {
	const { api, pointer, bar, stop } = setup()
	expect(pointer('pointerdown', target).defaultPrevented).toBe(false)
	expect(bar.setPointerCapture).not.toHaveBeenCalled()
	expect(api.dragStart).not.toHaveBeenCalled()
	pointer('pointercancel', target)
	expect(api.pointerHeld.mock.calls).toEqual([[true], [false]])
	stop()
})

it('releases an interrupted gesture on blur or teardown and removes listeners', () => {
	const { api, pointer, stop } = setup()
	const target = new Target(['.control-pill'])
	pointer('pointerdown', target)
	window.dispatchEvent(new Event('blur'))
	expect(api.dragEnd).toHaveBeenCalledOnce()
	pointer('pointerdown', target)
	stop()
	pointer('pointerdown', target)
	expect(api.dragStart).toHaveBeenCalledTimes(2)
	expect(api.dragEnd).toHaveBeenCalledTimes(2)
})

it('keeps an invisible close button out of the mouse path until the bar is hovered or focused', () => {
	const { api, bar, close, flush, stop } = setup()
	for (const [event, opacity] of [
		['pointerout', '0'],
		['pointerover', '1'],
		['pointerout', '0'],
		['focusin', '1'],
		['focusout', '0'],
	] as const) {
		close.style.opacity = opacity
		bar.dispatchEvent(new Event(event))
		flush()
		const regions = api.hitRegions.mock.calls.at(-1)?.[0] as { x: number }[]
		expect(regions.some((r) => r.x === 96)).toBe(opacity === '1')
	}
	stop()
})
