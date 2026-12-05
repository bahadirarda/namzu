import type { Message } from '@namzu/sdk'
import { expect, it } from 'vitest'
import {
	MAX_ATTACHMENT_READ_BYTES,
	historyAttachmentRefs,
	readHistoryAttachment,
} from '../desktop-attachment-read.js'

const user = (attachments: unknown[]): Message =>
	({ role: 'user', content: 'x', timestamp: 1, attachments }) as Message

it('lists inline pictures in order and skips documents, stored references and other types', () => {
	const message = user([
		{ type: 'document', data: 'AAAA', mediaType: 'application/pdf' },
		{ data: 'iVBORw0K', mediaType: 'image/png' },
		{ type: 'stored', ref: 'r', mediaType: 'image/png', kind: 'image' },
		{ type: 'image', data: 'AAAA', mediaType: 'image/svg+xml' },
		{ type: 'image', data: 'AAAAAA==', mediaType: 'image/jpeg' },
	])
	expect(historyAttachmentRefs(message)).toEqual([
		{ index: 1, mediaType: 'image/png', bytes: 6 },
		{ index: 4, mediaType: 'image/jpeg', bytes: 4 },
	])
	expect(historyAttachmentRefs({ role: 'assistant', content: 'a' } as Message)).toEqual([])
})

it('reads one picture back, and nothing for a missing, wrong-type or oversized one', () => {
	const message = user([{ data: 'AAAAAA==', mediaType: 'image/jpeg' }, { type: 'stored' }])
	expect(readHistoryAttachment(message, 0)).toEqual({
		mediaType: 'image/jpeg',
		data: 'AAAAAA==',
		bytes: 4,
	})
	expect(readHistoryAttachment(message, 1)).toBeUndefined()
	expect(readHistoryAttachment(message, 2)).toBeUndefined()
	expect(readHistoryAttachment(undefined, 0)).toBeUndefined()
	expect(
		readHistoryAttachment(user([{ data: 'not base64!', mediaType: 'image/png' }]), 0),
	).toBeUndefined()
	const big = 'A'.repeat(Math.ceil(((MAX_ATTACHMENT_READ_BYTES + 3) / 3) * 4))
	expect(readHistoryAttachment(user([{ data: big, mediaType: 'image/png' }]), 0)).toBeUndefined()
})
