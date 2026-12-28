import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyEvent, emptyThread } from '../shared/projection.js'
import type { ChatMessage } from '../shared/protocol.js'
import {
	type EditingMessage,
	EditingMessageContext,
	MessageEditor,
	editorKey,
	leftEdit,
	refusedTry,
} from './editing-message.js'
import { MemoryNode, all, installMemoryPage, reactProps } from './memory-page.test-support.js'
import type { PasteRange } from './paste-ranges.js'
import { Transcript } from './transcript.js'

const press = (key: string, more: Partial<Parameters<typeof editorKey>[0]> = {}) => ({
	key,
	shiftKey: false,
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	composing: false,
	...more,
})

describe('what an editor says went wrong', () => {
	const html = (state: EditingMessage, refused?: boolean) =>
		renderToStaticMarkup(
			createElement(MessageEditor, {
				editing: state,
				ran: false,
				refused,
				onChange: () => {},
				onSave: () => {},
				onCancel: () => {},
			}),
		)

	it('says the last try did not go, until the next one is on its way', () => {
		expect(html(editing('a'), true)).toContain('Not sent')
		expect(html(editing('a', { sending: true }), true)).not.toContain('Not sent')
		expect(html(editing('a'))).not.toContain('Not sent')
	})

	it('names a file it has to leave out', () => {
		expect(html(editing('a', { missing: ['photo.png'] }))).toContain(
			'Couldn’t bring back photo.png. Sending leaves it out.',
		)
		expect(html(editing('a'))).not.toContain('bring back')
	})
})

describe('the keys of the editor', () => {
	it('saves on Enter and leaves on Escape; Shift adds a line', () => {
		expect(editorKey(press('Enter'), 'a')).toBe('save')
		expect(editorKey(press('Escape'), 'a')).toBe('cancel')
		expect(editorKey(press('Enter', { shiftKey: true }), 'a')).toBeUndefined()
		expect(editorKey(press('Enter', { composing: true }), 'a')).toBeUndefined()
		expect(editorKey(press('Escape', { composing: true }), 'a')).toBeUndefined()
	})

	it('follows the choice for Enter, and Ctrl or Cmd with Enter always saves', () => {
		expect(editorKey(press('Enter'), 'one', 'multiline')).toBe('save')
		expect(editorKey(press('Enter'), 'one\ntwo', 'multiline')).toBeUndefined()
		expect(editorKey(press('Enter'), 'one', 'always')).toBeUndefined()
		expect(editorKey(press('Enter', { metaKey: true }), 'one\ntwo', 'always')).toBe('save')
		expect(editorKey(press('Enter', { ctrlKey: true }), 'one', 'always')).toBe('save')
	})
})

const editing = (value: string, more: Partial<EditingMessage> = {}): EditingMessage => ({
	messageId: 'live:1',
	original: 'Where is the row limit?',
	value,
	references: [],
	pasted: [],
	files: [],
	...more,
})

const editor = (state: EditingMessage, ran = false) =>
	createElement(MessageEditor, {
		editing: state,
		ran,
		onChange: () => {},
		onSave: () => {},
		onCancel: () => {},
	})

describe('an edit whose message is no longer the last one', () => {
	const said = (messageId: string, text: string, more: Partial<ChatMessage> = {}): ChatMessage => ({
		role: 'user',
		text,
		messageId,
		...more,
	})
	const original = said('live:1', 'Where is the row limit?')
	const reply: ChatMessage = { role: 'assistant', text: 'Here.', messageId: 'a1' }

	it('gives back the changed words when another message was sent past them', () => {
		const talk = [original, reply, said('live:2', 'Something else')]
		expect(leftEdit(editing('New words'), talk)).toEqual({ words: 'New words' })
		// A try the engine refused put nothing in the message's place.
		expect(leftEdit(editing('New words', { sent: 'New words' }), talk)).toEqual({
			words: 'New words',
		})
	})

	it('goes on while its message is the last, or the new words are on their way', () => {
		const refused = said('live:2', 'Something else', { unsent: true })
		expect(leftEdit(editing('New words'), [original, reply])).toBeUndefined()
		expect(leftEdit(editing('New words'), [original, reply, refused])).toBeUndefined()
		expect(leftEdit(editing('New words'), [])).toBeUndefined()
		expect(
			leftEdit(editing('New words', { sending: true }), [said('live:2', 'New words')]),
		).toBeUndefined()
	})

	it('waits while the words sent in its place may still be refused', () => {
		const sentHere = (id: string) => (id === 'live:2' ? 'live:1' : undefined)
		const sent = editing('New words', { sent: 'New words' })
		const onItsWay = said('live:2', 'New words')
		expect(leftEdit(sent, [original, reply, onItsWay], sentHere)).toBeUndefined()
		// Refused, the message is the last one again and the editor comes back with the words.
		expect(
			leftEdit(sent, [original, reply, { ...onItsWay, unsent: true }], sentHere),
		).toBeUndefined()
	})

	it('knows a refused try, whose words then count as not sent', () => {
		const sentHere = (id: string) => (id === 'live:2' ? 'live:1' : undefined)
		const sent = editing('New words', { sent: 'New words' })
		const unsent = said('live:2', 'New words', { unsent: true })
		expect(refusedTry(sent, [original, reply, unsent], sentHere)).toBe(true)
		expect(refusedTry({ ...sent, sending: true }, [original, reply, unsent], sentHere)).toBe(false)
		expect(refusedTry(sent, [original, reply, said('live:2', 'New words')], sentHere)).toBe(false)
		expect(refusedTry(editing('New words'), [original, reply, unsent], sentHere)).toBe(false)
		// A rewind then takes the message out: refused words are still to be kept.
		expect(leftEdit({ ...sent, sent: undefined }, [said('live:3', 'Other')], sentHere)).toEqual({
			words: 'New words',
		})
	})

	it('has no words to give back once they replaced the message, or when nothing was changed', () => {
		const replaced = [said('live:2', 'New words')]
		const sentHere = (id: string) => (id === 'live:2' ? 'live:1' : undefined)
		expect(leftEdit(editing('New words', { sent: 'New words' }), replaced)).toEqual({ words: '' })
		expect(leftEdit(editing('New words'), replaced, sentHere)).toEqual({ words: '' })
		// A message sent after the one that took its place ends the edit, the old one still there.
		expect(
			leftEdit(
				editing('New words'),
				[original, reply, ...replaced, said('live:3', 'Next')],
				sentHere,
			),
		).toEqual({ words: '' })
		expect(
			leftEdit(editing('Where is the row limit?'), [original, reply, said('live:2', 'Next')]),
		).toEqual({ words: '' })
		// Replaced from another window: what was written here was never sent.
		expect(leftEdit(editing('New words'), replaced)).toEqual({ words: 'New words' })
	})
})

describe('the editor', () => {
	it('says what sending does, and that done work stays done only where there was some', () => {
		const html = renderToStaticMarkup(editor(editing('new words')))
		expect(html).toContain('Sending replaces this message and its reply.')
		expect(html).not.toContain('is not undone')
		expect(renderToStaticMarkup(editor(editing('new words'), true))).toContain('is not undone')
	})

	it('has nothing to send when emptied of words and files, or while it is sending', () => {
		const send = (state: EditingMessage) =>
			/<button[^>]*disabled=""[^>]*>Send<\/button>/.test(renderToStaticMarkup(editor(state)))
		expect(send(editing('   '))).toBe(true)
		expect(send(editing('words', { sending: true }))).toBe(true)
		expect(send(editing('words'))).toBe(false)
		expect(
			send(
				editing('', {
					files: [{ id: 'a', name: 'a.txt', kind: 'text', size: 1, mediaType: 'text/plain' }],
				}),
			),
		).toBe(false)
	})

	it('stands where the message’s bubble was, with no row under it', () => {
		let thread = applyEvent(emptyThread(), {
			kind: 'prompt',
			sessionId: 's',
			prompt: 'Where is the row limit?',
			messageId: 'live:1',
		})
		thread = applyEvent(thread, {
			kind: 'update',
			projectId: 'p',
			sessionId: 's',
			update: { kind: 'turn_ended', stopReason: 'end_turn' },
		})
		const draw = (value: { messageId: string; editor: string } | null) =>
			renderToStaticMarkup(
				createElement(
					EditingMessageContext.Provider,
					{ value },
					createElement(Transcript, {
						thread,
						renderPromptAction: () => createElement('span', null, 'ROW'),
					}),
				),
			)
		expect(draw(null)).toContain('ROW')
		const edited = draw({ messageId: 'live:1', editor: 'THE EDITOR' })
		expect(edited).toContain('THE EDITOR')
		expect(edited).not.toContain('person-text')
		expect(edited).not.toContain('ROW')
		expect(draw({ messageId: 'other', editor: 'THE EDITOR' })).not.toContain('THE EDITOR')
	})
})

describe('the cursor when an editor appears', () => {
	afterEach(() => vi.unstubAllGlobals())

	/** Draws the editor on a page, with a dialog open over it or not, and says who has the cursor. */
	async function tookCursor(state: EditingMessage, dialogOpen: boolean) {
		const body = installMemoryPage()
		const dialog = { getClientRects: () => [{}] }
		Object.assign(document, { querySelectorAll: () => (dialogOpen ? [dialog] : []) })
		const focus = vi.spyOn(MemoryNode.prototype, 'focus')
		const root = createRoot(body as unknown as HTMLElement)
		await act(async () => flushSync(() => root.render(editor(state))))
		const took = focus.mock.calls.length > 0
		focus.mockRestore()
		await act(async () => flushSync(() => root.unmount()))
		return took
	}

	it('is taken by a press on Edit, and by an edit a restart brought back when nothing is open', async () => {
		expect(await tookCursor(editing('a'), true)).toBe(true)
		expect(await tookCursor(editing('a', { restored: true }), false)).toBe(true)
	})

	it('stays in an open dialog when a restart brings an edit back', async () => {
		expect(await tookCursor(editing('a', { restored: true }), true)).toBe(false)
	})
})

describe('what was pasted into the editor', () => {
	afterEach(() => vi.unstubAllGlobals())

	/** The editor on a page, with its words kept as the app keeps them. */
	async function typing(start: string) {
		const body = installMemoryPage()
		const root = createRoot(body as unknown as HTMLElement)
		let state = editing(start)
		const draw = () =>
			act(async () =>
				flushSync(() =>
					root.render(
						createElement(MessageEditor, {
							editing: state,
							ran: false,
							onChange: (value: string, pasted: readonly PasteRange[]) => {
								state = { ...state, value, pasted }
							},
							onSave: () => {},
							onCancel: () => {},
						}),
					),
				),
			)
		await draw()
		const box = () => {
			const node = all(body).find((item) => item.tagName === 'TEXTAREA')
			if (!node) throw new Error('no box')
			return reactProps(node)
		}
		const change = async (value: string) => {
			box().onChange?.({ target: { value } })
			await draw()
		}
		return {
			pasted: () => state.pasted.map((range) => state.value.slice(range.start, range.end)),
			type: change,
			/** `text` pasted at `at`, as the browser tells it: the paste, then the new words. */
			async paste(text: string, at = state.value.length) {
				box().onPaste?.({
					clipboardData: { getData: () => text },
					currentTarget: { selectionStart: at },
				})
				await change(state.value.slice(0, at) + text + state.value.slice(at))
			},
			unmount: () => act(async () => flushSync(() => root.unmount())),
		}
	}

	const log = 'row 1 failed\nrow 2 failed\nrow 3 failed\n'.repeat(20)

	it('is still known as pasted after words are typed around it', async () => {
		const box = await typing('Why? ')
		await box.paste(log)
		expect(box.pasted()).toEqual([log])
		await box.type(`So why? ${log}`)
		expect(box.pasted()).toEqual([log])
		await box.unmount()
	})

	it('is not claimed for a few words, nor for what was typed', async () => {
		const box = await typing('Why? ')
		await box.paste('this one')
		await box.type('Why? this one and that one')
		expect(box.pasted()).toEqual([])
		await box.unmount()
	})
})
