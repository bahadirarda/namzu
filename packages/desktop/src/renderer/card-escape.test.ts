import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { escapeAnswersCard, forwardedEscape } from './card-escape.js'

/** Which card above the message box an Escape pressed outside it goes to. */

beforeEach(() => {
	vi.stubGlobal(
		'KeyboardEvent',
		class extends Event {
			readonly key: string
			constructor(type: string, init: EventInit & { key: string }) {
				super(type, init)
				this.key = init.key
			}
		},
	)
})
afterEach(() => vi.unstubAllGlobals())

/** A card that hears the key, and claims it where `claims`. */
function card(claims: boolean, disabled = false) {
	const heard: boolean[] = []
	const node = Object.assign(new EventTarget(), { closest: () => (disabled ? {} : null) })
	node.addEventListener('keydown', (event) => {
		heard.push(forwardedEscape(event))
		if (claims) event.preventDefault()
	})
	return { node, heard }
}

const page = (...cards: ReturnType<typeof card>[]) =>
	({ querySelectorAll: () => cards.map((item) => item.node) }) as unknown as ParentNode

it('goes past a card that leaves the key to the first that answers it, and no further', () => {
	const question = card(false)
	const password = card(true)
	const below = card(true)
	expect(escapeAnswersCard(page(question, password, below))).toBe(true)
	expect(question.heard).toEqual([true])
	expect(password.heard).toEqual([true])
	expect(below.heard).toEqual([])
})

it('leaves the key where no card answers it, and passes over one that cannot be answered now', () => {
	const disabled = card(true, true)
	expect(escapeAnswersCard(page(disabled, card(false)))).toBe(false)
	expect(disabled.heard).toEqual([])
	expect(escapeAnswersCard(page())).toBe(false)
	expect(escapeAnswersCard(null)).toBe(false)
})
