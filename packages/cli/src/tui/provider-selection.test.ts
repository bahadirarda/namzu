import { expect, it } from 'vitest'

import type { Preferences } from '../integrations/providers/index.js'
import { selectPrimaryProvider } from './provider-selection.js'

it('preserves delegation and fallback policy when a new credential changes the primary', () => {
	const previous: Preferences = {
		version: 3,
		providers: [
			{ id: 'openai', model: 'primary-pin' },
			{ id: 'deepseek', model: 'fallback-pin' },
		],
		subagents: { active: ['reviewer'] },
		allowCapabilityMismatch: true,
	}
	const original = structuredClone(previous)
	const temporary = selectPrimaryProvider(previous, { id: 'anthropic' })
	expect(temporary).toEqual({
		...original,
		providers: [{ id: 'anthropic' }, original.providers[1]],
	})
	const laterModelSelection = selectPrimaryProvider(temporary, {
		id: 'anthropic',
		model: 'next-model',
	})
	expect(laterModelSelection).toEqual({
		...temporary,
		providers: [{ id: 'anthropic', model: 'next-model' }, original.providers[1]],
	})
	expect(previous).toEqual(original)
})

it('keeps the account a provider runs under when a model is picked', () => {
	const previous: Preferences = {
		version: 3,
		providers: [{ id: 'anthropic', model: 'first', account: 'anthropic:work' }],
		subagents: { active: [] },
	}
	const next = selectPrimaryProvider(previous, { id: 'anthropic', model: 'second' })
	expect(next.providers).toEqual([{ id: 'anthropic', model: 'second', account: 'anthropic:work' }])
})

it('keeps a head on the usual sign-in there, whatever a fallback on its provider names', () => {
	const previous: Preferences = {
		version: 3,
		providers: [
			{ id: 'anthropic', model: 'first' },
			{ id: 'anthropic', model: 'spare', account: 'anthropic:work' },
		],
		subagents: { active: [] },
	}
	const next = selectPrimaryProvider(previous, { id: 'anthropic', model: 'second' })
	expect(next.providers).toEqual([{ id: 'anthropic', model: 'second' }, previous.providers[1]])
})

it('takes the account a fallback names when its provider was not the head', () => {
	const previous: Preferences = {
		version: 3,
		providers: [
			{ id: 'openai', model: 'first' },
			{ id: 'anthropic', model: 'spare', account: 'anthropic:work' },
		],
		subagents: { active: [] },
	}
	const next = selectPrimaryProvider(previous, { id: 'anthropic', model: 'second' })
	expect(next.providers[0]).toEqual({
		id: 'anthropic',
		model: 'second',
		account: 'anthropic:work',
	})
})
