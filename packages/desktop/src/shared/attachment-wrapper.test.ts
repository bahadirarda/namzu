import { expect, it } from 'vitest'
import { splitAttachmentWrapper, withPictureNotes } from './attachment-wrapper.js'
import { pagePictureContext } from './page-context.js'
import { emptyThread, restoreMessages, restoreRows } from './projection.js'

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

it('reads a picture’s notes and where it came from apart, each under its own picture', () => {
	const notes = '1. (x: 50.0%, y: 25.0%) This button'
	const marked = pagePictureContext(true)
	const plain = pagePictureContext(false)
	const prompt = `Fix these\n\nAttached image: "a.png"\n${notes}\n${marked}\n\nAttached image: "b.png"\n${plain}\n\nAttached image: "c.png"`
	const split = splitAttachmentWrapper(prompt, 'h')
	expect(split.text).toBe('Fix these')
	expect(split.attachments.map((file) => [file.name, file.notes, file.context])).toEqual([
		['a.png', notes, marked],
		['b.png', undefined, plain],
		['c.png', undefined, undefined],
	])
})

it('gives held pictures back what they carried, by their order among the pictures', () => {
	const context = pagePictureContext(false)
	const whole = splitAttachmentWrapper(
		`\n\nAttached text file: "n.txt"\nbody\n\nAttached image: "a.png"\n\nAttached image: "b.png"\n${context}`,
		'e',
	).attachments
	const held = [
		{ id: '1', name: 'n.txt', kind: 'text' as const, size: 4, mediaType: 'text/plain' },
		{ id: '2', name: 'a.png', kind: 'image' as const, size: 1, mediaType: 'image/png' },
		{ id: '3', name: 'b.png', kind: 'image' as const, size: 1, mediaType: 'image/png' },
	]
	expect(withPictureNotes(held, whole)).toEqual([held[0], held[1], { ...held[2], context }])
})

it('keeps every picture openable when a very long message was cut before its last names', () => {
	const refs = [0, 1, 2].map((index) => ({ index, mediaType: 'image/png', bytes: 10 + index }))
	const text = 'Look\n\nAttached image: "page-element.png"'
	const cut = restoreRows(emptyThread(), [
		{ role: 'user', messageId: 'm', text, attachmentRefs: refs, clipped: true },
	])
	expect(cut.messages[0]?.attachments?.map((file) => [file.name, file.source?.index])).toEqual([
		['page-element.png', 0],
		['image', 1],
		['image', 2],
	])
	expect(new Set(cut.messages[0]?.attachments?.map((file) => file.id)).size).toBe(3)
	// A whole row that disagrees with the engine ties nothing and adds nothing.
	const whole = restoreRows(emptyThread(), [
		{ role: 'user', messageId: 'm', text, attachmentRefs: refs },
	])
	expect(whole.messages[0]?.attachments).toHaveLength(1)
	expect(whole.messages[0]?.attachments?.[0]).not.toHaveProperty('source')
})
