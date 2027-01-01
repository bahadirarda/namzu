import { describe, expect, it, vi } from 'vitest'
import { type EarlyKey, EarlyKeys, PlacelessWords, typeInto, wordsOf } from './early-keys.js'

const key = (pressed: string, more: Partial<KeyboardEvent> = {}) =>
	({
		key: pressed,
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		shiftKey: false,
		repeat: false,
		keyCode: 0,
		isComposing: false,
		getModifierState: () => false,
		...more,
	}) as KeyboardEvent

const ONE: EarlyKey = { erase: 'character' }
/** Enter as a person presses it, with what is held down besides. */
const enter = (held: Partial<KeyboardEvent> = {}) => ({
	enter: { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held },
})
const pasted = (text: string) => ({ getData: () => text, files: [] }) as unknown as DataTransfer

const setup = (mac = true) => {
	const left = vi.fn()
	const early = new EarlyKeys(left, mac)
	const type = (...keys: string[]) => keys.map((one) => early.take(key(one)))
	return { early, left, type }
}

describe('keys typed right after a press', () => {
	it('are kept for the conversation pressed, in their order, and handed over once', () => {
		const { early, type } = setup()
		early.begin(1, 'row', 'b')
		expect(type('h', 'i', ' ', 'x', 'Backspace', 'Enter')).toEqual(Array(6).fill(true))
		expect(early.drawn('a')).toBe(false)
		expect(early.drawn(undefined)).toBe(false)
		expect(early.drawn('b')).toBe(true)
		expect(early.hand()).toEqual([{ text: 'hi x' }, ONE, enter()])
		expect(early.drawn('b')).toBe(false)
		expect(type('y')).toEqual([false])
	})

	it('go to whichever box the way leaves in front where no conversation is known yet', () => {
		const { early, type } = setup()
		early.begin(1, 'row')
		type('a')
		expect(early.drawn(undefined)).toBe(false)
		expect(early.drawn('made')).toBe(true)
		expect(early.hand()).toEqual([{ text: 'a' }])
	})

	it('leave shortcuts, arrows and a composing input method alone', () => {
		const { early } = setup()
		early.begin(1, 'row', 'b')
		expect(early.take(key('k', { metaKey: true }))).toBe(false)
		expect(early.take(key('ArrowDown'))).toBe(false)
		expect(early.take(key('Process', { keyCode: 229 }))).toBe(false)
		expect(early.take(key('Dead'))).toBe(false)
		expect(early.hand()).toEqual([])
	})

	it('take the ways to erase with them, and Enter with what is held down besides', () => {
		const { early, type } = setup()
		early.begin(1, 'row', 'b')
		type('a')
		expect(early.take(key('Backspace', { altKey: true }))).toBe(true)
		expect(early.take(key('Backspace', { metaKey: true }))).toBe(true)
		expect(early.take(key('Delete'))).toBe(true)
		expect(early.take(key('@', { altKey: true }))).toBe(true)
		expect(early.take(key('Enter', { metaKey: true }))).toBe(true)
		expect(early.hand()).toEqual([
			{ text: 'a' },
			{ erase: 'word' },
			{ erase: 'line' },
			{ text: '@' },
			enter({ metaKey: true }),
		])
		const other = setup(false).early
		other.begin(1, 'row', 'b')
		other.take(key('Backspace', { ctrlKey: true }))
		expect(other.take(key('a', { altKey: true }))).toBe(false)
		expect(other.hand()).toEqual([{ erase: 'word' }])
	})

	it('take what is pasted with them, and only while they are kept', () => {
		const { early, type } = setup()
		const data = pasted('from elsewhere')
		expect(early.paste(data)).toBe(false)
		early.begin(1, 'row', 'b')
		type('a')
		expect(early.paste(data)).toBe(true)
		expect(early.hand()).toEqual([{ text: 'a' }, { paste: data }])
	})

	it('wait for their box while it is drawn closed, also once the way is over', () => {
		const { early, left, type } = setup()
		early.begin(1, 'row', 'b')
		type('a')
		early.over(1)
		expect(early.drawn('b', true)).toBe(false)
		expect(type('c')).toEqual([true])
		expect(early.drawn('b')).toBe(true)
		expect(early.hand()).toEqual([{ text: 'ac' }])
		expect(left).not.toHaveBeenCalled()
	})

	it('do not take the Enter that pressed the row for a message', () => {
		const { early, type } = setup()
		early.begin(1, 'row', 'b')
		expect(early.take(key('Enter', { repeat: true }))).toBe(true)
		expect(early.take(key('Enter'))).toBe(true)
		type('a')
		expect(early.take(key('Enter', { repeat: true }))).toBe(true)
		expect(early.take(key('Enter', { shiftKey: true }))).toBe(true)
		expect(early.hand()).toEqual([{ text: 'a' }, { text: '\n' }])
	})

	it('are only those that the row pressed, the box or nothing would get', () => {
		const { early } = setup()
		early.begin(1, 'row', 'b')
		expect(early.waits()).toBe(true)
		expect(early.waits('row')).toBe(true)
		expect(early.waits('search')).toBe(false)
		early.letGo()
		expect(early.waits()).toBe(false)
	})

	it('stay with the conversation they were typed for once another is pressed', () => {
		const { early, left, type } = setup()
		early.begin(1, 'row', 'b')
		type('f', 'o', 'r', 'b', 'Enter')
		early.begin(2, 'row', 'c')
		expect(left).toHaveBeenCalledExactlyOnceWith('forb', 'b')
		expect(early.hand()).toEqual([])
	})

	it('are not kept any longer once the way is over and its box is not drawn', () => {
		const { early, left, type } = setup()
		early.begin(1, 'row', 'b')
		type('a')
		early.over(7)
		expect(early.drawn('a')).toBe(false)
		early.over(1)
		expect(type('c')).toEqual([true])
		expect(early.drawn('a')).toBe(false)
		expect(left).toHaveBeenCalledExactlyOnceWith('ac', 'b')
		expect(type('d')).toEqual([false])
	})

	it('say nothing where nothing was typed', () => {
		const { early, left } = setup()
		early.begin(1, 'row', 'b')
		early.end()
		expect(left).not.toHaveBeenCalled()
	})
})

it('leaves the words without what Enter would have done', () => {
	expect(wordsOf([{ text: 'ab' }, ONE, enter(), { text: 'c' }])).toBe('ac')
	expect(wordsOf([{ text: 'hello wrold ' }, { erase: 'word' }, { text: 'world' }])).toBe(
		'hello world',
	)
	expect(wordsOf([{ text: 'one\ntwo words' }, { erase: 'line' }])).toBe('one\n')
	expect(wordsOf([{ paste: pasted('a\r\nb') }, ONE])).toBe('a\n')
})

it('keeps words for a conversation no pane has until one gets it, and hands them over once', () => {
	const placeless = new PlacelessWords()
	const heard = vi.fn()
	const leave = placeless.subscribe(heard)
	placeless.keep('b', 'hel')
	placeless.keep('b', 'lo')
	expect(heard).toHaveBeenCalledTimes(2)
	expect(placeless.count).toBe(2)
	expect(placeless.take(['a'])).toEqual([])
	expect(placeless.take(['a', 'b'])).toEqual([['b', 'hello']])
	expect(placeless.take(['b'])).toEqual([])
	leave()
	placeless.keep('c', 'x')
	expect(heard).toHaveBeenCalledTimes(2)
})

describe('typing them into the box', () => {
	/** A box that edits as the browser does; `sends` says what its own Enter does with its words. */
	const box = (value = '', sends = true) => {
		const done: string[] = []
		const field = {
			value,
			maxLength: 100,
			from: 0,
			ownerDocument: {
				dispatchEvent: () => true,
				execCommand: (command: string, _ui: boolean, text = '') => {
					done.push(command === 'insertText' ? text : command)
					const end = field.value.length
					const from = command === 'delete' && field.from === end ? end - 1 : field.from
					field.value = field.value.slice(0, Math.max(0, from)) + text
					field.from = field.value.length
					return true
				},
			},
			focus: () => done.push('focus'),
			setSelectionRange: (at: number) => {
				field.from = at
			},
			setRangeText: (text: string) => {
				field.value += text
				field.from = field.value.length
			},
			dispatchEvent: (event: Event & Partial<KeyboardEvent & InputEvent>) => {
				done.push([event.type, event.metaKey && 'meta', event.inputType].filter(Boolean).join(' '))
				if (event.type === 'paste') return true
				if (sends && event.type === 'keydown') {
					field.value = ''
					field.from = 0
				}
				return !sends
			},
		}
		return { done, field: field as unknown as HTMLTextAreaElement }
	}
	const event = class extends Event {
		constructor(type: string, { bubbles, cancelable, ...init }: EventInit) {
			super(type, { bubbles, cancelable })
			Object.assign(this, init)
		}
	}
	for (const name of ['KeyboardEvent', 'ClipboardEvent', 'InputEvent']) vi.stubGlobal(name, event)

	it('goes after the words the box holds, and Enter presses the box', () => {
		const empty = box()
		expect(typeInto(empty.field, [{ text: 'hi' }, ONE, enter(), { text: 'next' }])).toBe(true)
		expect(empty.done).toEqual(['focus', 'hi', 'delete', 'keydown', 'next'])
		expect(empty.field.value).toBe('next')
	})

	it('does not press Enter on words that were not on screen, or on a command, and types on', () => {
		const kept = box('kept ')
		expect(typeInto(kept.field, [{ text: 'abc' }, enter(), { text: 'def' }, enter()])).toBe(false)
		expect(kept.done).toEqual(['focus', 'abc', 'def'])
		expect(kept.field.value).toBe('kept abcdef')
		const command = box()
		expect(typeInto(command.field, [{ text: '!ls' }, enter(), { text: ' -a' }])).toBe(false)
		expect(command.done).toEqual(['focus', '!', 'ls', ' -a'])
	})

	it('breaks the line where Enter does that, and a key held with it adds nothing', () => {
		const lines = box('', false)
		expect(typeInto(lines.field, [{ text: 'a' }, enter(), { text: 'b' }])).toBe(true)
		expect(lines.field.value).toBe('a\nb')
		const chord = box('', false)
		typeInto(chord.field, [{ text: 'a' }, enter({ metaKey: true })])
		expect(chord.done).toEqual(['focus', 'a', 'keydown meta'])
		expect(chord.field.value).toBe('a')
	})

	it('erases words as the box does, and puts a paste in as a paste', () => {
		const { field, done } = box('kept ')
		typeInto(field, [
			{ text: 'hello wrold' },
			{ erase: 'word' },
			{ paste: pasted('world\r\n!') },
			{ text: '.' },
		])
		expect(field.value).toBe('kept hello world\n!.')
		expect(done).toEqual(['focus', 'hello wrold', 'delete', 'paste', 'input insertFromPaste', '.'])
	})
})
