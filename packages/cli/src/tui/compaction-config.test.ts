import { describe, expect, it } from 'vitest'
import { DEFAULT_SOFT_TARGET_HEADROOM, compactionConfigFor } from './agent.js'

/**
 * The terminal's compaction settings reach the kernel through one function,
 * for the interactive session, `exec`, the desktop host (`acp`), scheduled
 * runs, the manual and idle passes and sub-agents alike. The default headroom
 * lives there and nowhere else.
 */
describe("the terminal's compaction configuration", () => {
	it('asks for a headroom of 0.05 when none was set', () => {
		expect(DEFAULT_SOFT_TARGET_HEADROOM).toBe(0.05)
		expect(compactionConfigFor(undefined).softTargetHeadroom).toBe(0.05)
		expect(compactionConfigFor({}).softTargetHeadroom).toBe(0.05)
		expect(compactionConfigFor({ strategy: 'salience' }).softTargetHeadroom).toBe(0.05)
		expect(compactionConfigFor({ autoCompactWindowTokens: 50_000 }).softTargetHeadroom).toBe(0.05)
	})

	it('lets an explicit value win, zero included', () => {
		expect(compactionConfigFor({ softTargetHeadroom: 0.1 }).softTargetHeadroom).toBe(0.1)
		expect(compactionConfigFor({ softTargetHeadroom: 0 }).softTargetHeadroom).toBe(0)
		expect(compactionConfigFor({ softTargetHeadroom: 1 }).softTargetHeadroom).toBe(1)
	})

	it('gives a strategy other than salience no headroom from the default', () => {
		expect('softTargetHeadroom' in compactionConfigFor({ strategy: 'structured' })).toBe(false)
		// Said outright, it is passed on as written.
		expect(
			compactionConfigFor({ strategy: 'structured', softTargetHeadroom: 0.1 }).softTargetHeadroom,
		).toBe(0.1)
	})

	it('changes nothing else when a headroom is set', () => {
		const { softTargetHeadroom, ...rest } = compactionConfigFor({ softTargetHeadroom: 0.15 })
		expect(softTargetHeadroom).toBe(0.15)
		const { softTargetHeadroom: _d, ...base } = compactionConfigFor(undefined)
		expect(rest).toEqual(base)
	})
})

describe('a size picked for a model', () => {
	const byModel = { 'anthropic/a': 400_000, 'anthropic/b': 'auto' } as const
	const global = { autoCompactWindowTokens: 600_000 }

	it('sets the size and the structured strategy for that model alone', () => {
		const picked = compactionConfigFor(global, {
			modelKey: 'anthropic/a',
			byModel,
		})
		expect(picked.autoCompactWindowTokens).toBe(400_000)
		expect(picked.strategy).toBe('structured')
		const other = compactionConfigFor(global, {
			modelKey: 'anthropic/c',
			byModel,
		})
		expect(other.autoCompactWindowTokens).toBe(600_000)
		expect(other.strategy).toBe('salience')
		// A delegated agent is given no model, so no pick.
		expect(compactionConfigFor(global).autoCompactWindowTokens).toBe(600_000)
	})

	it('keeps a strategy the person configured', () => {
		const config = compactionConfigFor(
			{ strategy: 'salience' },
			{ modelKey: 'anthropic/a', byModel },
		)
		expect(config.strategy).toBe('salience')
		expect(config.autoCompactWindowTokens).toBe(400_000)
	})

	it("returns to the model's window on a picked auto", () => {
		const config = compactionConfigFor(global, {
			modelKey: 'anthropic/b',
			byModel,
		})
		expect('autoCompactWindowTokens' in config).toBe(false)
		expect(config.strategy).toBe('salience')
	})

	it('changes nothing for a person who picked nothing', () => {
		expect(compactionConfigFor(global, { modelKey: 'anthropic/a', byModel: {} })).toEqual(
			compactionConfigFor(global),
		)
	})
})
