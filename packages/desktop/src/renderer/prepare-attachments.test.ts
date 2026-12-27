import { expect, it, vi } from 'vitest'
import type { AttachmentInput } from '../shared/protocol.js'
import { prepareAttachments } from './prepare-attachments.js'

// A picture that is re-encoded comes back as new bytes under a new name.
vi.mock('./shrink-image.js', () => ({
	isAnimatedPicture: () => false,
	shrinkPicture: async () => ({ name: 'smaller.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff]) }),
}))

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])

it('keeps what a picture from a page says about itself through the re-encoding', async () => {
	const picked: AttachmentInput = {
		name: 'page-annotation.png',
		bytes: PNG,
		notes: '1. (x: 1.0%, y: 2.0%) Here',
		context: '<page-picture>\nwords\n</page-picture>',
	}
	const { uploads } = await prepareAttachments([picked])
	expect(uploads).toEqual([
		{
			name: 'smaller.jpg',
			bytes: new Uint8Array([0xff, 0xd8, 0xff]),
			notes: picked.notes,
			context: picked.context,
		},
	])
})
