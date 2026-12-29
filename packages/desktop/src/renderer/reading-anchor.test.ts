import { afterEach, describe, expect, it, vi } from 'vitest'
import { type ReadingAnchor, readingAnchor, showReadingAnchor } from './reading-anchor.js'

/** A made-up transcript: only what the reading place asks of a page. */
interface Box {
	top: number
	height: number
}
interface Message extends Box {
	id: string
	part?: string
}
interface Turn extends Box {
	messages: Message[]
}
/** A turn, or a message that stands outside every turn. */
type Item = Turn | Message

const VIEW_TOP = 80

function page(items: Item[], scroll: number) {
	let measured = 0
	const box = ({ top, height }: Box, width = 600) => {
		measured++
		const at = VIEW_TOP + top - scroll
		return { top: at, bottom: at + height, height, width }
	}
	const turns: { turn: Turn; element: object }[] = []
	const messages: { message: Message; element: object }[] = []
	const draw = (message: Message, turn: object | null) =>
		messages.push({
			message,
			element: {
				dataset: {
					messageId: message.id,
					...(message.part ? { textPart: message.part } : {}),
				},
				getBoundingClientRect: () => box(message),
				closest: () => turn,
			},
		})
	for (const item of items) {
		if (!('messages' in item)) {
			draw(item, null)
			continue
		}
		const element = { getBoundingClientRect: () => box(item) }
		turns.push({ turn: item, element })
		for (const message of item.messages) draw(message, element)
	}
	const view = {
		getBoundingClientRect: () => ({ top: VIEW_TOP }),
		querySelectorAll: (selector: string) =>
			(selector === '.transcript-turn' ? turns : messages).map((entry) => entry.element),
	} as unknown as HTMLElement
	return { view, measured: () => measured }
}

/** The walk as it was before turns were looked at: every message from the top. */
function walkEverything(view: HTMLElement): ReadingAnchor | undefined {
	const top = view.getBoundingClientRect().top
	for (const element of view.querySelectorAll<HTMLElement>('[data-message-id]')) {
		const box = element.getBoundingClientRect()
		const message = element.dataset.messageId
		if (message && !message.startsWith('live:') && box.height > 0 && box.bottom > top) {
			const part = element.dataset.textPart
			return { message, ...(part ? { part } : {}), offset: Math.round(box.top - top) }
		}
	}
	return undefined
}

/** A repeatable source of chance. */
function chance(seed: number): (below: number) => number {
	let state = seed
	return (below) => {
		state = (state * 48_271) % 2_147_483_647
		return state % below
	}
}

/**
 * Turns one under another, each holding some messages: some still being written, some of no
 * height, some drawn in parts, some turns taller than what they hold (a height given while set
 * aside), and now and then a message outside every turn.
 */
function transcript(seed: number): { items: Item[]; height: number } {
	const roll = chance(seed)
	const items: Item[] = []
	let at = 0
	let number = 0
	const message = (into: Message[] | Item[]) => {
		const height = roll(8) === 0 ? 0 : 20 + roll(500)
		const parts = roll(6) === 0 ? 2 + roll(3) : 1
		const id = `${roll(10) === 0 ? 'live:' : 'm'}${number++}`
		for (let part = 0; part < parts; part++) {
			into.push({ id, ...(parts > 1 ? { part: `p${part}` } : {}), top: at, height })
			at += height
		}
	}
	const turns = 1 + roll(40)
	for (let n = 0; n < turns; n++) {
		if (roll(15) === 0) message(items)
		const top = at
		const messages: Message[] = []
		for (let m = 1 + roll(4); m > 0; m--) message(messages)
		if (roll(4) === 0) at += roll(300)
		items.push({ top, height: at - top, messages })
		at += roll(24)
	}
	return { items, height: at }
}

describe('readingAnchor', () => {
	it('answers what a walk over every message answers, wherever the reader is', () => {
		for (let seed = 1; seed <= 300; seed++) {
			const { items, height } = transcript(seed)
			const roll = chance(seed + 1000)
			const places = [0, 1, height, height + 500, Math.max(0, height - 700)]
			for (let n = 0; n < 40; n++) places.push(roll(height + 1))
			// The edge of every turn, where one more or less matters.
			for (const item of items) places.push(item.top, item.top + item.height)
			for (const scroll of places) {
				const { view } = page(items, scroll)
				expect(readingAnchor(view), `seed ${seed} at ${scroll}`).toEqual(walkEverything(view))
			}
		}
	})

	it('measures a few boxes at the end of a long transcript, not every message', () => {
		const items: Item[] = []
		for (let n = 0; n < 66; n++) {
			const top = n * 300
			items.push({
				top,
				height: 300,
				messages: [0, 1, 2].map((m) => ({ id: `m${n}-${m}`, top: top + m * 100, height: 100 })),
			})
		}
		const { view, measured } = page(items, 66 * 300 - 650)
		expect(readingAnchor(view)).toEqual({ message: 'm63-2', offset: -50 })
		// Seven turns by halving, the turn above the view and the first of the one in view.
		expect(measured()).toBeLessThan(16)
	})

	it('walks every message when there are no turns, or one is not drawn at all', () => {
		const loose: Item[] = [
			{ id: 'a', top: 0, height: 100 },
			{ id: 'b', top: 100, height: 100 },
		]
		expect(readingAnchor(page(loose, 150).view)).toEqual({ message: 'b', offset: -50 })
		const turns: Item[] = [
			{ top: 0, height: 200, messages: [{ id: 'a', top: 0, height: 200 }] },
			{ top: 200, height: 200, messages: [{ id: 'b', top: 200, height: 200 }] },
		]
		const { view } = page(turns, 250)
		const hidden = {
			getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0, width: 0 }),
		}
		const real = view.querySelectorAll.bind(view)
		view.querySelectorAll = ((selector: string) =>
			selector === '.transcript-turn'
				? [hidden, hidden, hidden]
				: real(selector)) as typeof view.querySelectorAll
		expect(readingAnchor(view)).toEqual({ message: 'b', offset: -50 })
	})
})

describe('showReadingAnchor', () => {
	afterEach(() => vi.unstubAllGlobals())

	it('lays out the turns under the place before the view is put there, then sets them aside', () => {
		const frames: (() => void)[] = []
		vi.stubGlobal('CSS', { escape: (value: string) => value })
		vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
		// Six turns, each taken to be 400 tall until it is laid out.
		const styles = Array.from({ length: 6 }, () => ({ contentVisibility: '' }))
		const tall = (n: number) => (styles[n]?.contentVisibility === 'visible' ? 900 : 400)
		let scroll = 0
		const topOf = (n: number) => styles.slice(0, n).reduce((at, _style, m) => at + tall(m), 0)
		const turns = styles.map((style, n) => ({
			style,
			getBoundingClientRect: () => ({ bottom: topOf(n) + tall(n) - scroll }),
		}))
		// A message at the foot of the second turn, read with most of it above the view.
		const message = {
			closest: () => turns[1],
			getBoundingClientRect: () => ({ top: topOf(1) + 100 - scroll, height: 780 }),
		}
		const writes: string[][] = []
		const view = {
			clientHeight: 800,
			get scrollTop() {
				return scroll
			},
			set scrollTop(value: number) {
				writes.push(styles.map((style) => style.contentVisibility))
				scroll = value
			},
			getBoundingClientRect: () => ({ top: 0 }),
			querySelector: () => message,
			querySelectorAll: () => turns,
		} as unknown as HTMLElement

		expect(showReadingAnchor(view, { message: 'm', offset: -700 })).toBe(true)
		// The message's own turn and the one that fills the view, not those above or far below.
		expect(writes).toEqual([['', 'visible', 'visible', '', '', '']])
		expect(message.getBoundingClientRect().top).toBe(-700)
		frames.shift()?.()
		frames.shift()?.()
		expect(styles.map((style) => style.contentVisibility)).toEqual(['', '', '', '', '', ''])
	})
})
