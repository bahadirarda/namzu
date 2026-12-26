import * as pdfjs from 'pdfjs-dist/build/pdf.min.mjs'
import * as worker from 'pdfjs-dist/build/pdf.worker.min.mjs'
import { findInText } from '../renderer/conversation-find-text.js'
import { type Finder, attachFind, paint } from './find.js'
import { ViewerRefusal } from './zip.js'

// The frame has no origin of its own, so a script worker cannot start from the viewer's address.
// The reader's worker code is loaded with the page and runs beside it instead.
;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker

const MAX_PAGES = 400

type PdfDocument = Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>
type TextContent = Awaited<
	ReturnType<Awaited<ReturnType<PdfDocument['getPage']>>['getTextContent']>
>

/**
 * Asks for the password of a locked file, in the file's own place. The word typed stays in this
 * page: it goes to the reader and nowhere else.
 */
function askPassword(host: HTMLElement, wrong: boolean, give: (password: string) => void): void {
	const panel = document.createElement('div')
	panel.className = 'locked'
	const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	icon.setAttribute('viewBox', '0 0 24 24')
	icon.setAttribute('aria-hidden', 'true')
	const body = document.createElementNS('http://www.w3.org/2000/svg', 'path')
	body.setAttribute('d', 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3')
	icon.append(body)
	const title = document.createElement('h2')
	title.textContent = 'Locked PDF'
	const label = document.createElement('label')
	label.textContent = 'Enter the password to view this file'
	label.htmlFor = 'pdf-password'
	const field = document.createElement('input')
	field.id = 'pdf-password'
	field.type = 'password'
	field.placeholder = 'Password'
	field.autocomplete = 'off'
	const unlock = document.createElement('button')
	unlock.type = 'button'
	unlock.textContent = 'Unlock'
	const submit = () => {
		const password = field.value
		if (!password) return
		field.value = ''
		give(password)
	}
	unlock.addEventListener('click', submit)
	field.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' || event.isComposing) return
		event.preventDefault()
		submit()
	})
	panel.append(icon, title, label, field)
	if (wrong) {
		const note = document.createElement('p')
		note.id = 'pdf-password-wrong'
		note.setAttribute('role', 'alert')
		note.textContent = 'Incorrect password'
		field.setAttribute('aria-invalid', 'true')
		field.setAttribute('aria-describedby', note.id)
		panel.append(note)
	}
	panel.append(unlock)
	host.replaceChildren(panel)
	// Only a person's own wrong try puts them back in the field; opening a file takes no focus.
	if (wrong) field.focus()
}

/** The words of one page as one text, and where each piece of the page starts in it. */
function pageText(content: TextContent): { text: string; starts: number[]; lengths: number[] } {
	let text = ''
	const starts: number[] = []
	const lengths: number[] = []
	for (const item of content.items) {
		if (!('str' in item)) continue
		starts.push(text.length)
		lengths.push(item.str.length)
		text += item.str
		if (item.hasEOL) text += '\n'
	}
	return { text, starts, lengths }
}

/** Draws a PDF as a column of pages with a page counter and zoom. */
export async function showPdf(bytes: ArrayBuffer, host: HTMLElement): Promise<string> {
	let doc: PdfDocument
	try {
		const task = pdfjs.getDocument({
			data: new Uint8Array(bytes),
			// The page has no way to fetch anything; fonts and colour tables it needs are in the file.
			useWorkerFetch: false,
			useSystemFonts: true,
			stopAtErrors: false,
		})
		task.onPassword = (give: (password: string) => void, reason: number) =>
			askPassword(host, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD, give)
		doc = await task.promise
	} catch {
		throw new ViewerRefusal('This PDF is damaged, so it cannot be shown.')
	}
	const total = Math.min(doc.numPages, MAX_PAGES)
	const bar = document.createElement('div')
	bar.className = 'bar'
	const scroller = document.createElement('div')
	scroller.className = 'pages'
	const label = document.createElement('span')
	label.className = 'counter'
	const pageWord = document.createElement('span')
	pageWord.textContent = 'Page'
	const field = document.createElement('input')
	field.type = 'text'
	field.inputMode = 'numeric'
	field.className = 'page-field'
	field.setAttribute('aria-label', 'Page number')
	const ofTotal = document.createElement('span')
	ofTotal.setAttribute('aria-live', 'polite')
	label.append(pageWord, field, ofTotal)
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
	const print = button('Print', 'Print this PDF')
	print.className = 'print-button'
	const zoomLabel = document.createElement('span')
	zoomLabel.className = 'zoom'
	const grow = document.createElement('span')
	grow.className = 'grow'
	bar.append(previous, label, next, grow, out, zoomLabel, into, print)
	host.replaceChildren(bar, scroller)

	let zoom = 1
	let current = 1
	scroller.tabIndex = 0
	scroller.setAttribute('aria-label', 'PDF pages')
	const slots: HTMLDivElement[] = []
	const drawn = new Map<number, number>()
	const contents = new Map<number, Promise<TextContent>>()
	const contentOf = (index: number) => {
		let known = contents.get(index)
		if (!known) {
			const page = pages[index]
			known = page
				? page.getTextContent().catch(() => ({ items: [], styles: {}, lang: null }))
				: Promise.resolve({ items: [], styles: {}, lang: null })
			contents.set(index, known)
		}
		return known
	}
	/** The words over a page's picture, which a person selects and copies; built once per page. */
	type Layer = { element: HTMLDivElement; spans: HTMLElement[] }
	const layers = new Map<number, Promise<Layer | undefined>>()
	const layerOf = (index: number) => {
		let known = layers.get(index)
		if (known) return known
		known = (async () => {
			const page = pages[index]
			const slot = slots[index]
			if (!page || !slot) return undefined
			const element = document.createElement('div')
			element.className = 'textLayer'
			const text = new pdfjs.TextLayer({
				textContentSource: await contentOf(index),
				container: element,
				viewport: page.getViewport({ scale: scaleOf(index) }),
			})
			await text.render()
			// Holds a selection that is dragged past the last line to the words passed over.
			const tail = document.createElement('div')
			tail.className = 'endOfContent'
			element.append(tail)
			element.addEventListener('mousedown', () => element.classList.add('selecting'))
			slot.append(element)
			return { element, spans: text.textDivs as HTMLElement[] }
		})().catch(() => undefined)
		layers.set(index, known)
		return known
	}
	const release = () => {
		for (const element of scroller.querySelectorAll('.textLayer.selecting'))
			element.classList.remove('selecting')
	}
	window.addEventListener('pointerup', release)
	window.addEventListener('blur', release)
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
			slot.style.setProperty('--total-scale-factor', String(scaleOf(index) * (page.userUnit || 1)))
		})
	}
	const draw = async (index: number) => {
		const page = pages[index]
		const slot = slots[index] as HTMLDivElement
		if (!page) return
		void layerOf(index).then(() => marked(index))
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
			// Beside the words, not over them: taking the words out would drop what is marked in them.
			slot.querySelector('canvas')?.remove()
			slot.prepend(canvas)
		} catch {
			drawn.delete(index)
		}
	}
	/** Every page as a picture at paper sharpness, for the system print dialog. */
	const pagesForPrint = async () => {
		const out: { bytes: ArrayBuffer; width: number; height: number }[] = []
		for (let index = 0; index < total; index += 1) {
			const page = pages[index]
			if (!page) continue
			const natural = page.getViewport({ scale: 1 })
			// 150 dots per inch: a PDF point is 1/72 inch.
			const viewport = page.getViewport({ scale: 150 / 72 })
			const canvas = document.createElement('canvas')
			canvas.width = Math.floor(viewport.width)
			canvas.height = Math.floor(viewport.height)
			const context = canvas.getContext('2d')
			if (context) {
				context.fillStyle = '#fff'
				context.fillRect(0, 0, canvas.width, canvas.height)
			}
			await page.render({ canvas, viewport }).promise
			const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9))
			if (!blob) continue
			out.push({ bytes: await blob.arrayBuffer(), width: natural.width, height: natural.height })
		}
		return out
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
		if (document.activeElement !== field) field.value = String(current)
		ofTotal.textContent = `of ${doc.numPages}`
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
	field.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter') return
		const wanted = Number.parseInt(field.value, 10)
		if (Number.isFinite(wanted)) go(wanted)
		field.value = String(current)
		event.preventDefault()
	})
	field.addEventListener('focus', () => field.select())
	field.addEventListener('blur', () => {
		field.value = String(current)
	})
	// PageUp and PageDown move by a page of the document, not by a screen of it.
	document.addEventListener('keydown', (event) => {
		if (event.target === field || event.altKey || event.ctrlKey || event.metaKey) return
		if (event.key !== 'PageDown' && event.key !== 'PageUp') return
		event.preventDefault()
		go(current + (event.key === 'PageDown' ? 1 : -1))
	})
	print.addEventListener('click', () => {
		print.disabled = true
		const idle = print.textContent
		print.textContent = 'Preparing…'
		void pagesForPrint()
			.then(
				(pages) => {
					if (pages.length > 0)
						parent.postMessage(
							{ type: 'print', pages },
							'*',
							pages.map((p) => p.bytes),
						)
				},
				() => undefined,
			)
			.finally(() => {
				print.disabled = false
				print.textContent = idle
			})
	})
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
	type Match = { page: number; start: number; end: number }
	let matches: Match[] = []
	let chosen: Match | undefined
	let asked = 0
	/** Ranges over the words of the pages drawn so far, one list per page. */
	const marks = new Map<number, Map<Match, Range>>()
	const repaint = () => {
		const all = [...marks.values()].flatMap((page) => [...page.values()])
		paint('viewer-find', all)
		const current = chosen && marks.get(chosen.page)?.get(chosen)
		paint('viewer-find-current', current ? [current] : [])
	}
	const marked = async (index: number) => {
		if (marks.has(index)) return
		const here = matches.filter((match) => match.page === index)
		if (!here.length) return
		const run = asked
		const [layer, content] = await Promise.all([layerOf(index), contentOf(index)])
		if (!layer || run !== asked) return
		const { starts, lengths } = pageText(content)
		/** The piece that holds a place, and how far into it that is. */
		const place = (offset: number): [Node, number] | undefined => {
			let at = starts.length - 1
			while (at >= 0 && (starts[at] as number) > offset) at--
			const node = layer.spans[at]?.firstChild
			if (!node) return undefined
			return [node, Math.min(offset - (starts[at] as number), lengths[at] as number)]
		}
		const ranges = new Map<Match, Range>()
		for (const match of here) {
			const from = place(match.start)
			const to = place(match.end - 1)
			if (!from || !to) continue
			const range = document.createRange()
			range.setStart(...from)
			range.setEnd(to[0], to[1] + 1)
			ranges.set(match, range)
		}
		marks.set(index, ranges)
		repaint()
	}
	const clear = () => {
		asked++
		matches = []
		chosen = undefined
		marks.clear()
		repaint()
	}
	const finder: Finder = {
		async find(query) {
			clear()
			const run = asked
			const found: Match[] = []
			for (let page = 0; page < total; page += 1) {
				const { text } = pageText(await contentOf(page))
				if (run !== asked) return 0
				for (const [start, end] of findInText(text, query)) found.push({ page, start, end })
			}
			matches = found
			for (const page of layers.keys()) void marked(page)
			return found.length
		},
		async show(index) {
			const match = matches[index]
			if (!match) return
			chosen = match
			await layerOf(match.page)
			await marked(match.page)
			if (chosen !== match) return
			repaint()
			const range = marks.get(match.page)?.get(match)
			const target = range?.startContainer.parentElement
			if (!target) return go(match.page + 1)
			target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
			// At the height the page number is read from, a third down, so both name one page.
			const box = target.getBoundingClientRect()
			const frame = scroller.getBoundingClientRect()
			scroller.scrollBy(0, box.top + box.height / 2 - (frame.top + scroller.clientHeight / 3))
		},
		clear,
	}
	new ResizeObserver(redraw).observe(scroller)
	attachFind(finder, 'Find in file')
	size()
	show()
	void draw(0)
	return doc.numPages > total
		? `First ${total} of ${doc.numPages} pages`
		: `${doc.numPages} ${doc.numPages === 1 ? 'page' : 'pages'}`
}
