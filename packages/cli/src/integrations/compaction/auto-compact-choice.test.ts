import { describe, expect, it } from 'vitest'

import {
	type AutoCompactInput,
	autoCompactChoice,
	autoCompactModelKey,
} from './auto-compact-choice.js'

const KEY = 'anthropic/a-model'
const base: AutoCompactInput = { modelKey: KEY, modelWindow: 1_000_000 }
const read = (more: Partial<AutoCompactInput>) => autoCompactChoice({ ...base, ...more })

describe('which size is in force', () => {
	const saved = { autoCompactWindowTokens: 600_000 }
	const byModel = { [KEY]: 400_000 }

	it('takes the fixed size over everything a person set', () => {
		const reading = read({
			saved,
			byModel,
			override: { autoCompactWindowTokens: 200_000 },
			fixedTokens: 700_000,
		})
		expect(reading.windowTokens).toBe(700_000)
		expect(reading.offered).toBe(false)
		expect(reading.sizes).toEqual([])
	})

	it("takes this conversation's /autocompact over the model's pick", () => {
		expect(
			read({ saved, byModel, override: { autoCompactWindowTokens: 200_000 } }).windowTokens,
		).toBe(200_000)
		// `/autocompact auto` returns to what is saved, the pick included.
		expect(read({ saved, byModel, override: {} }).windowTokens).toBe(400_000)
	})

	it("takes the model's pick over the setting for every model", () => {
		expect(read({ saved, byModel })).toMatchObject({
			choice: 400_000,
			picked: true,
		})
		expect(read({ saved })).toMatchObject({ choice: 600_000, picked: false })
		// With nothing named, a window over 432,000 is summarised at the engine's default size.
		expect(read({})).toMatchObject({ choice: 'auto', windowTokens: 400_000 })
	})

	it('lets a picked auto return to the default', () => {
		expect(read({ saved, byModel: { [KEY]: 'auto' } })).toMatchObject({
			choice: 'auto',
			windowTokens: 400_000,
			picked: false,
		})
		// A window with no default size of its own is used whole.
		expect(read({ saved, byModel: { [KEY]: 'auto' }, modelWindow: 420_000 })).toMatchObject({
			choice: 'auto',
			windowTokens: 420_000,
			picked: false,
		})
	})

	it('holds a pick to its own model', () => {
		expect(read({ byModel, modelKey: 'anthropic/another' }).choice).toBe('auto')
		expect(read({ byModel, modelKey: 'other/a-model' }).choice).toBe('auto')
		expect(read({ byModel, modelKey: undefined }).choice).toBe('auto')
	})

	it('never raises the window', () => {
		expect(read({ byModel, modelWindow: 200_000 }).windowTokens).toBe(200_000)
	})
})

describe('what is offered', () => {
	it('lists the fixed sizes that fit the window, largest first', () => {
		expect(read({}).sizes).toEqual([1_000_000, 500_000, 400_000, 300_000])
		expect(read({ modelWindow: 450_000 }).sizes).toEqual([400_000, 300_000])
		expect(read({ modelWindow: 300_000 }).sizes).toEqual([300_000])
	})

	it('adds the size in force when it is none of them', () => {
		expect(read({ saved: { autoCompactWindowTokens: 350_000 } }).sizes).toEqual([
			1_000_000, 500_000, 400_000, 350_000, 300_000,
		])
	})

	it('offers no size above the window, and keeps the one saved for a wider one', () => {
		for (const more of [
			{ byModel: { [KEY]: 500_000 } },
			{ saved: { autoCompactWindowTokens: 500_000 } },
		]) {
			expect(read({ ...more, modelWindow: 400_000 })).toMatchObject({
				choice: 'auto',
				sizes: [400_000, 300_000],
				sizeTokens: 500_000,
				windowTokens: 400_000,
			})
		}
	})

	it('offers nothing under 300,000, with summarising off, or with no model known', () => {
		for (const more of [
			{ modelWindow: 299_999 },
			{ saved: { autoCompact: false } },
			{ override: { autoCompact: false } },
			{ modelKey: undefined },
			{ modelWindow: undefined },
		]) {
			expect(read(more)).toMatchObject({ offered: false, sizes: [] })
		}
		expect(read({ saved: { autoCompact: false }, override: { autoCompact: true } }).offered).toBe(
			true,
		)
	})
})

describe('the key of a model', () => {
	it('drops a [1m] suffix and needs both halves', () => {
		expect(autoCompactModelKey('anthropic', 'a-model[1m]')).toBe(KEY)
		expect(autoCompactModelKey('anthropic', undefined)).toBeUndefined()
		expect(autoCompactModelKey(undefined, 'a-model')).toBeUndefined()
	})
})
