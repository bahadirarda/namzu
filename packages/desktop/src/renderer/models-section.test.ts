import { Fragment, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderConnectionView } from '../shared/protocol.js'
import { ModelsSection } from './models-section.js'
import { REJECTED_KEY_STATUS, stateWord, testOutcome } from './provider-connections-model.js'
import type { ProviderConnectionsControls } from './use-provider-connections.js'

// A menu's entries are in its open popup, which a server render leaves out: they are listed here.
vi.mock('./customize-parts.js', async (original) => {
	const actual = await original<typeof import('./customize-parts.js')>()
	const list = ({ label, items }: Parameters<typeof actual.MenuPopup>[0]) =>
		createElement(
			'ul',
			{ 'data-menu': label },
			items.map((item) =>
				createElement(
					'li',
					{ key: item.label, 'data-danger': item.danger || undefined },
					item.label,
				),
			),
		)
	return {
		...actual,
		MenuPopup: list,
		MoreMenu: ({ label, items }: Parameters<typeof actual.MoreMenu>[0]) =>
			createElement(
				Fragment,
				null,
				createElement('button', { type: 'button', 'aria-label': label }),
				list({ label, items }),
			),
	}
})

const row = (over: Partial<ProviderConnectionView>): ProviderConnectionView => ({
	id: 'openai',
	label: 'OpenAI',
	state: 'not-connected',
	canSaveKey: true,
	hasSavedKey: false,
	...over,
})
const controls = (
	over: Partial<ProviderConnectionsControls> = {},
): ProviderConnectionsControls => ({
	rows: [],
	loading: false,
	supported: true,
	reload: vi.fn(),
	save: vi.fn(async () => true),
	remove: vi.fn(async () => true),
	signOut: vi.fn(async () => true),
	test: vi.fn(async () => 'ok' as const),
	...over,
})
const render = (over?: Partial<ProviderConnectionsControls>) =>
	renderToStaticMarkup(createElement(ModelsSection, { connections: controls(over) }))
/** The entries of the menu of that name, in order; absent when there is no such menu. */
const menu = (html: string, label: string) => {
	const list = html.match(new RegExp(`<ul data-menu="${label}">(.*?)</ul>`))?.[1]
	return list === undefined
		? undefined
		: [...list.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((entry) => entry[1])
}
/** The state words of the rows, in order. */
const words = (html: string) =>
	[...html.matchAll(/<p class="models-row-status"[^>]*>(.*?)<\/p>/g)].map((found) => found[1])
const buttons = (html: string) =>
	[...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((found) => found[1])

describe('Settings ▸ Models', () => {
	it('offers account sign-in only on rows from a host that supports it', () => {
		vi.stubGlobal('window', {
			namzu: {
				startProviderSignIn: vi.fn(),
				providerSignInStatus: vi.fn(),
				cancelProviderSignIn: vi.fn(),
				completeProviderSignIn: vi.fn(),
			},
		})
		try {
			const html = render({
				rows: [
					row({ id: 'account', label: 'Account provider', canSignIn: true }),
					row({ id: 'older', label: 'Older host' }),
					row({
						id: 'connected',
						label: 'Connected provider',
						canSignIn: true,
						state: 'connected',
						how: 'namzu-sign-in',
					}),
				],
			})
			expect(words(html)).toEqual(['Not connected', 'Not connected', 'Connected'])
			// One control a row: Connect, or the menu once something is kept.
			expect(buttons(html).filter((name) => /^(Connect|More options)/.test(name ?? ''))).toEqual([
				'Connect Account provider',
				'Connect Older host',
				'More options for Connected provider',
			])
			expect(menu(html, 'Connect Account provider')).toEqual(['Sign in', 'Add API key'])
			// With one way in, Connect is that way and opens no menu.
			expect(menu(html, 'Connect Older host')).toBeUndefined()
			expect(menu(html, 'More options for Connected provider')).toEqual([
				'Sign in again',
				'Add API key',
				'Check again',
			])
			// How it is connected is said on hover, not as the state word.
			expect(html).toContain('title="Connected with your Namzu sign-in"')
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('tells a first-timer what to do and offers Connect on each provider that takes a key', () => {
		const html = render({
			rows: [
				row({ id: 'anthropic', label: 'Anthropic (Claude)', help: 'Or sign in with Claude Code.' }),
				row({ id: 'codex', label: 'OpenAI (Codex subscription)', canSaveKey: false }),
			],
		})
		expect(html).toContain('Namzu needs one connected provider')
		// One name a service, the same as on the first-run page.
		expect(html).toContain('<h3 class="models-row-name">ChatGPT</h3>')
		expect(buttons(html)).toContain('Connect Anthropic')
		expect(html).toContain('Or sign in with Claude Code.')
		expect(words(html)).toEqual(['Not connected', 'Not connected'])
		// A subscription provider offers no key, and with no way in here it has no control.
		expect(buttons(html)).not.toContain('Connect ChatGPT')
		expect(buttons(html)).not.toContain('More options for ChatGPT')
		expect(html).toContain('Keys stay on this computer')
	})

	it('shows a connected provider as one word, with Replace, Check and Remove behind its menu', () => {
		const html = render({
			rows: [row({ state: 'connected', how: 'saved-key', hasSavedKey: true })],
		})
		expect(words(html)).toEqual(['Connected'])
		expect(html).toContain('title="Connected with the key you saved"')
		expect(menu(html, 'More options for OpenAI')).toEqual([
			'Replace key',
			'Check again',
			'Remove key',
		])
		expect(html).toContain('<li data-danger="true">Remove key</li>')
		expect(html).toContain('Namzu answers with the providers marked connected.')
	})

	it('never draws a key and does not offer Remove for a key from the environment', () => {
		const html = render({
			rows: [row({ state: 'connected', how: 'environment', envName: 'OPENAI_API_KEY' })],
		})
		expect(words(html)).toEqual(['Connected'])
		// The variable name is for a tooltip, not the status line.
		expect(html).toContain(
			'title="The key comes from the OPENAI_API_KEY setting on this computer."',
		)
		expect(html).not.toContain('>Connected with the key in')
		expect(menu(html, 'More options for OpenAI')).toEqual(['Add API key', 'Check again'])
		expect(html).not.toContain('Remove key')
		expect(html).not.toContain('type="password"')
	})

	it('has no Check again where there is no key to check', () => {
		const html = render({
			rows: [
				row({
					id: 'ollama',
					label: 'Ollama (local)',
					canSaveKey: false,
					state: 'connected',
					how: 'local',
				}),
			],
		})
		expect(words(html)).toEqual(['Connected'])
		expect(buttons(html).filter((name) => /^(Connect|More options)/.test(name ?? ''))).toEqual([])
	})

	it('says plainly when this build cannot connect providers, and shows a failure as an alert', () => {
		expect(render({ supported: false })).toContain('Update Namzu')
		const failed = render({ rows: [row({})], error: 'Namzu could not save the key.' })
		expect(failed).toContain('role="alert"')
		expect(failed).toContain('Namzu could not save the key.')
	})

	it('tells an unconnected row what to do, including one that takes no key', () => {
		const html = render({
			rows: [
				row({ id: 'ollama', label: 'Ollama (local)', canSaveKey: false }),
				row({ id: 'openai', label: 'OpenAI' }),
			],
		})
		expect(html).toContain('Start Ollama on this computer and Namzu will find it.')
		expect(buttons(html)).toContain('Connect OpenAI')
		expect(html).not.toContain('Add an API key to use OpenAI.')
	})

	it('says plainly what each check found', () => {
		expect(testOutcome('quota', 'OpenAI').text).toBe(
			'OpenAI says this account is out of credit. Add credit with OpenAI, then check again.',
		)
		expect(testOutcome('busy', 'OpenAI').text).toBe(
			'OpenAI is busy right now. Check again in a minute.',
		)
		expect(testOutcome('down', 'OpenAI').text).toBe(
			'OpenAI had a problem on its side. Check again in a few minutes.',
		)
		expect(testOutcome('no-answer', 'OpenAI').text).toBe(
			'OpenAI didn’t answer. Check your internet connection, then check again.',
		)
		expect(testOutcome('unchecked', 'Anthropic (Claude)', 'claude-sign-in').text).toBe(
			'Namzu can’t check this sign-in ahead of time. Send a message to try it.',
		)
		const keyed = testOutcome('unchecked', 'OpenAI', 'saved-key').text
		expect(keyed).toBe('Namzu can’t check OpenAI keys ahead of time. Send a message to try it.')
		expect(keyed).not.toMatch(/saved but not confirmed/)
	})

	it('has one state word a row, and a refused key outranks what the list says', () => {
		const connected = row({ state: 'connected', how: 'saved-key' })
		expect(stateWord(connected)).toBe('Connected')
		expect(stateWord(connected, true)).toBe(REJECTED_KEY_STATUS)
		expect(REJECTED_KEY_STATUS).toBe('Key not accepted')
		expect(stateWord(row({}))).toBe('Not connected')
		expect(stateWord(row({ state: 'unknown' }))).toBe('Status not known')
		const proxy = (over: Partial<ProviderConnectionView>) =>
			stateWord(row({ id: 'm365copilot', ...over }))
		expect(proxy({ proxy: 'needs-key' })).toBe('Needs key')
		expect(proxy({ proxy: 'needs-sign-in' })).toBe('Needs sign-in')
		// Namzu's own Microsoft sign-in is connected, whatever a proxy on the side says.
		expect(proxy({ proxy: 'needs-key', account: 'Ada' })).toBe('Connected')
	})

	it('lists nothing as free: with nothing connected it says a connection is needed', () => {
		const html = render({
			rows: [row({ id: 'zen', label: 'OpenCode Zen', state: 'not-connected' })],
		})
		expect(html).toContain('Namzu needs one connected provider')
		expect(html).not.toMatch(/free/i)
	})

	describe('the Microsoft 365 Copilot row', () => {
		const microsoft = (over: Partial<ProviderConnectionView> = {}) =>
			row({
				id: 'm365copilot',
				label: 'Microsoft 365 Copilot',
				canSignIn: true,
				canSaveKey: true,
				...over,
			})
		const bridge = {
			startProviderSignIn: vi.fn(),
			providerSignInStatus: vi.fn(),
			cancelProviderSignIn: vi.fn(),
			completeProviderSignIn: vi.fn(),
		}

		it('offers Sign in with Microsoft, with the honest note, before anyone is signed in', () => {
			vi.stubGlobal('window', { namzu: bridge })
			try {
				const html = render({ rows: [microsoft()] })
				expect(words(html)).toEqual(['Not connected'])
				expect(buttons(html)).toContain('Connect Microsoft 365 Copilot')
				expect(menu(html, 'Connect Microsoft 365 Copilot')).toEqual([
					'Sign in with Microsoft',
					'Add proxy key',
					'Check again',
				])
				expect(html).toContain('Microsoft has not approved this route')
				expect(html).not.toContain('Sign out')
			} finally {
				vi.unstubAllGlobals()
			}
		})

		it('says who is signed in, offers Sign out, and no second Sign in', () => {
			vi.stubGlobal('window', { namzu: bridge })
			try {
				const html = render({
					rows: [microsoft({ account: 'Ada Lovelace (ada@contoso.example)' })],
				})
				expect(words(html)).toEqual(['Connected'])
				expect(html).toContain('Signed in as Ada Lovelace (ada@contoso.example)')
				expect(menu(html, 'More options for Microsoft 365 Copilot')).toEqual([
					'Add proxy key',
					'Check again',
					'Sign out',
				])
				expect(html).not.toContain('Sign in with Microsoft')
				expect(html).not.toContain('Microsoft has not approved this route')
			} finally {
				vi.unstubAllGlobals()
			}
		})
	})
})
