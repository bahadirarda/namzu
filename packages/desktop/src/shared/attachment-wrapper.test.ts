import { expect, it } from 'vitest'
import { splitAttachmentWrapper } from './attachment-wrapper.js'
import { emptyThread, restoreMessages } from './projection.js'

it('reads the wrapper back into the typed text and a chip, keeping Turkish names', () => {
	const prompt = `Ekimi gör\n\nAttached text file: ${JSON.stringify('Sözleşme İmzalı.txt')}\nek içerik`
	const split = splitAttachmentWrapper(prompt, 'h')
	expect(split.text).toBe('Ekimi gör')
	expect(split.attachments).toEqual([
		{
			id: 'h-0',
			name: 'Sözleşme İmzalı.txt',
			kind: 'text',
			size: new TextEncoder().encode('ek içerik').length,
			mediaType: 'text/plain',
		},
	])
})

it('handles several attachments and a message that is only attachments', () => {
	const prompt = 'Attached text file: "a.txt"\nline one\n\nline two\n\nAttached image: "b.png"'
	const split = splitAttachmentWrapper(prompt, 'h')
	expect(split.text).toBe('')
	expect(split.attachments.map((file) => [file.name, file.kind])).toEqual([
		['a.txt', 'text'],
		['b.png', 'image'],
	])
})

it('leaves ordinary text, and a half-typed marker, alone', () => {
	for (const text of ['hello', 'Attached text file: nope', 'x\n\nAttached image: "unterminated']) {
		expect(splitAttachmentWrapper(text, 'h')).toEqual({ text, attachments: [] })
	}
})

it('restores a reloaded user message as chips and never as file text', () => {
	const thread = restoreMessages(emptyThread(), [
		{ role: 'user', text: 'Bak\n\nAttached text file: "n.txt"\nsecret body' },
		{ role: 'assistant', text: 'Attached text file: "n.txt"' },
	])
	expect(thread.messages[0]?.text).toBe('Bak')
	expect(thread.messages[0]?.attachments?.[0]?.name).toBe('n.txt')
	expect(thread.messages[1]?.attachments).toBeUndefined()
})

it('ties each restored picture chip to the engine copy, with its size, when the engine lists them', () => {
	const refs = [
		{ index: 1, mediaType: 'image/jpeg', bytes: 2048 },
		{ index: 2, mediaType: 'image/webp', bytes: 512 },
	]
	const thread = restoreMessages(emptyThread(), [
		{
			role: 'user',
			messageId: 'journal-9',
			text: 'Compare\n\nAttached image: "a.jpg"\n\nAttached text file: "n.txt"\nbody\n\nAttached image: "b.webp"',
			attachmentRefs: refs,
		},
	])
	const chips = thread.messages[0]?.attachments
	expect(chips?.map((chip) => chip.name)).toEqual(['a.jpg', 'n.txt', 'b.webp'])
	expect(chips?.[0]).toMatchObject({
		size: 2048,
		mediaType: 'image/jpeg',
		source: { messageId: 'journal-9', index: 1 },
	})
	expect(chips?.[1]).not.toHaveProperty('source')
	expect(chips?.[2]).toMatchObject({
		size: 512,
		mediaType: 'image/webp',
		source: { messageId: 'journal-9', index: 2 },
	})
	expect(chips?.every((chip) => chip.preview === undefined)).toBe(true)
})

it('keeps name-only chips when the engine lists nothing, or a different number of pictures', () => {
	const text = 'Look\n\nAttached image: "a.png"'
	const plain = restoreMessages(emptyThread(), [{ role: 'user', messageId: 'm', text }])
	expect(plain.messages[0]?.attachments?.[0]).toEqual({
		id: 'history-0-0',
		name: 'a.png',
		kind: 'image',
		size: 0,
		mediaType: 'image/*',
	})
	const mismatched = restoreMessages(emptyThread(), [
		{
			role: 'user',
			messageId: 'm',
			text,
			attachmentRefs: [
				{ index: 0, mediaType: 'image/png', bytes: 1 },
				{ index: 1, mediaType: 'image/png', bytes: 1 },
			],
		},
	])
	expect(mismatched.messages[0]?.attachments?.[0]).not.toHaveProperty('source')
	const unidentified = restoreMessages(emptyThread(), [
		{ role: 'user', text, attachmentRefs: [{ index: 0, mediaType: 'image/png', bytes: 1 }] },
	])
	expect(unidentified.messages[0]?.attachments?.[0]).not.toHaveProperty('source')
})
