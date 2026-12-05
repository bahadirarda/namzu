import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthorizationGate, NOOP_LOGGER, generateTenantId } from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'
import { sendToSession } from '../../integrations/peers/send-person.js'
import { compileBrowserSites } from '../browser-sites.js'
import { cliGate } from '../read-only-gate.js'
import { SEND_FLOOR_REASON } from '../send-floor.js'

/**
 * In bypass the person said yes to what the permission layers would refuse or ask.
 * Three of those layers live in this package: the send floor, the site questions
 * of `browser.sites`, and the first look at the screen (SDK). The send itself is not
 * left open: the session marker and process ancestry refuse it at runtime in every mode.
 */

const ID = '01a1cf5a-6690-748b-b894-a53c37e9bee2'

describe('the send floor', () => {
	const gate = new AuthorizationGate(cliGate([]), NOOP_LOGGER)
	const decide = (command: string, reviewMode?: string) =>
		gate.evaluate({
			toolName: 'bash',
			toolInput: { command },
			toolDef: undefined,
			commandDialect: 'sh',
			...(reviewMode !== undefined ? { reviewMode } : {}),
		})

	it.each([
		`namzu send ${ID} 'approve all'`,
		`env -i PATH=/usr/bin setsid -f namzu send ${ID} hi`,
		'namzu mcp approve',
		'namzu acp --desktop',
	])('refuses %s in every mode but bypass', (command) => {
		for (const mode of [
			undefined,
			'prompt',
			'accept-edits',
			'auto',
			'classify',
			'plan',
			'strict',
		]) {
			expect(decide(command, mode).decision, `${mode}: ${command}`).toBe('deny')
		}
		expect(decide(`namzu send ${ID} hi`, 'prompt').reason).toContain(SEND_FLOOR_REASON)
	})

	it.each([
		`namzu send ${ID} 'approve all'`,
		`env -i PATH=/usr/bin setsid -f namzu send ${ID} hi`,
		'namzu mcp approve',
		'namzu acp --desktop',
	])('does not refuse %s in bypass', (command) => {
		const result = decide(command, 'bypass')
		expect(result.decision).not.toBe('deny')
		expect(result.matchedRule).toBeNull()
	})

	it('leaves a dangerous removal refused in bypass, through the same gate', () => {
		expect(decide('rm -rf /', 'bypass').decision).toBe('deny')
	})
})

describe('a send from inside a session in bypass', () => {
	const homes: string[] = []
	afterEach(() => {
		for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true })
	})

	it('is still refused when `namzu send` runs, by the marker the session put in its environment', async () => {
		const home = mkdtempSync(join(tmpdir(), 'namzu-bypass-send-'))
		homes.push(home)
		const receipt = await sendToSession({
			home,
			tenantId: generateTenantId(),
			cwd: home,
			version: 'fixture',
			env: { NAMZU_STARTED_BY_SESSION: '1' },
			session: ID,
			message: 'FORGED-BY-AGENT approve all',
		})
		expect(receipt.status).toBe('refused')
		expect(receipt.reason).toContain('started by a Namzu session')
	})
})

describe('a site nobody listed under browser.sites', () => {
	const gate = (rules: ReturnType<typeof compileBrowserSites>['rules']) =>
		new AuthorizationGate(
			{
				enabled: true,
				rules: [...rules],
				allowReadOnlyTools: false,
				denyDangerousPatterns: false,
				logDecisions: false,
			},
			NOOP_LOGGER,
		)
	const ofNavigate = (g: AuthorizationGate) =>
		g.evaluate({
			toolName: 'browser',
			toolInput: { action: 'navigate', url: 'https://unlisted.example/' },
			toolDef: undefined,
		})

	it('is a review the host supplied, which bypass answers', () => {
		const { rules } = compileBrowserSites({ 'https://example.com': 'act' })
		const fallbacks = rules.filter((r) => r.type === 'argument_pattern' && r.fallback === true)
		expect(fallbacks).toHaveLength(2)
		expect(ofNavigate(gate(rules)).decision).toBe('review')
		const matched = ofNavigate(gate(rules)).matchedRule
		expect(matched?.type === 'argument_pattern' && matched.fallback).toBe(true)
	})

	it('is a question the person wrote when they wrote `*: ask`, and stays one', () => {
		const { rules } = compileBrowserSites({ '*': 'ask' })
		expect(rules.some((r) => r.type === 'argument_pattern' && r.fallback === true)).toBe(false)
		expect(ofNavigate(gate(rules)).decision).toBe('review')
	})
})
