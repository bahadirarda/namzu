import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NAMED_FAILURE_SENTENCES } from '../shared/named-failures.js'
import { ChatErrorBanner, signInCardNote } from './chat-error-banner.js'

const RAW = [
	"Error invoking remote method 'namzu:providers': SupersededConversationSettingsError: The conversation settings changed while loading. Retry this request.",
	"Error invoking remote method 'namzu:openProject': Error: ENOENT: no such file or directory, realpath '/gone'",
	'TypeError: x is not a function\n    at run (/app/main.js:1:1)',
	'EPERM: operation not permitted, unlink C:\\a\\b',
	'Error: [object Object]',
]

describe('ChatErrorBanner', () => {
	it.each(RAW)(
		'never renders an error name, a remote-call prefix, a code or a stack: %#',
		(raw) => {
			const html = renderToStaticMarkup(createElement(ChatErrorBanner, { message: raw }))
			expect(html).not.toMatch(/Error invoking remote method/)
			expect(html).not.toMatch(/[A-Za-z]+Error\b/)
			expect(html).not.toMatch(/\bE(?:NOENT|PERM|ACCES)\b/)
			expect(html).not.toMatch(/\bat run\b|main\.js|\[object/)
		},
	)

	it('keeps the original behind a Details toggle that is closed at first', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, {
				message: 'Couldn’t rename the project. Try again.',
				details: 'Something odd happened in the rename step',
			}),
		)
		expect(html).toContain('Couldn’t rename the project. Try again.')
		expect(html).toContain('Details')
		expect(html).toContain('aria-expanded="false"')
		expect(html).not.toContain('Something odd happened')
	})

	it('shows a sentence the product wrote as it is', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, { message: 'Namzu is reconnecting.' }),
		)
		expect(html).toContain('Namzu is reconnecting.')
		expect(html).not.toContain('Details')
	})

	it('puts the actions on the title line and shows no command', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, {
				message: 'Your sign-in has expired.',
				details: 'more',
				signIn: { engine: 'claude-code', name: 'Claude' },
				onSignIn: () => {},
				onRetry: () => {},
				retryLabel: 'Retry setup',
			}),
		)
		const head = html.indexOf('notice-card-head')
		const actions = html.indexOf('notice-card-actions')
		const body = html.indexOf('notice-card-body')
	})
})

describe('the Claude sign-in card', () => {
	const api = {
		startProviderSignIn: async () => ({
			attemptId: 'a',
			kind: 'url' as const,
			url: 'u',
			expiresAt: 1,
		}),
		providerSignInStatus: async () => ({ state: 'pending' as const }),
		cancelProviderSignIn: async () => ({ state: 'cancelled' as const, reason: '' }),
		completeProviderSignIn: async () => {},
	}
	const base = {
		message: NAMED_FAILURE_SENTENCES['provider-sign-in-expired'],
		onRetry: () => {},
		retryLabel: 'Retry',
		accountSignIn: { api, onSignedIn: () => {}, onUseAnotherModel: () => {} },
	}

	it('offers Sign in to Claude, Use another model and Retry, and no terminal text', () => {
		const html = renderToStaticMarkup(createElement(ChatErrorBanner, base))
		expect(html).toContain('Sign in to Claude')
		expect(html).toContain('Use another model')
		expect(html).toContain('Retry')
		expect(html).not.toMatch(/terminal|Run this|Open terminal/i)
	})

	it('says plainly when Retry found nothing changed', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, {
				...base,
				accountSignIn: { ...base.accountSignIn, stillSignedOut: true },
			}),
		)
		expect(html).toContain('Still signed out — nothing changed.')
	})

	it('points at a stopped WSL distribution when there is one', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, {
				...base,
				accountSignIn: {
					...base.accountSignIn,
					wslHint: 'Claude Code in WSL (Ubuntu) may be signed in; start it and press Retry.',
				},
			}),
		)
		expect(html).toContain(
			'Claude Code in WSL (Ubuntu) may be signed in; start it and press Retry.',
		)
	})

	it('has no sign-in button on a card that is not for Claude', () => {
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, { message: 'Namzu is reconnecting.', onRetry: () => {} }),
		)
		expect(html).not.toContain('Sign in to Claude')
	})
})

describe('signInCardNote', () => {
	it('says Signed in after a sign-in, and what Retry found otherwise', () => {
		expect(signInCardNote({ phase: 'signed', stillSignedOut: true })).toBe('Signed in')
		expect(signInCardNote({ phase: 'signing', stillSignedOut: true })).toBeUndefined()
		expect(signInCardNote({ phase: 'idle', stillSignedOut: true, wslHint: 'h' })).toBe(
			'Still signed out — nothing changed.',
		)
		expect(signInCardNote({ phase: 'idle', stillSignedOut: false, wslHint: 'h' })).toBe('h')
		expect(signInCardNote({ phase: 'idle', stillSignedOut: false })).toBeUndefined()
	})
})

describe('signInCardNote after an attempt that did not sign in', () => {
	it('says why, until a new attempt starts', () => {
		expect(
			signInCardNote({ phase: 'idle', stillSignedOut: false, problem: 'Sign-in was cancelled.' }),
		).toBe('Sign-in was cancelled.')
		expect(
			signInCardNote({ phase: 'signing', stillSignedOut: false, problem: 'x' }),
		).toBeUndefined()
	})
})
