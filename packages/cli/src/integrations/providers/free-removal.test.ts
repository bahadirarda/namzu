import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import type { DetectedProvider } from './discover.js'
import { FREE_MODELS_REMOVED_NOTICE, retireFreeZenSelection } from './free-removal.js'
import { preferencesPath, readPreferences, writePreferences } from './preferences.js'
import { PROVIDER_REGISTRY } from './registry.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-free-removal-'))
})
afterEach(() => removeTempDir(home))

const keyedZen: DetectedProvider = {
	entry: PROVIDER_REGISTRY.zen,
	apiKey: 'real-key',
	source: { kind: 'env', envName: 'OPENCODE_API_KEY' },
	alternatives: [],
}

const prefs = (providers: { id: 'zen' | 'openai'; model?: string }[]) =>
	({ version: 3, providers, subagents: { active: [] } }) as const

describe('a saved free Zen choice', () => {
	it('is cleared once, and the file goes when it was the only member', () => {
		const saved = prefs([{ id: 'zen', model: 'space-bunny-free' }])
		writePreferences(saved, home)
		expect(retireFreeZenSelection(saved, [], home)).toBe(FREE_MODELS_REMOVED_NOTICE)
		expect(existsSync(preferencesPath(home))).toBe(false)
		expect(readPreferences(home)).toEqual({ status: 'missing' })
	})

	it('also catches a Zen member with no model, which meant the old free default', () => {
		const saved = prefs([{ id: 'zen' }])
		writePreferences(saved, home)
		expect(retireFreeZenSelection(saved, [], home)).toBe(FREE_MODELS_REMOVED_NOTICE)
	})

	it('keeps the other members of the chain', () => {
		const saved = prefs([{ id: 'zen', model: 'space-bunny-free' }, { id: 'openai' }])
		writePreferences(saved, home)
		expect(retireFreeZenSelection(saved, [], home)).toBe(FREE_MODELS_REMOVED_NOTICE)
		const after = readPreferences(home)
		expect(after.status === 'ok' && after.prefs.providers).toEqual([{ id: 'openai' }])
	})

	it('stays when Zen has a real key behind it', () => {
		const saved = prefs([{ id: 'zen', model: 'big-pickle' }])
		writePreferences(saved, home)
		expect(retireFreeZenSelection(saved, [keyedZen], home)).toBeNull()
		expect(existsSync(preferencesPath(home))).toBe(true)
	})

	it('leaves a paid Zen model and other providers alone', () => {
		const saved = prefs([{ id: 'zen', model: 'glm-5.3-flash' }, { id: 'openai' }])
		writePreferences(saved, home)
		expect(retireFreeZenSelection(saved, [], home)).toBeNull()
	})

	it('says nothing the second time', () => {
		const saved = prefs([{ id: 'zen', model: 'space-bunny-free' }])
		writePreferences(saved, home)
		retireFreeZenSelection(saved, [], home)
		expect(readPreferences(home)).toEqual({ status: 'missing' })
	})
})
