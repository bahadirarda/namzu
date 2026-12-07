/**
 * Owner decision 2026-12-07: in Auto a default the host supplied (an unlisted
 * browser site) goes to the judge. Through the live rules the interactive CLI runs
 * under, that review must still read as a default, not as the send floor's
 * person-only question (`personOnlyAsk`; a predicate review that carries it).
 */

import { AuthorizationGate, NOOP_LOGGER } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import { compileBrowserSites } from '../browser-sites.js'
import { createLivePermissionRules } from '../live-rules.js'

describe('an unlisted browser site under the live rules', () => {
	it('is a default ask, which Auto hands to the judge', () => {
		const live = createLivePermissionRules({
			cwd: '/tmp/nz-live-site',
			layers: [],
			browserRules: compileBrowserSites(undefined).rules,
			trusted: () => false,
		})
		const gate = new AuthorizationGate(
			{
				enabled: true,
				rules: [...live.rules],
				allowReadOnlyTools: false,
				denyDangerousPatterns: false,
				logDecisions: false,
			},
			NOOP_LOGGER,
		)
		const result = gate.evaluate({
			toolName: 'browser',
			toolInput: { action: 'navigate', url: 'https://example.test/' },
			toolDef: undefined,
		})
		expect(result.decision).toBe('review')
		expect(result.matchedRule).toMatchObject({ type: 'predicate' })
		const rule = result.matchedRule
		if (rule?.type !== 'predicate') throw new Error('not a predicate')
		expect(rule.personOnlyAsk).toBeUndefined()
		expect(
			rule.defaultAsk?.({
				toolName: 'browser',
				toolInput: { action: 'navigate', url: 'https://example.test/' },
				toolDef: undefined,
				commandDialect: 'sh',
			}),
		).toBe(true)
	})
})
