import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { AttachmentView } from '../shared/protocol.js'
import { AttachmentList } from './attachment-list.js'
import { AttachmentSessionContext, pictureState } from './attachment-picture.js'

const chip: AttachmentView = {
	id: 'history-0-0',
	name: 'Photo.jpg',
	kind: 'image',
	size: 4096,
	mediaType: 'image/jpeg',
	source: { messageId: 'journal-1', index: 0 },
}

it('says loading while a saved picture is being read, and never unavailable', () => {
	expect(pictureState(chip, 'loading', undefined, true)).toEqual({ status: 'loading' })
	expect(pictureState(chip, 'idle', undefined, true)).toEqual({ status: 'loading' })
})

it('shows a copy that is held, or one read back, in that order', () => {
	expect(pictureState({ ...chip, preview: 'data:a' }, 'failed', 'data:b', true)).toEqual({
		status: 'ready',
		url: 'data:a',
	})
	expect(pictureState(chip, 'loading', 'data:b', true)).toEqual({ status: 'ready', url: 'data:b' })
})

it('calls a picture gone only when the engine refused it, and none when there is nothing to read it from', () => {
	expect(pictureState(chip, 'failed', undefined, true)).toEqual({ status: 'gone' })
	expect(pictureState({ ...chip, source: undefined }, 'idle', undefined, true)).toEqual({
		status: 'none',
	})
	expect(pictureState(chip, 'idle', undefined, false)).toEqual({ status: 'none' })
})

it('says loading of a saved picture while its conversation is drawn and not opened yet', () => {
	const drawn = (picture: AttachmentView) =>
		renderToStaticMarkup(
			createElement(
				AttachmentSessionContext.Provider,
				{ value: null },
				createElement(AttachmentList, { attachments: [picture], layout: 'cards' }),
			),
		)
	expect(drawn(chip)).toContain('data-attachment-state="pending"')
	// Its box is a card's, as the picture's own will be, and not the smaller one of the composer.
	expect(drawn(chip)).not.toContain('attachment-tile-box')
	// Of this one nothing was kept, and the opening will not change that.
	expect(drawn({ ...chip, source: undefined })).toContain('data-attachment-state="no-preview"')
})

it('gives an evicted copy of a sent picture back its place as a loading box in the sent layout', () => {
	// Before the copy is read the chip sits among the thumbnails, not among the file chips.
	const html = renderToStaticMarkup(
		createElement(
			AttachmentSessionContext.Provider,
			{ value: 'session' },
			createElement(AttachmentList, { attachments: [chip], layout: 'cards' }),
		),
	)
	expect(html).toContain('Photo.jpg')
	expect(html).not.toContain('Preview unavailable')
})
