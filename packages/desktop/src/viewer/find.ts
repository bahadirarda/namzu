/**
 * Find in the file on screen: the bar, its keys, and the marking of what it found. Each kind of
 * document says how its words are looked through and how one place is shown; the words are only
 * read and compared.
 */
import { findRanges } from '../renderer/conversation-find-text.js'
import { type CommandShortcuts, commandPressed } from '../shared/commands.js'

export interface Finder {
	/** Looks through the whole file; answers how many places hold the words. */
	find(query: string): number | Promise<number>
	/** Brings one place into view and marks it apart. */
	show(index: number): void | Promise<void>
	/** Takes every mark away. */
	clear(): void
}

export interface FindKeys {
	mac: boolean
	overrides?: CommandShortcuts
}

/** How long typing must pause before a long file is looked through again. */
const TYPING_MS = 150

let keys: FindKeys = { mac: false }
let bar: { open: () => void; step: (direction: 1 | -1) => void } | undefined

export function setFindKeys(value: FindKeys | undefined): void {
	if (value) keys = value
}

/** Asked from outside the page, as by the window's Edit menu. */
export function findCommand(command: 'open' | 'next' | 'previous'): void {
	if (command === 'open') bar?.open()
	else bar?.step(command === 'next' ? 1 : -1)
}

type Highlights = 'viewer-find' | 'viewer-find-current'

export function paint(name: Highlights, ranges: Range[]): void {
	if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
	if (!ranges.length) return void CSS.highlights.delete(name)
	// One at a time: a long file holds more ranges than one call takes arguments.
	const marks = new Highlight()
	for (const range of ranges) marks.add(range)
	CSS.highlights.set(name, marks)
}

/** What scrolls the element: its nearest scrolling ancestor, else the page. */
function scrollerOf(element: Element): Element {
	for (let at = element.parentElement; at; at = at.parentElement)
		if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY))
			return at
	return document.scrollingElement ?? document.documentElement
}

/** The finder of a file drawn as ordinary page text. */
export function domFinder(root: HTMLElement): Finder {
	let ranges: Range[] = []
	return {
		find(query) {
			ranges = findRanges(root, query)
			paint('viewer-find', ranges)
			paint('viewer-find-current', [])
			return ranges.length
		},
		show(index) {
			const range = ranges[index]
			if (!range) return
			paint('viewer-find-current', [range])
			const element = range.startContainer.parentElement
			element?.scrollIntoView({ block: 'center', inline: 'nearest' })
			// An element taller than the pane is centred whole; then the words themselves are.
			const box = range.getBoundingClientRect()
			if (element && (box.top < 0 || box.bottom > window.innerHeight))
				scrollerOf(element).scrollBy(0, box.top - window.innerHeight / 2)
		},
		clear() {
			ranges = []
			paint('viewer-find', [])
			paint('viewer-find-current', [])
		},
	}
}

/** Gives the file on screen its find bar, opened by the window's find keys. */
export function attachFind(finder: Finder, label: 'Find in file' | 'Find in sheet'): void {
	const box = document.createElement('div')
	box.className = 'find'
	box.setAttribute('role', 'search')
	box.hidden = true
	const field = document.createElement('input')
	field.type = 'search'
	field.spellcheck = false
	field.autocomplete = 'off'
	field.placeholder = `${label}…`
	field.setAttribute('aria-label', label)
	const counter = document.createElement('output')
	const button = (text: string, name: string, action: () => void) => {
		const made = document.createElement('button')
		made.type = 'button'
		made.textContent = text
		made.title = name
		made.setAttribute('aria-label', name)
		made.addEventListener('click', action)
		return made
	}
	let count = 0
	let at = -1
	let run = 0
	let timer: number | undefined
	/** The words the marks on screen answer. */
	let sought = ''
	const say = () => {
		// The moves and the count stand beside words only, never beside an empty field.
		previous.hidden = next.hidden = counter.hidden = !field.value
		counter.textContent = `${count ? at + 1 : 0} / ${count} results`
		previous.disabled = next.disabled = count === 0
	}
	const step = (direction: 1 | -1) => {
		if (box.hidden) return open()
		if (field.value !== sought) return void seek()
		if (!count) return
		at = (at + direction + count) % count
		say()
		void finder.show(at)
	}
	const previous = button('↑', 'Previous match', () => step(-1))
	const next = button('↓', 'Next match', () => step(1))
	const close = () => {
		run++
		window.clearTimeout(timer)
		box.hidden = true
		count = 0
		at = -1
		sought = ''
		finder.clear()
	}
	box.append(field, previous, next, counter, button('✕', 'Close find', close))
	const seek = async () => {
		window.clearTimeout(timer)
		const mine = ++run
		const query = field.value
		if (!query.trim()) {
			count = 0
			at = -1
			sought = query
			finder.clear()
			say()
			return
		}
		const found = await finder.find(query)
		if (mine !== run) return
		sought = query
		count = found
		at = found ? 0 : -1
		say()
		if (found) void finder.show(0)
	}
	const open = () => {
		box.hidden = false
		field.focus()
		field.select()
		if (field.value && !sought) void seek()
		else say()
	}
	field.addEventListener('input', () => {
		window.clearTimeout(timer)
		timer = window.setTimeout(() => void seek(), TYPING_MS)
	})
	field.addEventListener('keydown', (event) => {
		if (event.isComposing) return
		if (event.key === 'Enter') step(event.shiftKey ? -1 : 1)
		else if (event.key === 'Escape') close()
		else return
		event.preventDefault()
		event.stopPropagation()
	})
	// Before anything on the page reads them, such as the grid of a sheet.
	window.addEventListener(
		'keydown',
		(event) => {
			const typing =
				event.target instanceof HTMLElement &&
				(event.target.isContentEditable || event.target.matches('input, textarea, select'))
			const chord = !typing || event.ctrlKey || event.metaKey || event.altKey
			const pressed = (id: 'find-in-conversation' | 'find-next' | 'find-previous') =>
				(chord || keys.overrides?.[id] === undefined) &&
				commandPressed(id, event, keys.mac, keys.overrides)
			if (pressed('find-in-conversation')) open()
			else if (!box.hidden && pressed('find-next')) step(1)
			else if (!box.hidden && pressed('find-previous')) step(-1)
			else return
			event.preventDefault()
			event.stopPropagation()
		},
		true,
	)
	document.body.append(box)
	bar = { open, step }
}
