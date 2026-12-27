import { describe, expect, it } from 'vitest'

import {
	type FooterSetupState,
	chosenFooterItems,
	footerItemsOf,
	footerLine,
	footerSetupKey,
	openFooterSetup,
} from './footer-items.js'

/** `/statusline` and `/title`: what is ticked, in what order, and what fits. */

function press(state: FooterSetupState, input: string, key: object = {}): FooterSetupState {
	const step = footerSetupKey(state, input, key)
	if (step.kind !== 'show') throw new Error(step.kind)
	return step.state
}

describe('the footer setup list', () => {
	it('opens on the saved items in their order, and drops what a title has not got', () => {
		const saved = ['cost', 'pull-request', 'nonsense', 'model', 'cost']

		expect(chosenFooterItems(openFooterSetup('status', saved))).toEqual([
			'cost',
			'pull-request',
			'model',
		])
		expect(chosenFooterItems(openFooterSetup('title', saved))).toEqual(['cost', 'model'])
		expect(footerItemsOf('title')).not.toContain('pull-request')
	})

	it('ticks with Space, reorders with the arrows, and saves with Enter', () => {
		let state = openFooterSetup('status', ['model', 'folder'])
		state = press(state, '', { rightArrow: true })
		state = press(state, '', { downArrow: true })
		state = press(state, ' ')

		expect(footerSetupKey(state, '', { return: true })).toEqual({
			kind: 'save',
			items: chosenFooterItems(state),
		})
		expect(chosenFooterItems(state).slice(0, 2)).toEqual(['folder', 'model'])
		expect(chosenFooterItems(state)).toHaveLength(3)
		expect(footerSetupKey(state, '', { escape: true })).toEqual({ kind: 'close' })
	})

	it('does not reorder while a search hides rows', () => {
		const searched = press(openFooterSetup('status', ['model', 'folder']), 'o')

		expect(press(searched, '', { rightArrow: true }).entries).toEqual(searched.entries)
	})
})

describe('the status line of ticked items', () => {
	const facts = { model: 'm-1', folder: '~/project', costUsd: 1.5 }

	it('leaves out what has nothing to say, and drops whole items that do not fit', () => {
		const chosen = ['model', 'branch', 'folder', 'cost'] as const

		expect(footerLine(chosen, facts, 80)).toBe('m-1 · ~/project · $1.50')
		expect(footerLine(chosen, facts, 20)).toBe('m-1 · ~/project')
		expect(footerLine(chosen, facts, 2)).toBeUndefined()
	})
})
