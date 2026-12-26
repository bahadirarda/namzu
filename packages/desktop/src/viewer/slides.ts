import type { Paragraph, Presentation, SlideItem } from './pptx-reader.js'

const EMU_PER_POINT = 12_700

function percent(value: number, whole: number): string {
	return `${((value / whole) * 100).toFixed(3)}%`
}

function paragraphElement(paragraph: Paragraph, width: number): HTMLElement {
	const p = document.createElement('p')
	p.style.textAlign = paragraph.align
	if (paragraph.level > 0) p.style.paddingLeft = `${paragraph.level * 1.5}em`
	if (paragraph.bullet) {
		const mark = document.createElement('span')
		mark.className = 'bullet'
		mark.textContent = `${paragraph.bullet} `
		p.append(mark)
	}
	for (const run of paragraph.runs) {
		const span = document.createElement('span')
		span.textContent = run.text
		// Sizes are points of the slide; the stage turns them into a share of its own width.
		if (run.size) span.style.fontSize = `${((run.size * EMU_PER_POINT) / width) * 100}cqw`
		if (run.bold) span.style.fontWeight = '700'
		if (run.italic) span.style.fontStyle = 'italic'
		if (run.color) span.style.color = run.color
		p.append(span)
	}
	return p
}

function itemElement(item: SlideItem, deck: Presentation): HTMLElement {
	const box = document.createElement('div')
	box.className = `item ${item.kind}`
	box.style.left = percent(item.x, deck.width)
	box.style.top = percent(item.y, deck.height)
	box.style.width = percent(item.w, deck.width)
	box.style.height = percent(item.h, deck.height)
	if (item.rotation) box.style.transform = `rotate(${item.rotation}deg)`
	if (item.kind === 'picture') {
		const image = document.createElement('img')
		image.src = item.src
		image.alt = item.alt
		box.append(image)
	} else if (item.kind === 'table') {
		const table = document.createElement('table')
		for (const row of item.rows) {
			const tr = table.insertRow()
			for (const text of row) tr.insertCell().textContent = text
		}
		box.append(table)
	} else {
		if (item.fill) box.style.background = item.fill
		if (item.shape === 'ellipse') box.style.borderRadius = '50%'
		if (item.shape === 'round') box.style.borderRadius = '6%'
		for (const paragraph of item.paragraphs) box.append(paragraphElement(paragraph, deck.width))
	}
	return box
}

/** Draws slides one under another, each as a stage with the slide's own proportions. */
export function showSlides(host: HTMLElement, deck: Presentation): string {
	const list = document.createElement('div')
	list.className = 'slides'
	for (const [index, slide] of deck.slides.entries()) {
		const figure = document.createElement('figure')
		const stage = document.createElement('div')
		stage.className = 'stage'
		stage.style.aspectRatio = `${deck.width} / ${deck.height}`
		if (slide.background) stage.style.background = slide.background
		for (const item of slide.items) stage.append(itemElement(item, deck))
		const caption = document.createElement('figcaption')
		caption.textContent = `Slide ${index + 1}`
		// The viewer's own words, not the file's.
		caption.dataset.findSkip = ''
		figure.append(stage, caption)
		list.append(figure)
	}
	if (deck.omitted > 0) {
		const note = document.createElement('div')
		note.className = 'note'
		note.textContent = `${deck.omitted} more ${deck.omitted === 1 ? 'slide is' : 'slides are'} not shown. Open the file with its own app to see all of it.`
		list.append(note)
	}
	host.replaceChildren(list)
	return `${deck.slides.length + deck.omitted} ${deck.slides.length + deck.omitted === 1 ? 'slide' : 'slides'}`
}
