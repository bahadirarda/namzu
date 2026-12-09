import { describe, expect, it } from 'vitest'
import type { ProviderConnectionView } from '../shared/protocol.js'
import {
	connectedCount,
	connectionStatus,
	isSignedInToMicrosoft,
	keyNoun,
	keyProblem,
	proxyCheckOutcome,
	proxyHint,
	savedKeyIgnoredNote,
	testOutcome,
	wslStoppedHint,
} from './provider-connections-model.js'

const row = (over: Partial<ProviderConnectionView>): ProviderConnectionView => ({
	id: 'openai',
	label: 'OpenAI',
	state: 'connected',
	canSaveKey: true,
	hasSavedKey: false,
	...over,
})

describe('connectionStatus', () => {
	it.each([
		[{ state: 'not-connected' as const }, 'Not connected'],
		[
			{ how: 'environment' as const, envName: 'OPENAI_API_KEY' },
			'Connected with a key from your computer’s settings',
		],
		[{ how: 'saved-key' as const }, 'Connected with the key you saved'],
		[{ how: 'claude-sign-in' as const }, 'Connected with your Claude sign-in'],
		[{ how: 'codex-sign-in' as const }, 'Connected with your ChatGPT or Codex sign-in'],
		[{ how: 'local' as const }, 'Running on this computer'],
	])('words %j', (over, text) => {
		expect(connectionStatus(row(over))).toBe(text)
	})
})

describe('testOutcome', () => {
	it('answers in plain words and never claims a check that did not happen', () => {
		expect(testOutcome('ok', 'OpenAI')).toEqual({ text: 'OpenAI accepted the key.', tone: 'good' })
		expect(testOutcome('rejected', 'OpenAI').tone).toBe('bad')
		expect(testOutcome('rejected', 'OpenAI').text).not.toMatch(/401|HTTP/)
		expect(testOutcome('missing', 'OpenAI').tone).toBe('bad')
		const unchecked = testOutcome('unchecked', 'OpenAI')
		expect(unchecked.tone).toBe('quiet')
		expect(unchecked.text).toContain('Send a message to try it')
	})
})

describe('keyProblem', () => {
	it('catches an empty, spaced or oversized paste and accepts a plain key', () => {
		expect(keyProblem('')).toContain('Paste')
		expect(keyProblem('  ')).toContain('Paste')
		expect(keyProblem('sk-abc def')).toContain('no spaces')
		expect(keyProblem('x'.repeat(5000))).toContain('too long')
		expect(keyProblem('  sk-abc123  ')).toBeUndefined()
	})
})

it('counts only connected providers', () => {
	expect(connectedCount([row({}), row({ state: 'not-connected' })])).toBe(1)
})

describe('savedKeyIgnoredNote', () => {
	it('says the environment key is used when a saved one exists too, and names no key', () => {
		const note = savedKeyIgnoredNote(
			row({ how: 'environment', envName: 'OPENAI_API_KEY', hasSavedKey: true }),
		)
		expect(note).toContain('OPENAI_API_KEY')
		expect(note).toContain('is used')
		expect(note).toContain('saved here is not used')
	})
	it('says nothing without both, or when something else supplies the key', () => {
		expect(savedKeyIgnoredNote(row({ how: 'environment', hasSavedKey: false }))).toBeUndefined()
		expect(savedKeyIgnoredNote(row({ how: 'saved-key', hasSavedKey: true }))).toBeUndefined()
	})
})

describe('a sign-in borrowed from WSL', () => {
	it('says where it came from', () => {
		expect(
			connectionStatus(row({ id: 'anthropic', how: 'claude-sign-in', fromWsl: 'Ubuntu' })),
		).toBe('Using Claude Code’s sign-in from WSL (Ubuntu)')
		expect(connectionStatus(row({ id: 'anthropic', how: 'claude-sign-in' }))).toBe(
			'Connected with your Claude sign-in',
		)
	})
	it('points at a stopped distribution only for Claude and ChatGPT sign-ins', () => {
		const stopped = row({ id: 'anthropic', state: 'not-connected', wslStopped: ['Ubuntu'] })
		expect(wslStoppedHint(stopped)).toBe(
			'Claude Code in WSL (Ubuntu) may be signed in; start it and press Retry.',
		)
		expect(wslStoppedHint({ ...stopped, wslStopped: ['A', 'B'] })).toContain('(A or B)')
		expect(wslStoppedHint({ ...stopped, id: 'openai' })).toBeUndefined()
		expect(wslStoppedHint(row({ id: 'anthropic' }))).toBeUndefined()
	})
})

describe('the Microsoft 365 proxy row', () => {
	const proxy = (over: Partial<ProviderConnectionView> = {}) =>
		row({ id: 'm365copilot', label: 'Microsoft 365 Copilot', how: 'local', ...over })
	it('says Found, Not found or Needs its key', () => {
		expect(connectionStatus(proxy())).toBe('Found on this computer')
		expect(connectionStatus(proxy({ state: 'not-connected', how: undefined }))).toBe('Not found')
		expect(connectionStatus(proxy({ proxy: 'needs-key' }))).toBe('Needs its key')
		expect(connectionStatus(proxy({ proxy: 'needs-sign-in' }))).toBe('Needs you to sign in again')
	})
	it('tells what to do, and says nothing when it is ready', () => {
		expect(proxyHint(proxy())).toBeUndefined()
		expect(proxyHint(proxy({ state: 'not-connected' }))).toContain('Check again')
		expect(proxyHint(proxy({ proxy: 'needs-key' }))).toContain('key you started it with')
		expect(proxyHint(proxy({ proxy: 'needs-sign-in' }))).toContain('not in Namzu')
		expect(proxyHint(row({}))).toBeUndefined()
	})
	it('names the account Namzu is signed in as, ahead of the proxy words', () => {
		const account = 'Ada Lovelace (ada@contoso.example)'
		expect(isSignedInToMicrosoft(proxy({ account }))).toBe(true)
		expect(isSignedInToMicrosoft(proxy())).toBe(false)
		expect(isSignedInToMicrosoft(row({ id: 'openai', account }))).toBe(false)
		expect(connectionStatus(proxy({ account }))).toBe(`Signed in as ${account}`)
		expect(connectionStatus(proxy({ account, state: 'not-connected', how: undefined }))).toBe(
			`Signed in as ${account}`,
		)
		expect(proxyHint(proxy({ account, route: 'sign-in' }))).toContain('over this sign-in')
		expect(proxyHint(proxy({ account, route: 'proxy' }))).toContain('proxy you named')
	})
	it('calls a pasted key a proxy key, and reads a check in plain words', () => {
		expect(keyNoun(proxy())).toBe('proxy key')
		expect(keyNoun(row({}))).toBe('API key')
		expect(proxyCheckOutcome('ok').tone).toBe('good')
		expect(proxyCheckOutcome('rejected').tone).toBe('bad')
		expect(proxyCheckOutcome('no-answer').tone).toBe('quiet')
	})
})
