import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentList, attachmentTypeLine, neighbourAfterRemoval } from './attachment-list.js'

const image: AttachmentView = {
	id: 'image',
	name: 'Reference.png',
	kind: 'image',
	size: 2048,
	mediaType: 'image/png',
}
const preview = 'data:image/png;base64,iVBORw0KGgo='
function markup(
	attachments: AttachmentView[],
	options: { onRemove?: (id: string) => void; disabled?: boolean } = {},
) {
	return renderToStaticMarkup(createElement(AttachmentList, { attachments, ...options }))
}

it('names an image that has no copy to show without claiming it is lost or offering a fake preview action', () => {
	const html = markup([image])
	expect(html).toContain('aria-label="Message attachments"')
	expect(html).toContain('Reference.png')
	expect(html).toContain('Image · 2 KB · No preview for this file')
	expect(html).not.toContain('unavailable')
	expect(html).not.toContain('<img')
	expect(html).not.toContain('aria-label="Preview ')
	expect(html).not.toContain('<button')
	expect(html).toMatch(
		/<li[^>]*data-attachment-state="no-preview"[^>]*tabindex="-1"[^>]*aria-label="Reference.png: No preview for this file"/,
	)
})

it('keeps available draft and queued image thumbnails and removal controls', () => {
	const html = markup([{ ...image, preview }], { onRemove: vi.fn() })
	expect(html).toContain('aria-label="Attached files"')
	expect(html).toContain('aria-label="Preview Reference.png"')
	expect(html).toContain(`src="${preview}"`)
	expect(html).toContain('alt="Reference.png"')
	expect(html).toContain('aria-label="Remove Reference.png"')
	expect(html).not.toContain('Preview unavailable')
	expect(html).not.toContain('tabindex="-1"')
})

it('retains disabled removal semantics even if an image preview is absent', () => {
	const html = markup([image], { onRemove: vi.fn(), disabled: true })
	expect(html).toContain('aria-label="Remove Reference.png"')
	expect(html).toMatch(/<button[^>]*disabled=""/)
	expect(html).toContain('No preview for this file')
	expect(html).not.toContain('aria-label="Preview ')
})

it('names a text file by its format, and renders an empty attachment list as nothing', () => {
	const html = markup([
		{ ...image, id: 'text', kind: 'text', name: 'Notes.txt', mediaType: 'text/plain' },
	])
	expect(html).toContain('TXT · 2 KB')
	expect(html).not.toContain('Preview unavailable')
	expect(html).not.toContain('<img')
	expect(html).not.toContain('tabindex="-1"')
	expect(markup([])).toBe('')
})

it('picks the next chip, else the previous, else nothing to hand focus to', () => {
	const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
	expect(neighbourAfterRemoval(items, 'a')).toBe('b')
	expect(neighbourAfterRemoval(items, 'b')).toBe('c')
	expect(neighbourAfterRemoval(items, 'c')).toBe('b')
	expect(neighbourAfterRemoval([{ id: 'a' }], 'a')).toBeUndefined()
	expect(neighbourAfterRemoval(items, 'missing')).toBeUndefined()
})

it('says the format of a document, not just "File"', () => {
	const line = (name: string, mediaType: string) =>
		attachmentTypeLine({ name, kind: 'text', mediaType })
	expect(line('Report.pdf', 'application/pdf')).toBe('PDF')
	expect(
		line('Letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
	).toBe('DOCX')
	expect(line('Budget.xlsx', 'application/octet-stream')).toBe('XLSX')
	expect(line('notes.txt', 'text/plain')).toBe('TXT')
	expect(line('Makefile', 'text/plain')).toBe('Text file')
	expect(line('blob', 'application/octet-stream')).toBe('File')
	expect(attachmentTypeLine({ name: 'a.png', kind: 'image', mediaType: 'image/png' })).toBe('Image')
})

it('puts the files and pictures of a sent message in one row, files first', () => {
	const file: AttachmentView = {
		id: 'file',
		name: 'notes.md',
		kind: 'text',
		size: 10,
		mediaType: 'text/markdown',
	}
	const html = renderToStaticMarkup(
		createElement(AttachmentList, {
			attachments: [{ ...image, preview }, file],
			layout: 'cards',
		}),
	)
	expect(html.match(/<ul/g)).toHaveLength(1)
	expect(html).toContain('class="attachment-list attachment-cards attachment-grid"')
	expect(html.indexOf('notes.md')).toBeLessThan(html.indexOf('Reference.png'))
})
