import {
	AuthorizationGate,
	type AuthorizationRule,
	type BrowserHost,
	NOOP_LOGGER,
	ToolManager,
	createBrowserTools,
	toolset,
} from '@namzu/sdk'
import { describe, expect, it } from 'vitest'

import {
	type BrowserSitesConfig,
	browserActRules,
	browserReadRules,
	compileBrowserSites,
} from '../browser-sites.js'

/**
 * The rules that go ahead of the site rules where the browser is the app's pane:
 * a page the person already said yes to needs no second question, and nothing
 * they wrote about a site is lifted by that.
 */

const host: BrowserHost = {
	id: 'fake',
	capabilities: { engine: 'fake', headless: true, screenshot: true, upload: false },
	async observe() {
		throw new Error('not called')
	},
	async act() {
		throw new Error('not called')
	},
}

const registry = new ToolManager({
	toolsets: [toolset('test', createBrowserTools(host))],
	messages: () => [],
})

function gate(rules: readonly AuthorizationRule[]) {
	return new AuthorizationGate(
		{
			enabled: true,
			rules: [...rules],
			allowReadOnlyTools: true,
			allowReadOnlyExcludeCategories: ['network'],
			denyDangerousPatterns: true,
			logDecisions: false,
		},
		NOOP_LOGGER,
	)
}

/** The decision on an input as the gate is handed it, the page's origin included. */
function decide(rules: readonly AuthorizationRule[], name: string, input: Record<string, unknown>) {
	return gate(rules).evaluate({ toolName: name, toolInput: input, toolDef: registry.get(name) })
		.decision
}

/** Where the person already said yes: the tab `t1` on this origin. */
const saidYes = (tab: string | undefined, origin: string) =>
	tab === 't1' && origin === 'https://yes.example'

const read = (sites: BrowserSitesConfig | undefined) => [
	...browserReadRules(sites, saidYes),
	...compileBrowserSites(sites).rules,
]
const act = (sites: BrowserSitesConfig | undefined) => [
	...browserActRules(sites, saidYes),
	...compileBrowserSites(sites).rules,
]
const snapshot = (origin: string, tab = 't1') => ({ action: 'snapshot', origin, tab })
const click = (origin: string, tab = 't1') => ({ action: 'click', ref: 'e1', origin, tab })

describe('reading a tab the person opened', () => {
	it('asks about a page nobody allowed, and not about one already allowed in that tab', () => {
		const rules = read(undefined)
		expect(decide(rules, 'browser', snapshot('https://other.example'))).toBe('review')
		expect(decide(rules, 'browser', snapshot('https://yes.example', 't2'))).toBe('review')
		expect(decide(rules, 'browser', snapshot('https://yes.example'))).toBe('allow')
	})

	it('keeps a written deny over an earlier yes, for the site and for every site', () => {
		expect(
			decide(read({ 'https://yes.example': 'deny' }), 'browser', snapshot('https://yes.example')),
		).toBe('deny')
		expect(decide(read({ '*': 'deny' }), 'browser', snapshot('https://yes.example'))).toBe('deny')
	})

	it("reads this machine's own pages unasked, unless the person wrote a rule for every site", () => {
		const local = snapshot('http://localhost:5173', 't9')
		expect(decide(read(undefined), 'browser', local)).toBe('allow')
		expect(decide(read({ '*': 'ask' }), 'browser', local)).toBe('review')
	})
})

describe('pressing and typing in the pane', () => {
	it('covers pressing with the one yes to a page, in that tab only', () => {
		const rules = act(undefined)
		expect(decide(rules, 'browser_act', click('https://yes.example'))).toBe('allow')
		expect(decide(rules, 'browser_act', click('https://yes.example', 't2'))).toBe('review')
		expect(decide(rules, 'browser_act', click('https://other.example'))).toBe('review')
	})

	it('answers nothing for a site the person wrote a rule for', () => {
		for (const level of ['deny', 'read', 'ask'] as const) {
			const decision = decide(
				act({ 'https://yes.example': level }),
				'browser_act',
				click('https://yes.example'),
			)
			expect(decision, level).not.toBe('allow')
		}
		expect(decide(act({ '*': 'ask' }), 'browser_act', click('https://yes.example'))).toBe('review')
	})

	it("opens and presses on this machine's own pages unasked, except a listed one", () => {
		const open = { action: 'navigate', url: 'http://127.0.0.1:3000/' }
		expect(decide(act(undefined), 'browser', open)).toBe('allow')
		expect(decide(act({ 'http://127.0.0.1:3000': 'ask' }), 'browser', open)).toBe('review')
	})
})

describe('several steps and looking', () => {
	const rules = compileBrowserSites({ 'https://example.com': 'deny' }).rules

	it('lets the carrying call of several steps through, and decides each step on its own', () => {
		expect(decide(rules, 'browser_act', { action: 'steps', steps: [] })).toBe('allow')
		expect(
			decide(rules, 'browser_act', {
				action: 'click',
				ref: 'e1',
				origin: 'https://example.com',
			}),
		).toBe('deny')
	})

	it('does not ask about resizing the view', () => {
		expect(decide(rules, 'browser', { action: 'resize', width: 800 })).toBe('allow')
	})

	it('lets a tab be selected or closed, and names no other action looking for naming a tab', () => {
		const none = compileBrowserSites(undefined).rules
		expect(decide(none, 'browser', { action: 'tabs', op: 'select', tab: 't2' })).toBe('allow')
		expect(decide(none, 'browser', { action: 'tabs', op: 'close', tab: 't2' })).toBe('allow')
		expect(
			decide(none, 'browser', { action: 'navigate', url: 'https://a.example', tab: 't2' }),
		).toBe('review')
	})
})
