import { type RefObject, useLayoutEffect } from 'react'
import type {
	ControlBarApi,
	ControlBarHitRegion,
	ControlBarPositionApi,
} from '../shared/control-bar.js'

// The close button extends beyond the pill. The notes column and source row are
// transparent layout containers, so report only their individual cards and controls.
const surfaces =
	'.control-pill, .control-primary, .control-actions, .control-close, .control-mark, .control-note, .control-source > *, .mac-helper'

function corner(value: string, max: number): number {
	const number = Number.parseFloat(value)
	return Number.isFinite(number)
		? Math.min(max, value.endsWith('%') ? (max * number) / 50 : number)
		: 0
}

function measure(bar: HTMLElement): ControlBarHitRegion[] {
	const regions: ControlBarHitRegion[] = []
	const notes = bar.querySelector<HTMLElement>('.control-notes')
	const column = notes?.getBoundingClientRect()
	for (const element of bar.querySelectorAll(surfaces)) {
		const rect = element.getBoundingClientRect()
		if (!rect.width || !rect.height) continue
		const style = getComputedStyle(element)
		if (style.visibility !== 'visible' || style.opacity === '0') continue
		const clip = column && notes?.contains(element) ? column : undefined
		const x = Math.max(0, rect.left, clip?.left ?? 0)
		const y = Math.max(0, rect.top, clip?.top ?? 0)
		const width = Math.min(innerWidth, rect.right, clip?.right ?? innerWidth) - x
		const height = Math.min(innerHeight, rect.bottom, clip?.bottom ?? innerHeight) - y
		if (width <= 0 || height <= 0) continue
		const max = Math.min(width, height) / 2
		const icon = element.matches('.control-mark')
		const top = y > rect.top ? 0 : icon ? max : corner(style.borderTopLeftRadius, max)
		const bottom =
			y + height < rect.bottom ? 0 : icon ? max : corner(style.borderBottomLeftRadius, max)
		const radius = Math.max(top, bottom)
		regions.push({ x, y, width, height, radius })
		// A docked pill has a square top, and scrolling can crop a rounded card.
		if (top !== bottom)
			regions.push({
				x,
				y: top < bottom ? y : y + height - radius,
				width,
				height: radius,
				radius: 0,
			})
	}
	if (notes && column && notes.scrollHeight > notes.clientHeight) {
		const width = notes.offsetWidth - notes.clientWidth
		if (width > 0)
			regions.push({
				x: column.right - width,
				y: column.top,
				width,
				height: column.height,
				radius: 0,
			})
	}
	return regions.slice(0, 64)
}

export function watchControlBarPosition(bar: HTMLElement, api: ControlBarPositionApi): () => void {
	bar.dataset.positionable = 'true'
	let previous = ''
	let frame: number | undefined
	const report = () => {
		frame = undefined
		const regions = measure(bar)
		const key = JSON.stringify(regions)
		if (key === previous) return
		previous = key
		api.hitRegions(regions)
	}
	const schedule = () => {
		frame ??= requestAnimationFrame(report)
	}
	const sizes = new ResizeObserver(schedule)
	const observe = () => {
		sizes.disconnect()
		sizes.observe(bar)
		for (const el of bar.querySelectorAll(`${surfaces}, .control-notes`)) sizes.observe(el)
	}
	const changes = new MutationObserver((records) => {
		if (records.some((record) => record.type === 'childList')) observe()
		schedule()
	})
	changes.observe(bar, { childList: true, subtree: true, attributes: true, characterData: true })
	observe()
	report()

	const controller = new AbortController()
	const { signal } = controller
	// CSS hover and keyboard focus change the close button's hit area without a resize.
	for (const name of ['pointerover', 'pointerout', 'focusin', 'focusout'])
		bar.addEventListener(name, schedule, { signal })
	bar.addEventListener('scroll', schedule, { signal, capture: true })
	bar.addEventListener('animationend', schedule, { signal })
	bar.addEventListener('transitionend', schedule, { signal })
	window.addEventListener('resize', schedule, { signal })

	let press: { id: number; drag: boolean } | undefined
	const finish = () => {
		if (!press) return
		const { id, drag } = press
		press = undefined
		if (!drag) return api.pointerHeld(false)
		delete bar.dataset.dragging
		api.dragEnd()
		if (bar.hasPointerCapture(id)) bar.releasePointerCapture(id)
	}
	const release = (event: PointerEvent) => {
		if (press?.id === event.pointerId) finish()
	}
	const down = (event: PointerEvent) => {
		if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.defaultPrevented) return
		const target = event.target
		if (!(target instanceof Element)) return
		finish()
		const editor = target.closest('textarea')
		const drag =
			!!target.closest('.control-pill, .control-mark') &&
			!target.closest('button, a, input, select, [contenteditable], [draggable="true"]') &&
			!editor?.value
		const id = event.pointerId
		if (!drag) {
			// Let Chromium select text, drag files, scroll and activate buttons normally.
			press = { id, drag }
			api.pointerHeld(true)
			return
		}
		try {
			bar.setPointerCapture(id)
		} catch {
			return // The press ended before the renderer could capture it.
		}
		press = { id, drag }
		event.preventDefault()
		editor?.focus({ preventScroll: true })
		bar.dataset.dragging = 'true'
		api.dragStart()
	}
	bar.addEventListener('pointerdown', down, { signal })
	bar.addEventListener('lostpointercapture', release, { signal })
	window.addEventListener('pointerup', release, { signal, capture: true })
	window.addEventListener('pointercancel', release, { signal, capture: true })
	// Native select menus and file drags may consume the matching pointerup.
	window.addEventListener(
		'pointermove',
		(event) => {
			if (press && event.buttons === 0) release(event)
		},
		{ signal },
	)
	window.addEventListener('blur', finish, { signal })
	window.addEventListener('pagehide', finish, { signal })
	document.addEventListener(
		'visibilitychange',
		() => {
			if (document.hidden) finish()
			else schedule()
		},
		{ signal },
	)
	return () => {
		controller.abort()
		finish()
		if (frame !== undefined) cancelAnimationFrame(frame)
		changes.disconnect()
		delete bar.dataset.positionable
		sizes.disconnect()
	}
}

export function useControlBarPosition(
	bar: RefObject<HTMLElement | null>,
	api: Pick<ControlBarApi, 'position'>,
): void {
	useLayoutEffect(() => {
		if (bar.current && api.position) return watchControlBarPosition(bar.current, api.position)
	}, [bar, api])
}
