import { describe, expect, it } from 'vitest'
import { type ComposerKeyInput, decideComposerKey } from './composer-keys.js'
import { caretInCode, draftShape } from './composer-shape.js'

describe('what takes shape while a message is written', () => {
	const shaped = (text: string) =>
		draftShape(text)
			.filter((piece) => piece.kind)
			.map((piece) => [piece.kind, piece.text])

	it('shapes a fenced block, open or closed, the marks of a list and a link', () => {
		const text = '- one\n2. two\nSee https://example.com/a.\n```ts\n- not a mark\n```\nafter'
		expect(shaped(text)).toEqual([
			['marker', '-'],
			['marker', '2.'],
			['link', 'https://example.com/a'],
			['code', '```ts\n- not a mark\n```'],
		])
		expect(shaped('```\nstill open')).toEqual([['code', '```\nstill open']])
	})

	it('never changes a character, and leaves plain words alone', () => {
		for (const text of [
			'',
			'a - b, 3.5 and -5',
			'x\n\n```\n\n```\n\n',
			'[y](https://example.com) - z\n  * w',
		])
			expect(
				draftShape(text)
					.map((piece) => piece.text)
					.join(''),
			).toBe(text)
		expect(shaped('a - b, 3.5 and -5\n-\n1999.')).toEqual([])
	})
})

describe('Enter in a fenced block', () => {
	const enter = (value: string, more: Partial<ComposerKeyInput> = {}) =>
		decideComposerKey({
			key: 'Enter',
			code: 'Enter',
			shiftKey: false,
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			composing: false,
			value,
			selectionStart: value.length,
			selectionEnd: value.length,
			hasDraft: true,
			editableQueued: false,
			editingPending: false,
			hasHistory: false,
			walking: false,
			canHold: false,
			...more,
		}).action

	it('adds a line inside the block and sends after it', () => {
		expect(enter('```ts')).toBe('none')
		expect(enter('```ts\nconst a = 1')).toBe('none')
		expect(enter('```ts\nconst a = 1\n```')).toBe('send')
		expect(enter('words')).toBe('send')
		expect(caretInCode('```\na\n```', 5)).toBe(true)
		expect(caretInCode('```\na\n```', 0)).toBe(false)
	})

	it('still sends with Ctrl or Cmd held', () => {
		expect(enter('```ts\nx', { metaKey: true, mac: true })).toBe('send')
		expect(enter('```ts\nx', { ctrlKey: true })).toBe('send')
	})
})

describe('a fence inside a longer fence', () => {
	const open = '````md\n```ts\nconst a = 1\n```\nstill inside'

	it('is a line of the block, so Enter still adds a line there', () => {
		expect(caretInCode(open, open.length)).toBe(true)
		expect(draftShape(open)).toEqual([{ text: open, kind: 'code' }])
		const closed = `${open}\n\`\`\`\`\nafter`
		expect(caretInCode(closed, closed.length)).toBe(false)
	})
})
