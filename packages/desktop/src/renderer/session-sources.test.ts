import { describe, expect, it } from 'vitest'
import type { AttachmentView } from '../shared/protocol.js'
import type { ConversationSource } from './conversation-actions.js'
import { opensMenu, pictureSet, transcriptChipFor } from './session-sources.js'

const view = (id: string, kind: 'image' | 'text', extra: Partial<AttachmentView> = {}) =>
	({ id, name: id, kind, size: 1, mediaType: 'x', ...extra }) as AttachmentView
const source = (key: string, attachment: AttachmentView): ConversationSource => ({
	key,
	attachment,
})

describe('pictureSet', () => {
	it('keeps only pictures that can be shown, in the given order', () => {
		const list = [
			source('2:a', view('a', 'image', { preview: 'data:x' })),
			source('2:b', view('b', 'text')),
			source('1:c', view('c', 'image')),
			source('0:d', view('d', 'image', { source: { messageId: 'm', index: 0 } })),
		]
		expect(pictureSet(list).map((item) => item.id)).toEqual(['a', 'd'])
	})
})

describe('transcriptChipFor', () => {
	it('tells a repeated id apart by order', () => {
		const list = [source('2:x-0', view('x-0', 'text')), source('0:x-0', view('x-0', 'text'))]
		const chips = ['older', 'newer'] as unknown as Element[]
		expect(transcriptChipFor(chips, list, '2:x-0')).toBe('newer')
		expect(transcriptChipFor(chips, list, '0:x-0')).toBe('older')
		expect(transcriptChipFor(chips, list, 'nope')).toBeUndefined()
	})
})

describe('opensMenu', () => {
	it('answers the menu key and Shift+F10 only', () => {
		expect(opensMenu({ key: 'ContextMenu', shiftKey: false })).toBe(true)
		expect(opensMenu({ key: 'F10', shiftKey: true })).toBe(true)
		expect(opensMenu({ key: 'F10', shiftKey: false })).toBe(false)
		expect(opensMenu({ key: 'Enter', shiftKey: false })).toBe(false)
	})
})
