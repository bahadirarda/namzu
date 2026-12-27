import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { commandBindings, shortcutConflict } from '../shared/commands.js'
import { useMessageSearch } from './composer-history-search-line.js'
import {
	type MessageSearch,
	beginSearch,
	searchEntries,
	searchKey,
	searchReport,
	searchText,
} from './composer-history-search.js'
import { formatReferenceDraft } from './line-reference.js'

const user = (text: string) => ({ role: 'user' as const, text })
const reply = (text: string) => ({ role: 'assistant' as const, text })

const press = (key: string, held: { ctrl?: boolean; meta?: boolean; alt?: boolean } = {}) => ({
	key,
	ctrlKey: held.ctrl === true,
	metaKey: held.meta === true,
	altKey: held.alt === true,
	composing: false,
})

/** The search after these keys; 'again' is the chord that started it. */
function typed(search: MessageSearch, ...keys: string[]): MessageSearch {
	let now = search
	for (const key of keys) {
		const result = searchKey(now, press(key === 'again' ? 'r' : key), key === 'again')
		if (result.action !== 'look') throw new Error(`${key} ended the search`)
		now = result.search
	}
	return now
}

const entries = ['run the tests', 'Fix the flaky TEST', 'write a haiku']
const begun = () => beginSearch(entries, 'half a draft', [2, 4])

describe('earlier messages', () => {
	it('are the person’s own, newest first, each once, however long the conversation', () => {
		const many = Array.from({ length: 300 }, (_, at) => user(`message ${at}`))
		expect(searchEntries([user('old'), reply('a'), user('  '), user('new'), user('old')])).toEqual([
			'old',
			'new',
		])
		expect(searchEntries(many)).toHaveLength(300)
		expect(searchEntries(many).at(-1)).toBe('message 0')
	})

	it('are the words without the blocks a message carried, which the box would take apart', () => {
		const quoted = formatReferenceDraft('look at this', [
			{ path: '', start: 0, end: 0, excerpt: 'earlier words', quote: true },
		])
		expect(quoted).not.toBe('look at this')
		expect(searchEntries([user(quoted)])).toEqual(['look at this'])
	})
})

describe('the search', () => {
	it('keeps the draft in the box until something is typed, then shows the newest match', () => {
		expect(searchText(begun())).toBe('half a draft')
		expect(searchText(typed(begun(), 't', 'e', 's', 't'))).toBe('run the tests')
	})

	it('goes to the next older match on the chord and Up, and back on Down, whatever the case', () => {
		const found = typed(begun(), 't', 'e', 's', 't')
		expect(searchText(typed(found, 'again'))).toBe('Fix the flaky TEST')
		expect(searchText(typed(found, 'ArrowUp', 'ArrowDown'))).toBe('run the tests')
	})

	it('says there is no match and leaves the box as it was', () => {
		const older = typed(begun(), 't', 'e', 's', 't', 'again', 'again')
		expect(older.failed).toBe(true)
		expect(searchText(older)).toBe('Fix the flaky TEST')
		expect(searchReport(older)).toBe('Search earlier messages: test, no match')
		const none = typed(begun(), 'z')
		expect(searchText(none)).toBe('half a draft')
		expect(none.failed).toBe(true)
	})

	it('counts the match from the newest among all messages', () => {
		expect(searchReport(typed(begun(), 'h', 'a', 'i'))).toBe(
			'Search earlier messages: hai, match 3 of 3',
		)
	})

	it('shows the draft again when the query is emptied, and cancels on one Backspace more', () => {
		const emptied = typed(begun(), 'h', 'Backspace')
		expect(searchText(emptied)).toBe('half a draft')
		expect(searchKey(emptied, press('Backspace'), false)).toEqual({
			action: 'cancel',
		})
		expect(searchKey(emptied, press('Escape'), false)).toEqual({
			action: 'cancel',
		})
	})

	it('keeps the match on the keys that move in the box, without sending it', () => {
		for (const key of ['Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])
			expect(searchKey(begun(), press(key), false)).toEqual({
				action: 'keep',
				pass: false,
			})
	})

	it('lets paste, cut and an input method act on the box', () => {
		for (const key of [press('v', { ctrl: true }), press('x', { meta: true }), press('Dead')])
			expect(searchKey(begun(), key, false)).toEqual({
				action: 'keep',
				pass: true,
			})
		expect(searchKey(begun(), { ...press('a'), composing: true }, false)).toEqual({
			action: 'keep',
			pass: true,
		})
	})

	it('types nothing for a chord or a named key, but takes a character typed with AltGr', () => {
		const search = begun()
		for (const key of [press('k', { meta: true }), press('a', { ctrl: true }), press('Shift')])
			expect(searchKey(search, key, false)).toEqual({ action: 'look', search })
		const result = searchKey(search, press('@', { ctrl: true, alt: true }), false)
		expect(result.action === 'look' && result.search.query).toBe('@')
	})
})

describe('the shortcut', () => {
	it('is Ctrl+R in the box on every system and leaves the Browser pane’s reload alone', () => {
		expect(commandBindings('search-history', true)).toEqual(['Ctrl+R'])
		expect(commandBindings('search-history', false)).toEqual(['Ctrl+R'])
		expect(commandBindings('browser-reload', true)).toEqual(['Super+R'])
		expect(commandBindings('browser-reload', false)).toEqual(['Ctrl+R', 'F5'])
		expect(shortcutConflict('search-history', {}, false)).toBeUndefined()
		expect(shortcutConflict('browser-reload', {}, false)).toBeUndefined()
	})
})

/** The box's search on its own: what it shows is `draft`, what it saved per owner is `saved`. */
function mountedSearch() {
	const view = { HTMLIFrameElement: class {} }
	const document = {
		nodeType: 9,
		activeElement: null,
		defaultView: view,
		addEventListener() {},
	}
	const container = {
		nodeType: 1,
		nodeName: 'DIV',
		tagName: 'DIV',
		namespaceURI: 'http://www.w3.org/1999/xhtml',
		ownerDocument: document,
		textContent: '',
		addEventListener() {},
		removeEventListener() {},
	}
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('window', view)
	vi.stubGlobal('document', document)
	const root = createRoot(container as unknown as HTMLElement)
	const saved: Record<string, string> = {
		one: 'draft of one',
		two: 'draft of two',
	}
	const selected: [number, number][] = []
	const ended: (string | null | undefined)[] = []
	const input = {
		current: {
			setSelectionRange: (start: number, end: number) => selected.push([start, end]),
		} as unknown as HTMLTextAreaElement,
	}
	let box!: ReturnType<typeof useMessageSearch>
	let owner = 'one'
	function Harness({ serving }: { serving: string }) {
		box = useMessageSearch({
			owner: serving,
			draft: saved[serving] ?? '',
			input,
			earlier: {
				entries: () => ['run the tests', 'write a haiku'],
				hold: () => {
					const held = saved[serving] ?? ''
					return {
						show: (words) => {
							saved[serving] = words
						},
						end: (words) => {
							ended.push(words)
							if (words !== null) saved[serving] = words ?? held
						},
					}
				},
			},
			mac: true,
			shortcuts: {},
		})
		return null
	}
	const render = () =>
		act(() => flushSync(() => root.render(createElement(Harness, { serving: owner }))))
	render()
	return {
		saved,
		ended,
		selected,
		get search() {
			return box.search
		},
		key(key: string, ctrlKey = false) {
			const event = {
				key,
				code: '',
				ctrlKey,
				altKey: false,
				shiftKey: false,
				metaKey: false,
				nativeEvent: { stopImmediatePropagation: vi.fn() },
				getModifierState: () => false,
				preventDefault: vi.fn(),
				stopPropagation: vi.fn(),
				currentTarget: { selectionStart: 1, selectionEnd: 3 },
			}
			let taken = false
			act(() => {
				taken = box.onKeyDown(event as never)
			})
			render()
			return { taken, event }
		},
		serve(next: string) {
			owner = next
			render()
		},
		write(text: string) {
			saved[owner] = text
			render()
		},
		unmount: () => act(() => flushSync(() => root.unmount())),
	}
}

describe('the key', () => {
	it('stays with the command a person had given it to', () => {
		const given = { 'attach-files': 'Ctrl+R' }
		expect(commandBindings('search-history', true, given)).toEqual([])
		expect(shortcutConflict('search-history', given, true)).toBeUndefined()
		expect(shortcutConflict('attach-files', given, false)).toBeUndefined()
		expect(commandBindings('search-history', true, { 'attach-files': 'Ctrl+J' })).toEqual([
			'Ctrl+R',
		])
	})
})

describe('the message box while it searches', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('shows a match, and Escape gives back the draft with its selection', () => {
		const box = mountedSearch()
		expect(box.key('r', true).taken).toBe(true)
		box.key('t')
		expect(box.saved.one).toBe('run the tests')
		const escaped = box.key('Escape')
		expect(escaped.event.nativeEvent.stopImmediatePropagation).toHaveBeenCalled()
		expect(box.saved.one).toBe('draft of one')
		// Given back, and nothing written as the person's own.
		expect(box.ended).toEqual([undefined])
		expect(box.selected.at(-1)).toEqual([1, 3])
		expect(box.search).toBeNull()
		box.unmount()
	})

	it('keeps the match on Enter and takes the key, so nothing is sent', () => {
		const box = mountedSearch()
		box.key('r', true)
		box.key('k')
		expect(box.key('Enter').taken).toBe(true)
		expect(box.saved.one).toBe('write a haiku')
		// The match is now the person's own draft, written when it was taken and not before.
		expect(box.ended).toEqual(['write a haiku'])
		expect(box.search).toBeNull()
		expect(box.key('Enter').taken).toBe(false)
		box.unmount()
	})

	it('puts the draft back where it was when the box turns to another conversation', () => {
		const box = mountedSearch()
		box.key('r', true)
		box.key('h')
		box.serve('two')
		expect(box.saved).toEqual({ one: 'draft of one', two: 'draft of two' })
		expect(box.search).toBeNull()
		box.unmount()
	})

	it('ends when the words in the box change by another road, and leaves them', () => {
		const box = mountedSearch()
		box.key('r', true)
		box.key('h')
		box.write('dictated words')
		expect(box.search).toBeNull()
		expect(box.ended).toEqual([null])
		box.serve('two')
		expect(box.saved.one).toBe('dictated words')
		box.unmount()
	})
})
