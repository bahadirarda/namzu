import { describe, expect, it } from 'vitest'

import { connectionsFrom } from './connections.js'
import type { DetectedProvider } from './discover.js'
import { PROVIDER_REGISTRY } from './registry.js'

describe('provider connections: where a credential is stored', () => {
	const home = '/tmp/namzu-connections-stored-in-no-such-home'
	const rows = (found: DetectedProvider[]) =>
		new Map(connectionsFrom(found, home).map((row) => [row.id, row]))

	it('names the file for a sign-in or key Namzu keeps, and says nothing for the rest', () => {
		const byId = rows([
			{
				entry: PROVIDER_REGISTRY.anthropic,
				source: { kind: 'stored', path: '/h/.namzu/credentials.json' },
				alternatives: [],
			},
			{
				entry: PROVIDER_REGISTRY.openai,
				source: { kind: 'stored-api-key', path: '/h/.namzu/api-keys.json' },
				alternatives: [],
			},
			{
				entry: PROVIDER_REGISTRY.deepseek,
				source: { kind: 'env', envName: 'DEEPSEEK_API_KEY' },
				alternatives: [],
			},
		])
		expect(byId.get('anthropic')?.storedIn).toBe(
			'plain file, owner-only (/h/.namzu/credentials.json)',
		)
		expect(byId.get('openai')?.storedIn).toBe('plain file, owner-only (/h/.namzu/api-keys.json)')
		expect(byId.get('deepseek')).not.toHaveProperty('storedIn')
		// A provider that was not found has no line either.
		expect(byId.get('openrouter')).not.toHaveProperty('storedIn')
	})
})
