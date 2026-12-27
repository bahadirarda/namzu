import { render } from 'ink-testing-library'
import React from 'react'
import { describe, expect, it } from 'vitest'

import { Composer, type ComposerProps } from './Composer.js'
import { closeEmojiName, emojiWord, loadEmojiNames, matchEmoji } from './emoji-completion.js'
import { EMOJI_NAMES } from './emoji-table.js'

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const UP = '\x1b[A'
const DOWN = '\x1b[B'

async function mount(extra: Partial<ComposerProps> = {}) {
	// Read before the box asks, so no case waits on the loader.
	await loadEmojiNames()
	const sent: string[] = []
	const app = render(
		React.createElement(Composer, {
			onSubmit: (value) => {
				sent.push(value)
			},
			history: [],
			...extra,
		}),
	)
	await tick()
	const type = async (text: string) => {
		for (const key of text) {
			app.stdin.write(key)
			await tick()
		}
	}
	return { app, sent, type }
}

describe('emoji names', () => {
	it('gives every name once', () => {
		const names = EMOJI_NAMES.map(([name]) => name)
		expect(new Set(names).size).toBe(names.length)
		for (const name of names) expect(name).toMatch(/^[a-z0-9_+-]+$/u)
	})

	it('takes a `:` word only at the start or after a space', () => {
		expect(emojiWord(':sm', 3)).toEqual({ start: 0, end: 3, query: 'sm' })
		expect(emojiWord('a :sm', 5)?.start).toBe(2)
		expect(emojiWord('12:30', 5)).toBeNull()
		expect(emojiWord('a:sm', 4)).toBeNull()
		expect(emojiWord(':smile', 3)).toBeNull()
	})

	it('offers from two characters, names that begin with them first', () => {
		expect(matchEmoji('s', EMOJI_NAMES)).toEqual([])
		const rows = matchEmoji('sm', EMOJI_NAMES).map((row) => row.name)
		expect(rows[0]).toBe('smile')
		expect(rows.indexOf('sweat_smile')).toBeGreaterThan(rows.indexOf('smirk'))
	})

	it('replaces a whole name only', () => {
		expect(closeEmojiName('hi :smile', 9, EMOJI_NAMES)).toEqual({ value: 'hi 😄', cursor: 5 })
		expect(closeEmojiName('hi :smil', 8, EMOJI_NAMES)).toBeNull()
	})
})

describe('emoji names in the message box', () => {
	it('are not offered in a plain text box, where Escape closes what it belongs to', async () => {
		const { app, sent, type } = await mount({ plainText: true })
		await type('hi :sm')
		expect(app.lastFrame()).not.toContain(':smile:')
		await type(' :tada:\r')
		expect(sent).toEqual(['hi :sm :tada:'])
	})

	it('lists matching emoji and takes the marked one with Enter', async () => {
		const { app, sent, type } = await mount()
		await type('hi :sm')
		expect(app.lastFrame()).toContain('😄 :smile:')
		await type('\r')
		expect(app.lastFrame()).toContain('hi 😄')
		expect(sent).toEqual([])
		await type('\r')
		expect(sent).toEqual(['hi 😄'])
	})

	it('replaces a name as its closing colon is typed', async () => {
		const { app, sent, type } = await mount()
		await type(':tada:')
		await type('\r')
		expect(sent).toEqual(['🎉'])
		expect(app.lastFrame()).not.toContain(':tada')
	})

	it('does neither while the setting is off', async () => {
		const { app, sent, type } = await mount({ emoji: false })
		await type(':smile:')
		expect(app.lastFrame()).not.toContain('😄')
		await type('\r')
		expect(sent).toEqual([':smile:'])
	})

	it('leaves a recalled line as it was: no list, so Up goes on and Enter sends it', async () => {
		const recalled = 'find rows where id = :id'
		const { app, sent, type } = await mount({ history: ['the older line', recalled] })
		app.stdin.write(UP)
		await tick()
		expect(app.lastFrame()).toContain(recalled)
		expect(app.lastFrame()).not.toContain('↑↓ select')
		app.stdin.write(UP)
		await tick()
		expect(app.lastFrame()).toContain('the older line')
		app.stdin.write(DOWN)
		await tick()
		await type('\r')
		expect(sent).toEqual([recalled])
		// What is typed after it is offered as anywhere.
		await type(':sm')
		expect(app.lastFrame()).toContain('😄 :smile:')
	})

	it('leaves pasted words as they were, also when a colon is typed after them', async () => {
		const { app, sent, type } = await mount()
		app.stdin.write('\x1b[200~WHERE email = :email\x1b[201~')
		await tick()
		expect(app.lastFrame()).not.toContain('↑↓ select')
		await type('\r')
		expect(sent).toEqual(['WHERE email = :email'])
		app.stdin.write('\x1b[200~:smile\x1b[201~')
		await tick()
		await type(':\r')
		expect(sent[1]).toBe(':smile:')
	})
})
