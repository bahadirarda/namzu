import { pageContextAt } from './page-context.js'
import { MAX_PICTURE_NOTES, isPictureNote } from './picture-notes.js'
import type { AttachmentView } from './protocol.js'

/**
 * The model-facing prompt the host sends is the person's text followed by one
 * block per attachment: `Attached text file: "name"` then the file's text, or
 * `Attached image: "name"`, the notes pinned on it and, for one taken from a page, where it came from. A reloaded conversation
 * only has that text, so the blocks are read back into chips and the person's own words.
 */
const MARKER = /(?:^|\n\n)Attached (text file|image): ("(?:[^"\\]|\\.)*")(?=\n|$)/g

export interface SplitPrompt {
	text: string
	attachments: AttachmentView[]
}

export function splitAttachmentWrapper(prompt: string, idPrefix: string): SplitPrompt {
	const found: { kind: 'text' | 'image'; name: string; start: number; bodyStart: number }[] = []
	for (const match of prompt.matchAll(MARKER)) {
		let name: unknown
		try {
			name = JSON.parse(match[2] ?? '')
		} catch {
			continue
		}
		if (typeof name !== 'string') continue
		const start = match.index ?? 0
		found.push({
			kind: match[1] === 'image' ? 'image' : 'text',
			name,
			start,
			bodyStart: start + match[0].length,
		})
	}
	if (!found.length) return { text: prompt, attachments: [] }
	const attachments = found.map((block, index): AttachmentView => {
		const end = found[index + 1]?.start ?? prompt.length
		// A text file's body follows the marker line after one newline.
		const body = block.kind === 'text' ? prompt.slice(block.bodyStart + 1, end) : ''
		const under = block.kind === 'image' ? prompt.slice(block.bodyStart + 1, end) : ''
		const notes = under ? notesAt(under) : ''
		const context = under ? pageContextAt(notes ? under.slice(notes.length + 1) : under) : ''
		return {
			...(notes && { notes }),
			...(context && { context }),
			id: `${idPrefix}-${index}`,
			name: block.name,
			kind: block.kind,
			size: block.kind === 'text' ? new TextEncoder().encode(body).length : 0,
			mediaType: block.kind === 'text' ? 'text/plain' : 'image/*',
		}
	})
	return { text: prompt.slice(0, found[0]?.start ?? 0), attachments }
}

/**
 * `views` with what their pictures carry in `whole`, the notes and where they came from, matched by
 * the pictures' order.
 */
export function withPictureNotes(
	views: readonly AttachmentView[],
	whole: readonly AttachmentView[],
): AttachmentView[] {
	const pictures = whole.filter((view) => view.kind === 'image')
	let next = 0
	return views.map((view) => {
		if (view.kind !== 'image') return view
		const { notes, context } = pictures[next++] ?? {}
		return notes || context
			? { ...view, ...(notes && { notes }), ...(context && { context }) }
			: view
	})
}

/** The note lines a picture's name is followed by. */
function notesAt(after: string): string {
	const lines = after.split('\n')
	const end = lines.findIndex((line) => !isPictureNote(line))
	return lines.slice(0, Math.min(end < 0 ? lines.length : end, MAX_PICTURE_NOTES)).join('\n')
}

/** The text files a sent prompt carries, in order, each with its whole body. */
export function attachedTexts(prompt: string): { name: string; body: string }[] {
	const found = [...prompt.matchAll(MARKER)]
	return found.flatMap((match, index) => {
		if (match[1] !== 'text file') return []
		let name: unknown
		try {
			name = JSON.parse(match[2] ?? '')
		} catch {
			return []
		}
		if (typeof name !== 'string') return []
		const start = (match.index ?? 0) + match[0].length + 1
		return [{ name, body: prompt.slice(start, found[index + 1]?.index ?? prompt.length) }]
	})
}

const DOCUMENT =
	/(?:^|\n\n)Attached file: ("(?:[^"\\]|\\.)*") \([^()\n]*\), saved at (.+?)\. Read it with the read tool\./g

/**
 * The documents a sent prompt names by the path they were saved at, and the prompt without the
 * lines that name them.
 */
export function attachedDocuments(prompt: string): {
	text: string
	documents: { name: string; path: string }[]
} {
	const documents: { name: string; path: string }[] = []
	const text = prompt.replace(DOCUMENT, (line, quoted: string, path: string) => {
		try {
			const name: unknown = JSON.parse(quoted)
			if (typeof name !== 'string') return line
			documents.push({ name, path })
			return ''
		} catch {
			return line
		}
	})
	return { text, documents }
}
