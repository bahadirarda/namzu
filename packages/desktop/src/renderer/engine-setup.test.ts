import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { NAMED_FAILURE_SENTENCES } from '../shared/named-failures.js'
import { ChatErrorBanner } from './chat-error-banner.js'
import {
	engineSetup,
	setupPlatform,
	signInHelpFor,
	signInHelpForConversation,
} from './engine-setup.js'

describe('setupPlatform', () => {
	it('reads the system from the user agent', () => {
		expect(setupPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows')
		expect(setupPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe('mac')
		expect(setupPlatform('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux')
		expect(setupPlatform('')).toBe('linux')
	})
})

describe('engineSetup', () => {
	it('knows how each engine is installed and signed in to', () => {
		expect(engineSetup('codex-cli', 'mac').install[0]?.command).toBe('npm install -g @openai/codex')
		expect(engineSetup('claude-code', 'windows').install[0]?.command).toContain('install.ps1')
		expect(engineSetup('claude-code', 'linux').install[0]?.command).toContain('install.sh')
	})
})

describe('signInHelpFor', () => {
	it('recognises the signed-out Codex error and names the engine', () => {
		expect(signInHelpFor('Codex needs you to sign in with its own account.')).toMatchObject({
			engine: 'codex-cli',
			name: 'Codex',
		})
	})
	it('gives no advice for errors that are not about signing in, or name no engine', () => {
		expect(signInHelpFor('Codex returned an invalid model page.')).toBeUndefined()
		expect(signInHelpFor('Please sign in again.')).toBeUndefined()
		expect(signInHelpFor('')).toBeUndefined()
	})
})

describe('ChatErrorBanner sign-in help', () => {
	it('offers a Sign in button and keeps Retry setup, with no command and no terminal wording', () => {
		const message = 'Codex needs you to sign in with its own account.'
		const html = renderToStaticMarkup(
			createElement(ChatErrorBanner, {
				message,
				signIn: signInHelpFor(message),
				onSignIn: () => {},
				onRetry: () => {},
				retryLabel: 'Retry setup',
			}),
		)
		expect(html).toContain('Choose Sign in to sign in to Codex')
		expect(html).toContain('Sign in</')
		expect(html).toContain('Retry setup')
		expect(html).not.toContain('<code>')
		expect(html).not.toContain('codex login')
		expect(html).not.toContain('terminal')
	})
	it('shows no sign-in lines for an ordinary error', () => {
		const html = renderToStaticMarkup(createElement(ChatErrorBanner, { message: 'Offline' }))
		expect(html).not.toContain('Sign in')
	})
})

describe('sign-in advice only for an outside engine', () => {
	const own = NAMED_FAILURE_SENTENCES['provider-sign-in-expired']
	it('never matches Namzu’s own Claude sign-in sentence', () => {
		expect(signInHelpFor(own)).toBeUndefined()
		expect(signInHelpForConversation(own, false)).toBeUndefined()
		expect(
			signInHelpForConversation('The Claude sign-in on this computer has expired.', false),
		).toBeUndefined()
	})
	it('keeps an outside engine’s own advice', () => {
		const text = 'Claude Code needs you to sign in.'
		expect(signInHelpForConversation(text, false)).toBeUndefined()
		expect(signInHelpForConversation(text, true)).toMatchObject({ engine: 'claude-code' })
	})
})
