import * as pdfjs from 'pdfjs-dist/build/pdf.min.mjs'
import * as worker from 'pdfjs-dist/build/pdf.worker.min.mjs'
import { ViewerRefusal } from './zip.js'

// The frame has no origin of its own, so a script worker cannot start from the viewer's address.
// The reader's worker code is loaded with the page and runs beside it instead.
;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker

const MAX_PAGES = 400

/** Draws a PDF as a column of pages with a page counter and zoom. */
export async function showPdf(bytes: ArrayBuffer, host: HTMLElement): Promise<string> {
	let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>
	try {
		doc = await pdfjs.getDocument({
			data: new Uint8Array(bytes),
			// The page has no way to fetch anything; fonts and colour tables it needs are in the file.
			useWorkerFetch: false,
			useSystemFonts: true,
			stopAtErrors: false,
			enableScripting: false,
		}).promise
	} catch (error) {
		const name = (error as { name?: string }).name
		if (name === 'PasswordException')
			throw new ViewerRefusal('This PDF is protected with a password, so it cannot be previewed.')
		throw new ViewerRefusal('This PDF is damaged, so it cannot be shown.')
	}
	const total = Math.min(doc.numPages, MAX_PAGES)
	const bar = document.createElement('div')
	bar.className = 'bar'
	const scroller = document.createElement('div')
	scroller.className = 'pages'
	const label = document.createElement('span')
	label.className = 'counter'
	label.setAttribute('aria-live', 'polite')
	const button = (text: string, name: string) => {
		const b = document.createElement('button')
		b.type = 'button'
		b.textContent = text
		b.setAttribute('aria-label', name)
		return b
	}
	const previous = button('‹', 'Previous page')
	const next = button('›', 'Next page')
	const out = button('−', 'Zoom out')
	const into = button('+', 'Zoom in')
	const zoomLabel = document.createElement('span')
	zoomLabel.className = 'zoom'
	const grow = document.createElement('span')
	grow.className = 'grow'
	bar.append(previous, label, next, grow, out, zoomLabel, into)
	host.replaceChildren(bar, scroller)

	let zoom = 1
	let current = 1
	const slots: HTMLDivElement[] = []
	const drawn = new Map<number, number>()
	const pages = await Promise.all(
		Array.from({ length: total }, (_, index) => doc.getPage(index + 1).catch(() => undefined)),
	)
	const widthOf = () => Math.max(160, scroller.clientWidth - 32)
	const scaleOf = (index: number) => {
		const page = pages[index]
		if (!page) return 1
		const natural = page.getViewport({ scale: 1 }).width
		return (widthOf() / natural) * zoom
	}
	const size = () => {
		pages.forEach((page, index) => {
			const slot = slots[index] as HTMLDivElement
			if (!page) return
			const viewport = page.getViewport({ scale: scaleOf(index) })
			slot.style.width = `${Math.floor(viewport.width)}px`
			slot.style.height = `${Math.floor(viewport.height)}px`
		})
	}
	const draw = async (index: number) => {
		const page = pages[index]
		const slot = slots[index] as HTMLDivElement
		if (!page) return
		const scale = scaleOf(index)
		if (drawn.get(index) === scale) return
		drawn.set(index, scale)
		const ratio = Math.min(window.devicePixelRatio || 1, 2)
		const viewport = page.getViewport({ scale: scale * ratio })
		const canvas = document.createElement('canvas')
		canvas.width = Math.floor(viewport.width)
		canvas.height = Math.floor(viewport.height)
		canvas.style.width = '100%'
		canvas.style.height = '100%'
		try {
			await page.render({ canvas, viewport }).promise
			slot.replaceChildren(canvas)
		} catch {
			drawn.delete(index)
		}
	}
	const seen = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				if (entry.isIntersecting) void draw(slots.indexOf(entry.target as HTMLDivElement))
			}
		},
		{ root: scroller, rootMargin: '600px 0px' },
	)
	for (let index = 0; index < total; index += 1) {
		const slot = document.createElement('div')
		slot.className = 'page'
		slot.dataset.page = String(index + 1)
		slots.push(slot)
		scroller.append(slot)
		seen.observe(slot)
	}
	const show = () => {
		label.textContent = `${current} / ${doc.numPages}`
		zoomLabel.textContent = `${Math.round(zoom * 100)}%`
		previous.disabled = current <= 1
		next.disabled = current >= total
	}
	const redraw = () => {
		size()
		drawn.clear()
		for (const [index, slot] of slots.entries()) {
			const box = slot.getBoundingClientRect()
			const root = scroller.getBoundingClientRect()
			if (box.bottom > root.top - 600 && box.top < root.bottom + 600) void draw(index)
		}
	}
	const go = (page: number) => {
		current = Math.min(Math.max(1, page), total)
		slots[current - 1]?.scrollIntoView({ block: 'start' })
		show()
	}
	previous.addEventListener('click', () => go(current - 1))
	next.addEventListener('click', () => go(current + 1))
	out.addEventListener('click', () => {
		zoom = Math.max(0.5, Math.round((zoom - 0.25) * 100) / 100)
		redraw()
		show()
	})
	into.addEventListener('click', () => {
		zoom = Math.min(3, Math.round((zoom + 0.25) * 100) / 100)
		redraw()
		show()
	})
	scroller.addEventListener(
		'scroll',
		() => {
			const top = scroller.getBoundingClientRect().top
			const middle = top + scroller.clientHeight / 3
			const found = slots.findIndex((slot) => slot.getBoundingClientRect().bottom > middle)
			const page = found === -1 ? total : found + 1
			if (page !== current) {
				current = page
				show()
			}
		},
		{ passive: true },
	)
	new ResizeObserver(redraw).observe(scroller)
	size()
	show()
	void draw(0)
	return doc.numPages > total
		? `First ${total} of ${doc.numPages} pages`
		: `${doc.numPages} ${doc.numPages === 1 ? 'page' : 'pages'}`
}
