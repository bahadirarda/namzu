import { renderAsync } from 'docx-preview'
import { copySimple, sanitizeTree } from './sanitize.js'
import { ViewerRefusal, openZip } from './zip.js'

/** Draws a Word document laid out in pages; a document it cannot lay out is drawn as plain structure. */
export async function showDocx(bytes: ArrayBuffer, host: HTMLElement): Promise<string | undefined> {
	// The package checks come first: too many parts or too much unpacked data never reaches a parser.
	await openZip(bytes)
	const stage = document.createElement('div')
	stage.className = 'docx-stage'
	host.replaceChildren(stage)
	try {
		const body = document.createElement('div')
		const styles = document.createElement('div')
		stage.append(styles, body)
		await renderAsync(bytes, body, styles, {
			className: 'docx',
			inWrapper: true,
			breakPages: true,
			ignoreLastRenderedPageBreak: true,
			renderHeaders: true,
			renderFooters: true,
			renderFootnotes: true,
			useBase64URL: true,
		})
		sanitizeTree(body)
		fitPages(stage, body)
		const pages = body.querySelectorAll('section.docx').length
		return pages > 0 ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : undefined
	} catch (error) {
		if (error instanceof ViewerRefusal) throw error
		return simplified(bytes, host)
	}
}

/** The pages are fixed in size; they are shrunk to the width the pane has, never enlarged. */
function fitPages(stage: HTMLElement, body: HTMLElement): void {
	const wrapper = body.querySelector<HTMLElement>('.docx-wrapper')
	if (!wrapper) return
	const apply = () => {
		const page = body.querySelector<HTMLElement>('section.docx')
		if (!page) return
		wrapper.style.removeProperty('zoom')
		const natural = page.offsetWidth
		const room = stage.clientWidth - 24
		if (natural > 0 && room > 0 && natural > room)
			wrapper.style.setProperty('zoom', String(room / natural))
	}
	apply()
	new ResizeObserver(apply).observe(stage)
}

async function simplified(bytes: ArrayBuffer, host: HTMLElement): Promise<string> {
	const mammoth = await import('mammoth/mammoth.browser.js')
	const result = await mammoth.convertToHtml({ arrayBuffer: bytes })
	const parsed = new DOMParser().parseFromString(result.value, 'text/html')
	const page = document.createElement('article')
	page.className = 'simplified'
	copySimple(parsed.body, page, document)
	if (page.textContent?.trim() === '' && page.querySelector('img') === null)
		throw new ViewerRefusal('This document has nothing the preview can show.')
	host.replaceChildren(page)
	return 'Simplified view'
}
