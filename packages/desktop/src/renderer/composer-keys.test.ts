import { describe, expect, it } from 'vitest'
import { type ComposerKeyInput, decideComposerKey, isComposing } from './composer-keys.js'

const input = (overrides: Partial<ComposerKeyInput> = {}): ComposerKeyInput => ({
	key: 'Enter',
	shiftKey: false,
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	composing: false,
	value: '',
	selectionStart: 0,
	selectionEnd: 0,
	hasDraft: false,
	editableQueued: false,
	editingPending: false,
	hasHistory: false,
	walking: false,
	canHold: false,
	...overrides,
})

describe('Enter', () => {
	it('sends, and Shift+Enter adds a line', () => {
		expect(decideComposerKey(input()).action).toBe('send')
		expect(decideComposerKey(input({ shiftKey: true })).action).toBe('none')
	})

	it('holds the message with Ctrl+Enter or Cmd+Enter while a reply can take it', () => {
		for (const chord of [{ ctrlKey: true }, { metaKey: true }]) {
			expect(decideComposerKey(input({ ...chord, canHold: true })).action).toBe('queue')
		}
	})

	it('sends with the chord when nothing can be held, so the chord never does nothing', () => {
		expect(decideComposerKey(input({ ctrlKey: true, canHold: false })).action).toBe('send')
	})

	it('does not hold on Shift+Ctrl+Enter', () => {
		expect(decideComposerKey(input({ ctrlKey: true, shiftKey: true, canHold: true })).action).toBe(
			'none',
		)
	})
})

describe('input methods', () => {
	it('gives every key to a composing input method, including the legacy key code', () => {
		for (const key of ['Enter', 'ArrowUp', 'ArrowDown', 'Tab']) {
			expect(
				decideComposerKey(
					input({ key, composing: true, hasHistory: true, walking: true, canHold: true }),
				).action,
			).toBe('none')
		}
		expect(isComposing({ isComposing: true })).toBe(true)
		expect(isComposing({ keyCode: 229 })).toBe(true)
		expect(isComposing({ nativeEvent: { isComposing: false, keyCode: 229 } })).toBe(true)
		expect(isComposing({ keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(
			false,
		)
	})
})

describe('Tab', () => {
	it('holds the message only when it can be held', () => {
		expect(decideComposerKey(input({ key: 'Tab', canHold: true })).action).toBe('queue')
		expect(decideComposerKey(input({ key: 'Tab' })).action).toBe('none')
		expect(decideComposerKey(input({ key: 'Tab', canHold: true, shiftKey: true })).action).toBe(
			'none',
		)
	})
})

describe('ArrowUp', () => {
	it('takes the newest waiting message back from an empty box before it recalls history', () => {
		expect(
			decideComposerKey(input({ key: 'ArrowUp', editableQueued: true, hasHistory: true })).action,
		).toBe('edit-queued')
	})

	it('recalls history when no message waits, or one is already being edited', () => {
		expect(decideComposerKey(input({ key: 'ArrowUp', hasHistory: true }))).toEqual({
			action: 'recall',
			direction: 'older',
		})
		expect(
			decideComposerKey(
				input({ key: 'ArrowUp', editableQueued: true, editingPending: true, hasHistory: true }),
			).action,
		).toBe('recall')
	})

	it('does nothing without history, or with a modifier', () => {
		expect(decideComposerKey(input({ key: 'ArrowUp' })).action).toBe('none')
		expect(
			decideComposerKey(input({ key: 'ArrowUp', hasHistory: true, altKey: true })).action,
		).toBe('none')
	})

	it('moves the caret first in a draft the person is typing', () => {
		const typing = input({
			key: 'ArrowUp',
			hasHistory: true,
			hasDraft: true,
			value: 'one\ntwo',
			selectionStart: 7,
			selectionEnd: 7,
		})
		expect(decideComposerKey(typing).action).toBe('none')
		expect(decideComposerKey({ ...typing, selectionStart: 0, selectionEnd: 0 }).action).toBe(
			'recall',
		)
	})
})

describe('ArrowDown', () => {
	it('walks forward only while a recalled message is in the box', () => {
		const down = input({
			key: 'ArrowDown',
			hasHistory: true,
			value: 'old',
			selectionStart: 3,
			selectionEnd: 3,
		})
		expect(decideComposerKey(down).action).toBe('none')
		expect(decideComposerKey({ ...down, walking: true })).toEqual({
			action: 'recall',
			direction: 'newer',
		})
	})

	it('moves through a long wrapped recalled message first, up and down', () => {
		const paragraph = 'word '.repeat(120).trim()
		const walkingIn = input({
			key: 'ArrowUp',
			walking: true,
			hasHistory: true,
			value: paragraph,
			selectionStart: paragraph.length,
			selectionEnd: paragraph.length,
		})
		expect(decideComposerKey(walkingIn).action).toBe('none')
		expect(decideComposerKey({ ...walkingIn, selectionStart: 0, selectionEnd: 0 }).action).toBe(
			'recall',
		)
		const down = { ...walkingIn, key: 'ArrowDown', selectionStart: 100, selectionEnd: 100 }
		expect(decideComposerKey(down).action).toBe('none')
		expect(
			decideComposerKey({
				...down,
				selectionStart: paragraph.length,
				selectionEnd: paragraph.length,
			}).action,
		).toBe('recall')
	})

	it('moves through the lines of a recalled message first', () => {
		const down = input({
			key: 'ArrowDown',
			walking: true,
			value: 'one\ntwo',
			selectionStart: 1,
			selectionEnd: 1,
		})
		expect(decideComposerKey(down).action).toBe('none')
	})
})

describe('a list above the box', () => {
	it('takes the arrows, Enter, Tab and Esc while it is open, and nothing while it is closed', () => {
		expect(decideComposerKey(input({ key: 'ArrowDown', menu: 'slash' }))).toEqual({
			action: 'menu',
			step: 'down',
		})
		expect(decideComposerKey(input({ key: 'Enter', menu: 'mention' }))).toEqual({
			action: 'menu',
			step: 'pick',
		})
		expect(decideComposerKey(input({ key: 'Tab', menu: 'slash', canHold: true }))).toEqual({
			action: 'menu',
			step: 'pick',
		})
		expect(decideComposerKey(input({ key: 'Escape', menu: 'slash' }))).toEqual({
			action: 'menu',
			step: 'close',
		})
		expect(decideComposerKey(input({ key: 'Enter', menu: null })).action).toBe('send')
	})

	it('leaves Ctrl+Enter and typing to the box, and lets an input method keep its keys', () => {
		expect(
			decideComposerKey(input({ key: 'Enter', ctrlKey: true, menu: 'slash', canHold: true }))
				.action,
		).toBe('queue')
		expect(decideComposerKey(input({ key: 'a', menu: 'slash' })).action).toBe('none')
		expect(decideComposerKey(input({ key: 'Enter', menu: 'slash', composing: true })).action).toBe(
			'none',
		)
	})
})

describe('the add-files chord', () => {
	it('is Ctrl+U, or Cmd+U on a Mac, and only where files can be added', () => {
		expect(decideComposerKey(input({ key: 'u', ctrlKey: true, canAttach: true })).action).toBe(
			'attach',
		)
		expect(decideComposerKey(input({ key: 'u', ctrlKey: true, canAttach: false })).action).toBe(
			'none',
		)
		expect(
			decideComposerKey(input({ key: 'u', metaKey: true, canAttach: true, mac: true })).action,
		).toBe('attach')
		expect(
			decideComposerKey(input({ key: 'u', ctrlKey: true, canAttach: true, mac: true })).action,
		).toBe('none')
		expect(decideComposerKey(input({ key: 'u', canAttach: true })).action).toBe('none')
	})
})

describe('a suggested next message', () => {
	const idle = { running: false, rtl: false }
	it('is taken by the forward arrow from an empty box', () => {
		expect(decideComposerKey(input({ key: 'ArrowRight', suggestion: idle })).action).toBe(
			'accept-suggestion',
		)
	})

	it('is taken by the back arrow in right-to-left text, and not by the forward one', () => {
		const rtl = { running: false, rtl: true }
		expect(decideComposerKey(input({ key: 'ArrowLeft', suggestion: rtl })).action).toBe(
			'accept-suggestion',
		)
		expect(decideComposerKey(input({ key: 'ArrowRight', suggestion: rtl })).action).toBe('none')
		expect(decideComposerKey(input({ key: 'ArrowLeft', suggestion: idle })).action).toBe('none')
	})

	it('is taken by Tab only while no reply is running', () => {
		expect(decideComposerKey(input({ key: 'Tab', suggestion: idle })).action).toBe(
			'accept-suggestion',
		)
		// During a reply Tab still holds the message.
		expect(
			decideComposerKey(
				input({ key: 'Tab', canHold: true, suggestion: { running: true, rtl: false } }),
			).action,
		).toBe('queue')
		expect(
			decideComposerKey(input({ key: 'Tab', suggestion: { running: true, rtl: false } })).action,
		).toBe('none')
	})

	it('is not taken with a modifier, with text in the box, or when none is showing', () => {
		for (const modifier of [
			{ shiftKey: true },
			{ metaKey: true },
			{ ctrlKey: true },
			{ altKey: true },
		]) {
			expect(
				decideComposerKey(input({ key: 'ArrowRight', suggestion: idle, ...modifier })).action,
			).toBe('none')
			expect(
				decideComposerKey(input({ key: 'Tab', suggestion: idle, ...modifier })).action,
			).not.toBe('accept-suggestion')
		}
		expect(
			decideComposerKey(input({ key: 'ArrowRight', suggestion: idle, value: 'a', hasDraft: true }))
				.action,
		).toBe('none')
		expect(decideComposerKey(input({ key: 'ArrowRight' })).action).toBe('none')
		expect(decideComposerKey(input({ key: 'Tab' })).action).toBe('none')
	})

	it('leaves an input method that is composing alone', () => {
		expect(
			decideComposerKey(input({ key: 'ArrowRight', suggestion: idle, composing: true })).action,
		).toBe('none')
	})
})

describe('the choice for when Enter sends', () => {
	it('never sends on a bare Enter where Enter only adds a line', () => {
		for (const canHold of [false, true]) {
			const chosen = { enterBehavior: 'always' as const, canHold }
			expect(decideComposerKey(input(chosen)).action).toBe('none')
			expect(decideComposerKey(input({ ...chosen, ctrlKey: true })).action).toBe('send')
		}
	})

	it('sends one line on Enter, and adds a line to a message of several', () => {
		const chosen = { enterBehavior: 'multiline' as const }
		expect(decideComposerKey(input({ ...chosen, value: 'one' })).action).toBe('send')
		expect(decideComposerKey(input({ ...chosen, value: 'one\ntwo' })).action).toBe('none')
		expect(decideComposerKey(input({ ...chosen, value: 'one\ntwo', metaKey: true })).action).toBe(
			'send',
		)
	})

	it('does the other thing once with the chord during a reply, where sending queues', () => {
		const queues = { followUp: 'queue' as const, canHold: true, ctrlKey: true }
		expect(decideComposerKey(input(queues)).action).toBe('steer')
		expect(decideComposerKey(input({ ...queues, ctrlKey: false })).action).toBe('send')
		// Where the chord is what sends, Shift is held too, so sending never steers by accident.
		const chord = { ...queues, enterBehavior: 'always' as const }
		expect(decideComposerKey(input(chord)).action).toBe('send')
		expect(decideComposerKey(input({ ...chord, shiftKey: true })).action).toBe('steer')
	})
})
