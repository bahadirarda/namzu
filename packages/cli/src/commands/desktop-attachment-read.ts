import type { Message } from '@namzu/sdk'

/**
 * A picture a person sent stays in the conversation's journal, on the message that carried it.
 * These two reads let Desktop show it again after a restart: a row says which pictures a message
 * holds (kind, type and size, never the bytes), and one read hands back a single picture.
 */

/** The largest picture one read returns; Desktop's own limit for a sent picture is 3 MiB. */
export const MAX_ATTACHMENT_READ_BYTES = 4 * 1024 * 1024

const IMAGE_TYPES = /^image\/(?:png|jpeg|webp|gif)$/
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export interface HistoryAttachmentRef {
	/** Position among the message's attachments, as `namzu/conversations/attachment` reads it. */
	index: number
	mediaType: string
	bytes: number
}

const decodedSize = (data: string) =>
	Math.floor((data.length * 3) / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)

/** The inline pictures a user message holds, in order. Other attachments are not listed. */
export function historyAttachmentRefs(message: Message): HistoryAttachmentRef[] {
	if (message.role !== 'user' || !message.attachments?.length) return []
	return message.attachments.flatMap((attachment, index) =>
		(attachment.type === undefined || attachment.type === 'image') &&
		'data' in attachment &&
		typeof attachment.data === 'string' &&
		IMAGE_TYPES.test(attachment.mediaType)
			? [{ index, mediaType: attachment.mediaType, bytes: decodedSize(attachment.data) }]
			: [],
	)
}

/** One picture of a user message, or undefined when it is gone, not a picture, or too large. */
export function readHistoryAttachment(
	message: Message | undefined,
	index: number,
): { mediaType: string; data: string; bytes: number } | undefined {
	if (!message || message.role !== 'user') return undefined
	const attachment = message.attachments?.[index]
	if (
		!attachment ||
		!(attachment.type === undefined || attachment.type === 'image') ||
		!('data' in attachment) ||
		typeof attachment.data !== 'string' ||
		!IMAGE_TYPES.test(attachment.mediaType) ||
		!BASE64.test(attachment.data)
	)
		return undefined
	const bytes = decodedSize(attachment.data)
	if (bytes > MAX_ATTACHMENT_READ_BYTES) return undefined
	return { mediaType: attachment.mediaType, data: attachment.data, bytes }
}
