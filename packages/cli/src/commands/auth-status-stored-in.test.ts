import { afterEach, describe, expect, it } from 'vitest'

import { configureCredentialStore } from '../integrations/credentials/mode.js'

import type { DetectedProvider } from '../integrations/providers/discover.js'
import { PROVIDER_REGISTRY } from '../integrations/providers/registry.js'
import { authStatusRows, renderAuthStatus } from './auth-status.js'

const NOW = 1_800_000_000_000
const PATH = '/home/u/.namzu/credentials.json'
const SECRET = 'sk-ant-oat01-SECRETVALUE'

const stored: DetectedProvider = {
	entry: PROVIDER_REGISTRY['anthropic'],
	source: { kind: 'stored', path: PATH },
	apiKey: SECRET,
	oauth: { refreshToken: 'rt', expiresAt: NOW + 1000, origin: 'stored' },
	alternatives: [{ kind: 'env', envName: 'ANTHROPIC_API_KEY' }],
}
const fromEnv: DetectedProvider = {
	entry: PROVIDER_REGISTRY['openai'],
	source: { kind: 'env', envName: 'OPENAI_API_KEY' },
	apiKey: SECRET,
	alternatives: [],
}

describe('namzu auth status: where a sign-in is stored', () => {
	it('names the place for a sign-in Namzu keeps, and nothing for the rest', () => {
		const rows = authStatusRows([stored, fromEnv], NOW)
		expect(rows.map((row) => [row.provider, row.kind, row.storedIn])).toEqual([
			['anthropic', 'subscription', `plain file, owner-only (${PATH})`],
			['anthropic', 'environment', undefined],
			['openai', 'environment', undefined],
		])
		// The JSON rows carry the field only where there is one.
		expect(JSON.stringify(rows)).not.toContain('"storedIn":null')
		expect(Object.keys(rows[1] ?? {})).not.toContain('storedIn')
	})

	it('says it for a saved key and a saved Gemini key, and for the Desktop file read in place', () => {
		const rows = authStatusRows(
			[
				{
					entry: PROVIDER_REGISTRY['openai'],
					source: { kind: 'stored-api-key', path: '/h/.namzu/api-keys.json' },
					apiKey: SECRET,
					alternatives: [],
				},
				{
					entry: PROVIDER_REGISTRY.google,
					source: { kind: 'stored-gemini-key', path: '/h/.namzu/gemini-api-key.json' },
					apiKey: SECRET,
					alternatives: [],
				},
				{
					entry: PROVIDER_REGISTRY.codex,
					source: {
						kind: 'stored',
						path: '/mnt/c/Users/u/.namzu/credentials.json',
						shared: 'desktop',
					},
					apiKey: SECRET,
					codex: { accountId: 'a', expiresAt: NOW + 1000, origin: 'stored' },
					alternatives: [],
				},
			],
			NOW,
		)
		expect(rows.map((row) => row.storedIn)).toEqual([
			'plain file, owner-only (/h/.namzu/api-keys.json)',
			'plain file, owner-only (/h/.namzu/gemini-api-key.json)',
			"plain file, owner-only (/mnt/c/Users/u/.namzu/credentials.json (Namzu Desktop's file on Windows))",
		])
	})

	it('prints a "stored in" line under the row and one note that the file is plain', () => {
		const text = renderAuthStatus(authStatusRows([stored, fromEnv], NOW), 100)
		expect(text).toContain(`stored in: plain file, owner-only (${PATH})`)
		expect(text).toContain(
			'This build keeps sign-ins in a plain file only your account can open. They are not encrypted.',
		)
		expect(text).not.toContain(SECRET)
		// One line per sign-in Namzu stores; the environment rows have none.
		expect(text.match(/stored in:/g)).toHaveLength(1)
	})

	it('prints no note when nothing is stored by Namzu', () => {
		const text = renderAuthStatus(authStatusRows([fromEnv], NOW), 100)
		expect(text).not.toContain('stored in:')
		expect(text).not.toContain('plain file')
	})

	it('wraps the line inside a narrow window', () => {
		const text = renderAuthStatus(authStatusRows([stored], NOW), 40)
		for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(40)
		expect(text).toContain('stored in:')
	})

	it('says storage is off, with the rows and without them', () => {
		const rows = authStatusRows([fromEnv], NOW)
		const withRows = renderAuthStatus(rows, 100, { storageOff: true })
		expect(withRows).toContain('credential storage is turned off (NAMZU_CREDENTIAL_STORE=none)')
		expect(withRows).toContain('OPENAI_API_KEY')
		const empty = renderAuthStatus([], 100, { storageOff: true })
		expect(empty).toContain('No credentials found')
		expect(empty).toContain('credential storage is turned off')
		expect(renderAuthStatus(rows, 100)).not.toContain('turned off')
	})
})

describe('namzu auth status with the operating system store chosen', () => {
	afterEach(() => configureCredentialStore(undefined))

	it('names the store, not a file, and says it was the choice', () => {
		configureCredentialStore('os')
		const rows = authStatusRows([stored], NOW)
		const storedIn = rows[0]?.storedIn
		expect(storedIn).toMatch(/^(macOS Keychain|Secret Service|the operating system store)/u)
		expect(storedIn).not.toContain(PATH)
		const text = renderAuthStatus(rows, 100, { osStore: { problem: null } })
		expect(text).toContain("operating system's secret store, as you chose")
		expect(text).not.toContain('not encrypted')
	})

	it('prints the plain sentence when the store could not be reached', () => {
		const text = renderAuthStatus([], 100, {
			osStore: { problem: 'No Secret Service is running (there is no desktop session bus).' },
		})
		expect(text).toContain('Note: No Secret Service is running')
	})
})
