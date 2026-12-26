import type { FromViewer, ToViewer } from '../shared/document-preview-protocol.js'
import { showDocx } from './docx.js'
import { attachFind, domFinder, findCommand, setFindKeys } from './find.js'
import { showPdf } from './pdf.js'
import { readPptx } from './pptx-reader.js'
import { showGrid } from './sheet-view.js'
import { showSlides } from './slides.js'
import { delimiterFor, parseDelimited, toBook } from './table-model.js'
import { readXlsx } from './xlsx-reader.js'
import { ViewerRefusal } from './zip.js'

const host = document.getElementById('host') as HTMLElement

function tell(message: FromViewer): void {
	parent.postMessage(message, '*')
}

/** A file drawn as page text can be looked through as soon as it is drawn. */
function findable(summary: string | undefined): string | undefined {
	attachFind(domFinder(host), 'Find in file')
	return summary
}

async function open(message: Extract<ToViewer, { type: 'open' }>): Promise<string | undefined> {
	document.documentElement.dataset.theme = message.dark ? 'dark' : 'light'
	setFindKeys(message.find)
	const { format, bytes } = message
	if (format === 'pdf') return showPdf(bytes, host)
	if (format === 'docx') return findable(await showDocx(bytes, host))
	if (format === 'xlsx')
		return showGrid(host, await readXlsx(bytes, undefined, { dark: message.dark }), message.dark)
	if (format === 'pptx') return findable(showSlides(host, await readPptx(bytes)))
	const text = new TextDecoder('utf-8').decode(bytes)
	return showGrid(
		host,
		toBook(parseDelimited(text, delimiterFor(message.name, text))),
		message.dark,
	)
}

window.addEventListener('message', (event) => {
	// Only the pane that embeds this page may speak to it.
	if (event.source !== parent) return
	const data = event.data as ToViewer | null
	if (!data) return
	if (data.type === 'find') return findCommand(data.command)
	if (data.type !== 'open' || !(data.bytes instanceof ArrayBuffer) || !data.format) return
	open(data).then(
		(summary) => tell({ type: 'shown', ...(summary ? { summary } : {}) }),
		(error: unknown) =>
			tell({
				type: 'failed',
				reason:
					error instanceof ViewerRefusal ? error.message : 'This file could not be shown here.',
			}),
	)
})
tell({ type: 'ready' })
