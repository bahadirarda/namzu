import { describe, expect, it } from 'vitest'

import { type SlashContext, statusRows } from './slashCommands.js'
import { statusAccount } from './status-account.js'

const session = (
	credentialKind: 'sign-in' | 'key' | 'helper',
	label?: string,
): Parameters<typeof statusAccount>[0] => ({
	providerId: 'anthropic',
	credentialKind,
	...(label ? { account: { id: label, label, provider: 'anthropic' } } : {}),
})

describe('the Account row of /status', () => {
	it('names the usual sign-in or the saved account, with the plan when it is known', () => {
		expect(statusAccount(session('sign-in'), 'Max')).toBe('Claude · default (Max)')
		expect(statusAccount(session('sign-in', 'work'))).toBe('Claude · work')
		expect(statusAccount(session('key', 'team-key'))).toBe('Claude · team-key')
	})

	it('is absent for a plain API key or a key helper', () => {
		expect(statusAccount(session('key'))).toBeUndefined()
		expect(statusAccount(session('key', 'default'))).toBeUndefined()
		expect(statusAccount(session('helper'))).toBeUndefined()
		expect(statusAccount(null)).toBeUndefined()
	})
})

describe('/status', () => {
	const rows = (accountRow?: string) =>
		statusRows({
			cwd: '/tmp',
			permissions: { currentMode: () => ({ mode: 'prompt', source: 'session' }) },
			reasoningEffort: { current: () => undefined },
			providerSummary: 'Anthropic',
			instructionFiles: [],
			...(accountRow ? { accountRow } : {}),
		} as unknown as SlashContext).map(([label]) => label)

	it('shows the account under the provider, and no row without one', () => {
		const shown = rows('Claude · default')
		expect(shown[shown.indexOf('Provider') + 1]).toBe('Account')
		expect(rows()).not.toContain('Account')
	})
})
