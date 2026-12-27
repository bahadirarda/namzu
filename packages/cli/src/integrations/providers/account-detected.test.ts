/**
 * A conversation on a named account asks with that account's sign-in or not at all, and what is kept
 * for one sign-in is never shown to another.
 */

import { describe, expect, it } from 'vitest'

import type { CliAccounts } from '../accounts/open.js'
import {
	AccountUnavailableError,
	accountOnlyProviders,
	chainSignIns,
	detectedForAccount,
	signInName,
} from './account-detected.js'
import type { DetectedProvider } from './discover.js'
import { PROVIDER_REGISTRY } from './registry.js'

const usual: DetectedProvider = {
	entry: PROVIDER_REGISTRY.anthropic,
	source: { kind: 'env', envName: 'ANTHROPIC_API_KEY' },
	apiKey: 'fixture-usual',
	alternatives: [],
}

const accounts = (registry: Record<string, unknown>) => () =>
	({ registry }) as unknown as CliAccounts

const noAccounts = accounts({
	get: () => {
		throw new Error('not asked')
	},
})

describe('the sign-in a named account gives', () => {
	it('leaves the usual sign-in alone for the usual account and another provider’s', async () => {
		for (const id of [undefined, 'anthropic:default', 'openai:work'])
			await expect(detectedForAccount(usual, id, { accounts: noAccounts })).resolves.toBe(usual)
	})

	it('never stands the usual sign-in in for an account that is gone or cannot be read', async () => {
		await expect(
			detectedForAccount(usual, 'anthropic:work', {
				accounts: accounts({ get: () => undefined }),
			}),
		).rejects.toBeInstanceOf(AccountUnavailableError)
		await expect(
			detectedForAccount(usual, 'anthropic:work', {
				accounts: accounts({
					get: () => ({
						id: 'anthropic:work',
						provider: 'anthropic',
						label: 'work',
						source: { kind: 'api-key' },
					}),
					resolve: async () => {
						throw new Error('refused')
					},
				}),
			}),
		).rejects.toBeInstanceOf(AccountUnavailableError)
	})
})

describe('the name a saved model list is filed under', () => {
	const name = (found: DetectedProvider) => signInName(found, undefined, noAccounts)

	it('changes with the key and the address, and holds neither', () => {
		const own = name(usual)
		expect(own).toMatch(/^[0-9a-f]{16}$/)
		expect(name({ ...usual })).toBe(own)
		expect(name({ ...usual, apiKey: 'fixture-other' })).not.toBe(own)
		expect(name({ ...usual, baseUrl: 'https://gateway.example.com' })).not.toBe(own)
		expect(own).not.toContain('fixture')
	})

	it('tells a label set up again from the account that had it before', () => {
		const record = (createdAt: string) =>
			signInName(usual, 'anthropic:work', accounts({ get: () => ({ createdAt, display: 'work' }) }))
		expect(record('2026-10-01T00:00:00Z')).not.toBe(record('2026-10-02T00:00:00Z'))
		expect(record('2026-10-01T00:00:00Z')).not.toBe(name(usual))
	})

	it('is not invented where there is nothing to tell apart', () => {
		expect(name({ ...usual, apiKey: undefined })).toBeUndefined()
	})
})

// A renewal that gets no answer holds its read for a long time. Read side by side, opening waits for
// the slowest account and not for one after another.
/** Accounts whose credentials are handed over only when the test says so. */
function heldAccounts() {
	const asked: string[] = []
	const answers: Array<() => void> = []
	const accounts = {
		registry: {
			get: (id: string) => ({
				id,
				provider: id.split(':')[0],
				label: id.split(':')[1],
				source: { kind: 'api-key' },
			}),
			resolve: (id: string) => {
				asked.push(id)
				return new Promise((resolve) => {
					answers.push(() => resolve({ accessToken: `${id}-key` }))
				})
			},
		},
	} as unknown as CliAccounts
	return {
		accounts: () => accounts,
		asked,
		answerAll: () => {
			for (const answer of answers) answer()
		},
	}
}

it('reads the accounts of a chain at once', async () => {
	const held = heldAccounts()
	const signing = chainSignIns(
		[
			{ id: 'openai' },
			{ id: 'openai', account: 'openai:work' },
			{ id: 'anthropic', account: 'anthropic:work' },
		],
		[],
		{ accounts: held.accounts },
	)
	expect(held.asked).toEqual(['openai:work', 'anthropic:work'])
	held.answerAll()
	const signIns = await signing
	expect(signIns.of({ id: 'anthropic', account: 'anthropic:work' })?.apiKey).toBe(
		'anthropic:work-key',
	)
})

it('reads the accounts a menu needs at once, one for each provider', async () => {
	const held = heldAccounts()
	const listing = accountOnlyProviders([], ['openai:work', 'anthropic:work', 'openai:spare'], {
		accounts: held.accounts,
	})
	expect(held.asked).toEqual(['openai:work', 'anthropic:work'])
	held.answerAll()
	expect((await listing).map((item) => item.account)).toEqual(['openai:work', 'anthropic:work'])
})
