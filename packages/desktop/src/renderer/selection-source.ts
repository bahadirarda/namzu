// What a selection gives when it holds a formula or a diagram: the formula's source and the
// diagram's labels, not the letters they were drawn from.
import { htmlToPlain } from './copy-rich.js'

const DRAWN = '[data-math-source], [data-diagram-words]'

function drawnAround(node: Node): Element | null | undefined {
	return (node instanceof Element ? node : node.parentElement)?.closest(DRAWN)
}

/** A selection with what was drawn put back as words; `undefined` when it holds nothing drawn. */
export function selectionSource(
	selection: Selection | null,
): { text: string; html: string } | undefined {
	if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined
	const range = selection.getRangeAt(0).cloneRange()
	// A selection that starts or ends inside one takes all of it.
	const first = drawnAround(range.startContainer)
	const last = drawnAround(range.endContainer)
	if (first) range.setStartBefore(first)
	if (last) range.setEndAfter(last)
	const holder = document.createElement('div')
	holder.append(range.cloneContents())
	// A code box's language name cannot be selected, so it is not among the words here either.
	for (const name of holder.querySelectorAll('.chat-markdown-codeblock-language')) name.remove()
	const drawn = holder.querySelectorAll(DRAWN)
	if (!drawn.length) return undefined
	// The source is put in after the words around it are laid out, so its own spaces stay.
	const sources: string[] = []
	for (const element of drawn) {
		const words =
			element.getAttribute('data-math-source') ?? element.getAttribute('data-diagram-words') ?? ''
		const block = words.includes('\n') || element.classList.contains('math-display')
		const put = document.createElement(block ? 'div' : 'span')
		put.textContent = `\ue001${sources.push(words) - 1}\ue002`
		element.replaceWith(put)
	}
	const fill = (text: string, source: (words: string) => string): string =>
		text.replace(/\ue001(\d+)\ue002/g, (_, at: string) => source(sources[Number(at)] ?? ''))
	const plain = holder.cloneNode(true) as HTMLElement
	// A link's address is not part of what was selected.
	for (const link of plain.querySelectorAll('a')) link.replaceWith(...link.childNodes)
	return {
		text: fill(htmlToPlain(plain.innerHTML), (words) => words),
		html: fill(holder.innerHTML, (words) =>
			words
				.replaceAll('&', '&amp;')
				.replaceAll('<', '&lt;')
				.replaceAll('>', '&gt;')
				.replaceAll('\n', '<br>'),
		),
	}
}

/** The selected words, formulas as their source. */
export function selectedText(selection: Selection): string {
	return selectionSource(selection)?.text ?? selection.toString()
}

let watching = false

/** Called once something is drawn that copying has to put back. */
export function watchSelectionSource(): void {
	if (watching || typeof document === 'undefined' || !document.addEventListener) return
	watching = true
	document.addEventListener('copy', (event) => {
		if (event.defaultPrevented || !event.clipboardData) return
		const copied = selectionSource(window.getSelection())
		if (!copied) return
		event.clipboardData.setData('text/plain', copied.text)
		event.clipboardData.setData('text/html', copied.html)
		event.preventDefault()
	})
}
