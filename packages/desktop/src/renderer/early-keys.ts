/**
 * What a person types between a press that takes the pane to a conversation and the moment that
 * conversation's box has the cursor: until then the keys are aimed at the row that was pressed, or at the
 * box being left. They are kept here and typed into the box once it is there.
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { isComposing } from './composer-keys.js'
import { heldKeyboard, useHeldKeyboard } from './held-keyboard.js'
import { somethingOpenOver, writesACharacter } from './type-to-write.js'

type Enter = Pick<KeyboardEventInit, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>
/** One thing the keys did: characters, something pasted, some of it taken out again, or Enter. */
export type EarlyKey =
	| { text: string }
	| { paste: DataTransfer }
	| { erase: 'character' | 'word' | 'line' }
	| { enter: Enter }

const WRITES = 'input, textarea, select, [contenteditable="true"]'

interface Waiting {
	/** The way the pane is on; a newer one ends this. */
	way: number
	/** The conversation whose box the keys are for; without one, the box this way leaves in front. */
	to?: string
	/** What had the keys at the press: the row, or the box being left. It has them no more. */
	pressed: unknown
	keys: EarlyKey[]
	/** The way is over: a box that is not there in the next step that draws does not come. */
	over?: boolean
	/** The person put the cursor in a field since, which has the keys from then on. */
	letGo?: boolean
}

type KeyPress = Parameters<typeof writesACharacter>[0] &
	Pick<KeyboardEvent, 'repeat' | 'shiftKey' | 'isComposing'>

export class EarlyKeys {
	private held: Waiting | undefined

	/** `left` gets words whose box never came, with the conversation they were for. */
	constructor(
		private readonly left: (words: string, to: string | undefined) => void,
		private readonly mac = false,
	) {}

	begin(way: number, pressed: unknown, to?: string): void {
		this.end()
		this.held = { way, to, pressed, keys: [] }
	}

	end(): void {
		const held = this.held
		this.held = undefined
		const words = held ? wordsOf(held.keys) : ''
		if (words) this.left(words, held?.to)
	}

	over(way: number): void {
		if (this.held?.way === way) this.held.over = true
	}

	letGo(): void {
		if (this.held) this.held.letGo = true
	}

	/** Whether the next key is kept, of those that `holder` would get. None has them in an empty page. */
	waits(holder?: unknown): boolean {
		const held = this.held
		if (!held || held.letGo) return false
		return holder === undefined || holder === held.pressed
	}

	/** True when the key was kept: nothing else may have it. */
	take(event: KeyPress): boolean {
		const held = this.held
		if (!held || !this.waits() || isComposing(event)) return false
		const { ctrlKey, metaKey, altKey, shiftKey } = event
		const chord = ctrlKey || metaKey || altKey
		// Option writes characters on a Mac.
		const option = this.mac && altKey && !ctrlKey && !metaKey && [...event.key].length === 1
		if ((option || writesACharacter(event)) && event.key !== 'Dead') {
			const last = held.keys.at(-1)
			if (last && 'text' in last) last.text += event.key
			else held.keys.push({ text: event.key })
			return true
		}
		if (event.key === 'Backspace')
			held.keys.push({
				erase: metaKey ? 'line' : (this.mac ? altKey : ctrlKey) ? 'word' : 'character',
			})
		// Nothing stands after what is typed.
		else if (event.key === 'Delete') return true
		else if (event.key !== 'Enter') return false
		else if (shiftKey && !chord) held.keys.push({ text: '\n' })
		// The Enter that pressed the row, still held down, sends nothing and presses no second time.
		else if (!event.repeat && held.keys.length)
			held.keys.push({ enter: { ctrlKey, metaKey, altKey, shiftKey } })
		return true
	}

	/** True when what is pasted was kept: nothing else may have it. */
	paste(data: DataTransfer): boolean {
		if (!this.held || !this.waits()) return false
		this.held.keys.push({ paste: data })
		return true
	}

	/**
	 * The pane is drawn, with the box of `owner` in front or with none: whether that is the one the keys
	 * are for, and they can go in. Once the way is over no later one is; one still `closed` opens.
	 */
	drawn(owner: string | undefined, closed = false): boolean {
		const held = this.held
		if (!held) return false
		if (owner !== undefined && (held.to ?? owner) === owner) return !closed
		if (held.over) this.end()
		return false
	}

	/** What was typed, for the box it was meant for, once. */
	hand(): EarlyKey[] {
		const keys = this.held?.keys ?? []
		this.held = undefined
		return keys
	}
}

const WORD = /[\p{L}\p{N}_]*[^\p{L}\p{N}_]*$/u
/** What Backspace at the end of `words` leaves, alone or with the key for a word or a line. */
function erased(words: string, unit: 'character' | 'word' | 'line'): string {
	const left = unit === 'word' ? words.replace(WORD, '') : words.replace(/[^\n]*$/, '')
	return unit === 'character' || left === words ? Array.from(words).slice(0, -1).join('') : left
}

const pastedText = (data: DataTransfer) => data.getData('text/plain').replace(/\r\n?/g, '\n')

/** The words some keys leave, without what Enter would have sent them to. */
export function wordsOf(keys: readonly EarlyKey[]): string {
	let words = ''
	for (const key of keys)
		if ('erase' in key) words = erased(words, key.erase)
		else if ('text' in key) words += key.text
		else if ('paste' in key) words += pastedText(key.paste)
	return words
}

/** Puts a paste in the box as the keyboard would have: the box says itself what becomes of it. */
function pasteInto(field: HTMLTextAreaElement, clipboardData: DataTransfer): string {
	const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
	if (!field.dispatchEvent(paste)) return ''
	const at = field.value.length
	const text = pastedText(clipboardData).slice(0, Math.max(0, field.maxLength - at))
	field.setRangeText(text, at, at, 'end')
	// The box takes a command only from what is typed, and this was not.
	field.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true }))
	return text
}

/** Types the keys into the box as the keyboard would have. False when an Enter among them was not pressed. */
export function typeInto(field: HTMLTextAreaElement, keys: readonly EarlyKey[]): boolean {
	const empty = field.value === ''
	const doc = field.ownerDocument
	field.focus()
	field.setSelectionRange(field.value.length, field.value.length)
	// Told late of by itself: the box has to know where the caret is before the first character.
	doc.dispatchEvent(new Event('selectionchange'))
	let typed = ''
	let pressed = true
	for (const key of keys) {
		if ('erase' in key) {
			if (key.erase !== 'character')
				field.setSelectionRange(erased(field.value, key.erase).length, field.value.length)
			doc.execCommand('delete')
			typed = erased(typed, key.erase)
		} else if ('paste' in key) typed += pasteInto(field, key.paste)
		else if ('enter' in key) {
			// What the box held was not on screen at Enter, and neither was what a command does. What was
			// typed after that Enter goes behind the words it did not send.
			pressed &&= empty && !/^[!/]/.test(typed)
			if (!pressed) continue
			const { enter } = key
			const press = new KeyboardEvent('keydown', {
				...enter,
				key: 'Enter',
				code: 'Enter',
				bubbles: true,
				cancelable: true,
			})
			const breaks = field.dispatchEvent(press) && !Object.values(enter).some(Boolean)
			if (breaks) doc.execCommand('insertText', false, '\n')
			typed = breaks ? `${typed}\n` : ''
		} else {
			// The box itself makes a command line of a "!" typed first, and of nothing longer.
			const first = typed === '' && key.text.startsWith('!') ? 1 : 0
			for (const part of [key.text.slice(0, first), key.text.slice(first)])
				if (part) doc.execCommand('insertText', false, part)
			typed += key.text
		}
	}
	return pressed
}

/**
 * Words for a conversation that no pane here has: it is open in another window, or nowhere yet. The pane
 * that has it, or gets it, puts them after what its box holds by then. A copy of that box kept anywhere
 * else would be older than what is written in it meanwhile.
 */
export class PlacelessWords {
	private readonly words = new Map<string, string>()
	private readonly heard = new Set<() => void>()
	/** How often something was kept, for who draws by it. */
	count = 0

	keep(owner: string, words: string): void {
		this.words.set(owner, (this.words.get(owner) ?? '') + words)
		this.count += 1
		for (const tell of this.heard) tell()
	}

	/** The words kept for one of these conversations, once. */
	take(owners: readonly string[]): [owner: string, words: string][] {
		const found = [...this.words].filter(([owner]) => owners.includes(owner))
		for (const [owner] of found) this.words.delete(owner)
		return found
	}

	subscribe = (tell: () => void): (() => void) => {
		this.heard.add(tell)
		return () => this.heard.delete(tell)
	}
}
export const placelessWords = new PlacelessWords()

/** Keys with a meaning of their own in the box being left, which has no use for them any more. */
const pastTheBox = new WeakSet<Event>()
/** Whether the box that gets this key is being left, and does nothing with it. */
export const leavesBox = (event: Event): boolean => pastTheBox.has(event)

/** The words and files of a paste; what the event brings is gone once it is over. */
function copyOf(data: DataTransfer): DataTransfer {
	const copy = new DataTransfer()
	const text = data.getData('text/plain')
	if (text) copy.setData('text/plain', text)
	for (const file of data.files) copy.items.add(file)
	return copy
}

/**
 * Listens for those keys, and types them into the box in the step that draws it. `box` is the one in
 * front as it is drawn now: whose it is, and whether it takes words and holds its own already.
 */
export function useEarlyKeys(
	early: EarlyKeys,
	box: {
		owner: string
		/** The conversations this pane has. */
		tabs: readonly string[]
		/** Its own words are here, which what was typed goes after; `load` reads them, and has it drawn. */
		ready: boolean
		load: (owner: string) => void
		/** The pane is the one the person is in, and nothing holds it. */
		allowed: () => boolean
		field: () => HTMLTextAreaElement | null
		/** Where it takes no words yet, it will by itself: nothing it waits for has failed. */
		opens: boolean
		notSent: (owner: string) => void
		/** Puts words after those the box of `owner` holds. */
		write: (owner: string, words: string) => void
	},
): void {
	const latest = useRef(box)
	latest.current = box
	const kept = useSyncExternalStore(placelessWords.subscribe, () => placelessWords.count)
	useEffect(() => {
		void kept
		for (const [owner, words] of placelessWords.take(box.tabs)) latest.current.write(owner, words)
	}, [kept, box.tabs])
	useEffect(() => {
		/** What is done with the keys now is for the box that is coming. */
		const comes = () => {
			if (!early.waits() || !latest.current.allowed() || somethingOpenOver()) return false
			const active = document.activeElement
			const holder = active === document.body || active === latest.current.field() ? null : active
			return early.waits(holder ?? undefined)
		}
		const stop = (event: Event) => {
			event.preventDefault()
			event.stopImmediatePropagation()
		}
		const onKey = (event: KeyboardEvent) => {
			if (!comes()) return
			if (early.take(event)) {
				// Typed for the box, which gets the keyboard with it.
				heldKeyboard.release()
				stop(event)
			} else if (event.target === latest.current.field()) pastTheBox.add(event)
		}
		const onPaste = (event: ClipboardEvent) => {
			const data = event.clipboardData
			if (!data || !(data.getData('text/plain') || data.files.length) || !comes()) return
			if (!early.paste(copyOf(data))) return
			heldKeyboard.release()
			stop(event)
		}
		// Cut, undo and whatever else would change the box being left.
		const onEdit = (event: InputEvent) => {
			if (event.target === latest.current.field() && comes()) stop(event)
		}
		const onPointer = (event: PointerEvent) => {
			if (event.target instanceof Element && event.target.closest(WRITES)) early.letGo()
		}
		window.addEventListener('keydown', onKey, true)
		window.addEventListener('paste', onPaste, true)
		window.addEventListener('beforeinput', onEdit, true)
		window.addEventListener('pointerdown', onPointer, true)
		return () => {
			window.removeEventListener('keydown', onKey, true)
			window.removeEventListener('paste', onPaste, true)
			window.removeEventListener('beforeinput', onEdit, true)
			window.removeEventListener('pointerdown', onPointer, true)
		}
	}, [early])
	// After these: a key that was kept is for the box, and takes the keyboard nowhere.
	useHeldKeyboard()
	useLayoutEffect(() => {
		const field = box.field()
		const comes = field && (!field.disabled || box.opens)
		if (!early.drawn(comes ? box.owner : undefined, field?.disabled) || !field) return
		if (!box.ready) return box.load(box.owner)
		const { owner, notSent, write } = box
		// Outside this commit, so that the box handles each as it handles a key; before any other key.
		queueMicrotask(() => {
			// Drawn again since, and closed or another's: the step that opens it does this.
			if (field.disabled || latest.current.owner !== owner) return
			const keys = early.hand()
			if (!keys.length) return
			const active = document.activeElement
			// The person went on in another field, a menu or a dialog, or along the page.
			if (
				active !== field &&
				(active?.matches(WRITES) || somethingOpenOver() || heldKeyboard.holds(active))
			) {
				if (keys.some((key) => 'enter' in key)) notSent(owner)
				return write(owner, wordsOf(keys))
			}
			if (!typeInto(field, keys)) notSent(owner)
		})
	})
}
