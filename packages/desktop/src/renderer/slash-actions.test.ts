import { describe, expect, it } from 'vitest'
import { slashLine } from './composer-menu-model.js'
import {
	SLASH_DEFINITIONS,
	type SlashHandlers,
	noEffortLevel,
	refusedSlash,
	slashRows,
	slashRowsHeldBack,
} from './slash-actions.js'

const noop = () => undefined

describe('slashRows', () => {
	it('lists only rows with a handler, in the table order, never greyed', () => {
		const handlers: SlashHandlers = { new: noop, fork: noop, model: noop }
		expect(slashRows(handlers, { newConversation: false }).map((row) => row.name)).toEqual([
			'fork',
			'model',
			'new',
		])
	})

	it('keeps rows that need a conversation off the new-conversation screen', () => {
		const handlers: SlashHandlers = { new: noop, fork: noop, model: noop }
		expect(slashRows(handlers, { newConversation: true }).map((row) => row.name)).toEqual([
			'model',
			'new',
		])
		expect(slashRowsHeldBack(handlers, true)).toBe(true)
		expect(slashRowsHeldBack({ model: noop }, true)).toBe(false)
		expect(slashRowsHeldBack(handlers, false)).toBe(false)
	})

	it('runs /context only in a conversation, and only on its own', () => {
		const handlers: SlashHandlers = { context: noop }
		const rows = slashRows(handlers, { newConversation: false })
		expect(rows.map((row) => row.name)).toEqual(['context'])
		expect(slashLine(rows, '/context')?.entry.name).toBe('context')
		expect(slashLine(rows, '/context what is this')).toBeNull()
		expect(slashRows(handlers, { newConversation: true })).toEqual([])
	})

	it('runs /init before a conversation is there too, and only on its own', () => {
		const rows = slashRows({ init: noop }, { newConversation: true })
		expect(rows.map((row) => row.name)).toEqual(['init'])
		expect(slashLine(rows, '/init')?.entry.name).toBe('init')
		expect(slashLine(rows, '/init the parser only')).toBeNull()
	})

	it('has one row per name and a tooltip for each', () => {
		const names = SLASH_DEFINITIONS.map((row) => row.name)
		expect(new Set(names).size).toBe(names.length)
		expect(SLASH_DEFINITIONS.every((row) => row.tooltip.length > 0)).toBe(true)
	})
})

describe('refusedSlash', () => {
	const refusals = { fork: 'Wait for the reply to finish.', copy: 'There is no reply to copy yet.' }

	it('says why a command of the window cannot run now', () => {
		expect(refusedSlash(refusals, '/fork')).toBe('Wait for the reply to finish.')
		expect(refusedSlash(refusals, '/copy')).toBe('There is no reply to copy yet.')
		expect(refusedSlash({ model: 'Not now.' }, '/model some-name')).toBe('Not now.')
		expect(refusedSlash({ btw: 'Not now.' }, '/side what is this')).toBe('Not now.')
	})

	it('leaves every other line to be sent as a message', () => {
		expect(refusedSlash(refusals, '/fork this idea into two')).toBeNull()
		expect(refusedSlash(refusals, '/nonesuch now')).toBeNull()
		expect(refusedSlash(refusals, 'fork')).toBeNull()
		expect(refusedSlash({}, '/fork')).toBeNull()
	})
})

it('says which levels a model has for a "/effort" word it does not', () => {
	expect(noEffortLevel('most', ['low', 'high'])).toBe(
		'No effort level is named “most”. Use low, high or default. Your effort is unchanged.',
	)
	expect(noEffortLevel('high', [])).toBe(
		'No effort levels are known for this model. Your effort is unchanged.',
	)
})
