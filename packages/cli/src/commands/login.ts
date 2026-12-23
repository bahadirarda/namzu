/**
 * `namzu auth login` / `namzu auth logout` — sign in without a running TUI.
 *
 * ## Why this exists, having been argued against
 *
 * When the sign-in shipped, a standalone command was declined: the TUI already
 * offered `/login`, and a second entry point is a second thing to document.
 * That reasoning had a hole, and an operator found it on the first day.
 *
 * `/login` is a slash command, slash commands are typed into the composer, and
 * **the composer does not exist during the provider picker.** So the one
 * operator who most needs to sign in — the one with no credential at all, whom
 * namzu routes straight to the picker — is the one operator who cannot reach
 * the command. There was no other route: nothing else writes the credential
 * store. A capability with no reachable entry point is not a capability, and
 * "it is reachable from the screen you cannot get to" is the shape this
 * repository has spent its time removing.
 *
 * The picker now offers it too. This command remains, because it is the
 * answer for the case that has no screen at all: a container, a provisioning
 * script, a machine being set up over SSH before anyone opens a session.
 *
 * ## Finishing from a shell that cannot take a paste
 *
 * The verifier is what makes the exchange safe, and a run whose standard input
 * closes at once (a chat tool's shell) would take it to the grave before the
 * browser shows its code. That run now keeps the pending sign-in in an
 * owner-only file for ten minutes (under `login-pending/`, never printed) and
 * exits 0 as "waiting"; running the same login again with `--code <code>`
 * finishes it. A terminal that can paste keeps the interactive path as is.
 *
 * The registered browser callback shows a code rather than returning to a
 * local listener. Standard input takes that code or the finished address;
 * the timeout bounds an unattended terminal.
 */

import { createInterface } from 'node:readline'

import { EXIT_FAIL, EXIT_OK, EXIT_USAGE } from '../exit-codes.js'
import {
	type ApiKeyLogoutTarget,
	type BrowserAttempt,
	type LoginOutcome,
	PROVIDER_REGISTRY,
	type ProviderId,
	type SubscriptionProviderId,
	apiKeyLogoutTarget,
	apiKeysPath,
	beginCodexBrowserLogin,
	beginCodexDeviceLogin,
	beginSubscriptionLogin,
	browserReturnsHere,
	clearAllStoredApiKeys,
	clearAllStoredCredentials,
	clearStoredApiKey,
	clearStoredCodexCredential,
	clearStoredGeminiApiKey as clearStoredGoogleApiKey,
	clearStoredSubscriptionCredential,
	completePendingSubscriptionLogin,
	credentialsPath,
	googleApiKeyPath,
	isApiKeyLogoutTarget,
	listStoredApiKeyProviders,
	locateStoredCodexCredential,
	locateStoredSubscriptionCredential,
	readStoredApiKey,
	readStoredGeminiApiKey as readStoredGoogleApiKey,
} from '../integrations/providers/index.js'
import {
	type M365Login,
	type M365LoginOutcome,
	beginM365Login,
	clearStoredM365Credential,
	completePendingM365Login,
	m365CredentialPath,
} from '../integrations/providers/m365/index.js'
import {
	describeAllCredentialsLogout,
	describeApiKeyLogout,
	describeBrowserLoginStart,
	describeCodexDeviceLoginStart,
	describeLoginOutcome,
	describeLoginStart,
	describeM365Logout,
	describeProviderLogout,
} from '../tui/login-prompt.js'
import { openInBrowser } from '../tui/open-browser.js'
import type { CommandDef } from './types.js'

const LOGIN_HELP = [
	'Usage: namzu auth login <claude|codex|m365> [options]',
	'',
	'Sign in with a provider subscription and store the credential on this machine.',
	'',
	'Options:',
	'  --no-browser        Do not try to launch a browser; just print the address.',
	'  --code <value>      Finish a Claude or Microsoft 365 sign-in that is waiting for its code:',
	'                      the code, code#state, or the finished address (within 10 minutes).',
	'  --timeout <seconds> Give up waiting after this long (default: 300).',
	'  -h, --help          Show this help.',
	'',
	'At a local terminal the browser returns to Namzu by itself. You can also paste',
	'the address it ends on, or the code, or type c and press enter for the code way.',
	'',
	'Over SSH, without a terminal and with --no-browser, the code way is used:',
	'Claude shows a code to paste back. Where the shell cannot take a paste',
	'(standard input closed), the sign-in is kept for 10 minutes, the address is',
	'printed, and you finish with: namzu auth login claude --code <code>.',
	'Codex prints a one-time code and waits while you approve it in the browser. It',
	'may need switching on in your ChatGPT security settings.',
	'Microsoft 365 Copilot (m365, microsoft or copilot) needs a work or school account. On a',
	'computer with Namzu Desktop, sign in there: Desktop captures the finished address itself,',
	'and this terminal uses the same sign-in. Here, the browser ends on a page that says',
	"'This is not the right page'; that is expected. Copy the newest browser-history address",
	'that starts with https://login.microsoftonline.com/common/oauth2/nativeclient?code= and',
	'paste it into this terminal (or pass it with --code). Namzu never reads your browser history.',
	'',
	'Exit status: 0 signed in, or waiting for the code (the sign-in is kept; run',
	'--code to finish); 1 the sign-in failed; 2 the command was used wrongly.',
	'',
	'The credential is written to ~/.namzu/credentials.json, readable only by your',
	"account. Run 'namzu auth logout' to remove it.",
	'',
	'Inside WSL, a Claude or Codex sign-in made in Namzu Desktop on Windows is used in',
	'place when this terminal has none of its own; signing in here keeps a separate one.',
].join('\n')

const DEFAULT_TIMEOUT_SECONDS = 300

const DESKTOP_SHARED_LOGOUT_NOTE =
	'This terminal now uses the subscription signed in on Namzu Desktop on Windows (a sign-in of its own was hidden behind it, or never existed). It was not removed: it belongs to Desktop, so signing out here would sign Desktop out too. Sign out in Desktop to remove it, or set shareDesktopSignIn to false (or NAMZU_SHARE_DESKTOP_SIGNIN=0) so this terminal stops using it.'

const LOGOUT_HELP = [
	'Usage: namzu auth logout [claude|codex|gemini|<provider>|all]',
	'',
	'Remove a credential created by Namzu on this machine.',
	'With no target, all Namzu-owned credentials are removed.',
	'The target m365 (or microsoft) removes the Microsoft 365 Copilot sign-in.',
	'Credentials borrowed from another tool or supplied through the environment are untouched.',
].join('\n')

export type LogoutTarget = SubscriptionProviderId | 'google' | 'all' | ApiKeyLogoutTarget

export function parseLogoutTarget(argv: readonly string[]): LogoutTarget | null {
	if (argv.length === 0) return 'all'
	if (argv.length !== 1) return null
	const value = argv[0]?.toLowerCase()
	if (value === 'claude' || value === 'anthropic') return 'anthropic'
	if (value === 'codex' || value === 'chatgpt') return 'codex'
	if (value === 'gemini' || value === 'google') return 'google'
	if (value === 'm365' || value === 'microsoft' || value === 'copilot' || value === 'm365copilot')
		return 'm365copilot'
	if (value === 'all') return 'all'
	return value ? apiKeyLogoutTarget(value) : null
}

interface LoginFlags {
	readonly provider?: SubscriptionProviderId
	readonly noBrowser: boolean
	readonly timeoutMs: number
	readonly code?: string
	readonly unknown: readonly string[]
}

export function parseLoginFlags(argv: readonly string[]): LoginFlags {
	let noBrowser = false
	let provider: SubscriptionProviderId | undefined
	let timeoutMs = DEFAULT_TIMEOUT_SECONDS * 1_000
	let code: string | undefined
	const unknown: string[] = []
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		if (arg === '--no-browser') {
			noBrowser = true
			continue
		}
		if (arg === '--code' || arg?.startsWith('--code=')) {
			const value = arg === '--code' ? argv[++i] : arg.slice('--code='.length)
			// The value is never echoed back: it is a credential.
			if (value === undefined || value.trim().length === 0 || code !== undefined) {
				unknown.push('--code')
				continue
			}
			code = value
			continue
		}
		if (arg === '--timeout') {
			const value = argv[++i]
			const seconds = Number(value)
			// Refused rather than defaulted. A caller who wrote `--timeout 5m`
			// meant something specific, and silently waiting five minutes
			// because `NaN` fell through to the default is the reading that
			// makes a flag look honoured when it was discarded.
			if (!Number.isFinite(seconds) || seconds <= 0) {
				unknown.push(`--timeout ${value ?? ''}`.trim())
				continue
			}
			timeoutMs = seconds * 1_000
			continue
		}
		if (arg === 'claude' || arg === 'anthropic') {
			if (provider) unknown.push(arg)
			else provider = 'anthropic'
			continue
		}
		if (arg === 'codex' || arg === 'chatgpt') {
			if (provider) unknown.push(arg)
			else provider = 'codex'
			continue
		}
		if (arg === 'm365' || arg === 'microsoft' || arg === 'copilot' || arg === 'm365copilot') {
			if (provider) unknown.push(arg)
			else provider = 'm365copilot'
			continue
		}
		if (arg !== undefined) unknown.push(arg)
	}
	return { provider, noBrowser, timeoutMs, code, unknown }
}

/**
 * Resolve with the first NON-BLANK line standard input offers, or never.
 *
 * Two deliberate choices, both found by running this rather than by reading it.
 *
 * **Blank lines are ignored, not answered.** `once('line')` took a bare Enter
 * — the keystroke a person makes while waiting, and the one a piped empty
 * stdin delivers immediately — and spent the sign-in on it: the empty string
 * went to `completeWithPastedCode`, came back "that does not contain an
 * authorization code", and the attempt was over before the browser had loaded
 * the page.
 *
 * **A closed or absent stream resolves as absent, not as a blank code.** A
 * pending promise with only an unref'd timeout does not keep Node alive, so
 * `< /dev/null` otherwise exits zero before printing an outcome. The caller
 * turns absence into an explicit failed login.
 */

export function firstStdinLine(
	signal: AbortSignal,
	input: NodeJS.ReadableStream = process.stdin,
): Promise<string | null> {
	if (!input.readable) return Promise.resolve(null)
	return new Promise((resolve) => {
		const rl = createInterface({ input })
		let settled = false
		const finish = (value: string | null) => {
			if (settled) return
			settled = true
			signal.removeEventListener('abort', onAbort)
			resolve(value)
		}
		const onAbort = () => {
			finish(null)
			rl.close()
		}
		signal.addEventListener('abort', onAbort, { once: true })
		rl.on('line', (line) => {
			if (line.trim().length === 0) return
			finish(line)
			rl.close()
		})
		rl.once('close', () => finish(null))
	})
}

export const loginCommand: CommandDef = {
	name: 'login',
	description: 'Sign in with a provider subscription and store the credential.',
	passThrough: true,
	help: LOGIN_HELP,
	handler: async ({ ctx, rawArgs }) => {
		const flags = parseLoginFlags(rawArgs)
		if (flags.unknown.length > 0) {
			ctx.formatter.print({
				text: `Unrecognised argument(s): ${flags.unknown.join(', ')}\n\n${LOGIN_HELP}`,
			})
			return EXIT_USAGE
		}
		if (!flags.provider) {
			ctx.formatter.print({
				text: `Choose which subscription Namzu should own:\n  namzu auth login claude\n  namzu auth login codex\n  namzu auth login m365\n\nAPI keys remain optional alternatives.\n\n${LOGIN_HELP}`,
			})
			return EXIT_USAGE
		}

		if (flags.code !== undefined && flags.provider === 'codex') {
			ctx.formatter.print({
				text: `--code finishes a Claude or Microsoft 365 sign-in; the Codex sign-in needs no code.\n\n${LOGIN_HELP}`,
			})
			return EXIT_USAGE
		}

		if (flags.provider === 'm365copilot') {
			return runM365Login({
				print: (text) => ctx.formatter.print({ text }),
				flags,
				input: process.stdin,
			})
		}

		const print = (text: string) => ctx.formatter.print({ text })
		const interactive = process.stdin.isTTY === true
		// The browser can return here only from a browser on this machine.
		const local = interactive && !flags.noBrowser && browserReturnsHere()

		if (flags.provider === 'codex') {
			return runCodexLogin({ print, flags, input: process.stdin, local })
		}

		return runBrowserCodeLogin({
			print,
			flags,
			input: process.stdin,
			interactive,
			loopback: local,
		})
	},
}

const CODEX_HINTS = { retry: 'namzu auth login codex', remove: 'namzu auth logout' }

/** Resolves to a failure after `timeoutMs`; the timer never holds the process open. */
function timedOut(timeoutMs: number, waitingFor: string): Promise<LoginOutcome> {
	return new Promise((resolve) =>
		setTimeout(
			() =>
				resolve({
					ok: false,
					reason: `Timed out waiting for ${waitingFor}. Nothing was stored.`,
				}),
			timeoutMs,
		).unref(),
	)
}

/**
 * Wait for the browser or a pasted address, whichever is first. `code` means the
 * person typed `c` for the other way in.
 */
async function browserOrPaste<Outcome>(
	browser: BrowserAttempt<Outcome>,
	input: NodeJS.ReadableStream,
	timeout: Promise<Outcome>,
	print: (text: string) => void,
): Promise<Outcome | 'code'> {
	const stop = new AbortController()
	const pasted = (async (): Promise<Outcome | 'code'> => {
		for (;;) {
			const line = await firstStdinLine(stop.signal, input)
			// A closed input leaves the browser as the only way; the time limit holds.
			if (line === null) return new Promise<never>(() => {})
			if (line.trim().toLowerCase() === 'c') return 'code'
			if (browser.submit(line)) return browser.completion
			print('That does not finish this sign-in. Paste the whole address, or the code.')
		}
	})()
	try {
		return await Promise.race([browser.completion, pasted, timeout])
	} finally {
		stop.abort()
	}
}

export interface CodexLoginDeps {
	readonly print: (text: string) => void
	readonly flags: LoginFlags
	readonly input: NodeJS.ReadableStream
	/** A local terminal: the browser returns here by itself. */
	readonly local: boolean
}

async function runCodexLogin(deps: CodexLoginDeps): Promise<number> {
	const { print, flags } = deps
	const couldNotStart = (error: unknown) => {
		print(
			`Could not start Codex sign-in: ${error instanceof Error ? error.message : String(error)}`,
		)
		return EXIT_FAIL
	}
	const done = (outcome: LoginOutcome): number => {
		print(describeLoginOutcome(outcome, CODEX_HINTS))
		return outcome.ok ? EXIT_OK : EXIT_FAIL
	}

	if (deps.local) {
		let browser: Awaited<ReturnType<typeof beginCodexBrowserLogin>>
		try {
			browser = await beginCodexBrowserLogin({ timeoutMs: flags.timeoutMs })
		} catch (error) {
			return couldNotStart(error)
		}
		// With no browser to start on this machine, the one-time code is the way.
		if (openInBrowser(browser.url)) {
			print(
				describeBrowserLoginStart({
					url: browser.url,
					browserOpened: true,
					listening: browser.browser.listening,
					codeWay: 'a one-time code',
				}),
			)
			const outcome = await browserOrPaste(
				browser.browser,
				deps.input,
				timedOut(flags.timeoutMs, 'Codex sign-in'),
				print,
			)
			browser.cancel()
			if (outcome !== 'code') return done(outcome)
		} else browser.cancel()
	}

	let login: Awaited<ReturnType<typeof beginCodexDeviceLogin>>
	let note: string | null = null
	try {
		login = await beginCodexDeviceLogin({
			onTrouble: (next) => {
				// Said once per spell of trouble, not after every check.
				if (next && next !== note) print(next)
				note = next
			},
		})
	} catch (error) {
		return couldNotStart(error)
	}
	print(
		describeCodexDeviceLoginStart({
			url: login.url,
			userCode: login.userCode,
			browserOpened: flags.noBrowser ? false : openInBrowser(login.url),
		}),
	)
	const outcome = await Promise.race([
		login.waitForCompletion(),
		timedOut(flags.timeoutMs, 'Codex sign-in'),
	])
	login.cancel()
	return done(outcome)
}

export interface BrowserCodeLoginDeps {
	readonly print: (text: string) => void
	readonly flags: LoginFlags
	readonly input: NodeJS.ReadableStream
	/** A terminal that can paste: the interactive path, unchanged. */
	readonly interactive: boolean
	/** A local terminal: ask the browser to return here by itself. */
	readonly loopback?: boolean
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly openBrowser?: (url: string) => boolean
}

const WAITING_LINE = 'Finish with `namzu auth login claude --code <code>` within 10 minutes.'

export async function runBrowserCodeLogin(deps: BrowserCodeLoginDeps): Promise<number> {
	const { print, flags } = deps
	const options = { home: deps.home, fetch: deps.fetch }
	const retry = { retry: 'namzu auth login claude', remove: 'namzu auth logout' }

	if (flags.code !== undefined) {
		const outcome = await completePendingSubscriptionLogin(flags.code, options)
		print(describeLoginOutcome(outcome, retry))
		return outcome.ok ? EXIT_OK : EXIT_FAIL
	}

	const open = deps.openBrowser ?? openInBrowser
	let login: Awaited<ReturnType<typeof beginSubscriptionLogin>>
	let browserOpened = false
	try {
		if (deps.loopback) {
			login = await beginSubscriptionLogin({
				...options,
				loopback: true,
				timeoutMs: flags.timeoutMs,
			})
			// With no browser to start on this machine, the code page is the way.
			if (login.browser && open(login.url)) {
				print(
					describeBrowserLoginStart({
						url: login.url,
						browserOpened: true,
						listening: true,
						codeWay: 'a code page',
					}),
				)
				const outcome = await browserOrPaste(
					login.browser,
					deps.input,
					timedOut(flags.timeoutMs, 'the sign-in to finish'),
					print,
				)
				login.cancel()
				if (outcome !== 'code') {
					print(describeLoginOutcome(outcome, retry))
					return outcome.ok ? EXIT_OK : EXIT_FAIL
				}
			} else login.cancel()
		}
		login = await beginSubscriptionLogin(options)
		browserOpened = flags.noBrowser ? false : open(login.url)
	} catch (err) {
		print(`Could not start a sign-in: ${err instanceof Error ? err.message : String(err)}`)
		return EXIT_FAIL
	}

	print(
		describeLoginStart({
			url: login.url,
			browserOpened,
			completionHint: 'paste it here and press enter',
		}),
	)

	const stop = new AbortController()
	const timeout = new Promise<LoginOutcome | 'closed'>((resolve) =>
		setTimeout(
			() =>
				resolve({
					ok: false,
					reason: 'Timed out waiting for the sign-in to finish. Nothing was stored.',
				}),
			flags.timeoutMs,
		).unref(),
	)
	const pasted = firstStdinLine(stop.signal, deps.input).then(
		(line): Promise<LoginOutcome> | LoginOutcome | 'closed' =>
			line === null
				? deps.interactive
					? {
							ok: false,
							reason:
								'Standard input closed before an authorization code was pasted. Nothing was stored.',
						}
					: 'closed'
				: login.completeWithPastedCode(line),
	)
	const outcome = await Promise.race([pasted, timeout])
	stop.abort()
	if (outcome === 'closed') {
		// No paste can reach this process, so keep the attempt for `--code`
		// instead of letting the verifier die with it.
		try {
			if (!login.savePending) throw new Error('this sign-in cannot be kept')
			login.savePending()
		} catch (err) {
			login.cancel()
			print(
				`Could not keep the sign-in for a later code: ${err instanceof Error ? err.message : String(err)}\n\nRun namzu auth login claude in a terminal that can take a paste.`,
			)
			return EXIT_FAIL
		}
		print(WAITING_LINE)
		return EXIT_OK
	}
	login.cancel()
	print(describeLoginOutcome(outcome, retry))
	return outcome.ok ? EXIT_OK : EXIT_FAIL
}

export interface M365LoginDeps {
	readonly print: (text: string) => void
	readonly flags: LoginFlags
	readonly input: NodeJS.ReadableStream
	readonly home?: string
	readonly fetch?: typeof fetch
	readonly openBrowser?: (url: string) => boolean
	/** Tests only: a loopback origin standing in for Microsoft's sign-in. */
	readonly origin?: string
}

const M365_WAITING_LINE =
	'Finish with `namzu auth login m365 --code <the address>` within 10 minutes.'

const M365_ADDRESS_HELP = [
	'Sign in with your work or school account. When Microsoft shows "This is not the right page",',
	'that is expected. Open your browser\u2019s history (Ctrl+H), find the newest address that starts with',
	'  https://login.microsoftonline.com/common/oauth2/nativeclient?code=',
	'copy it and paste it here. (Namzu Desktop does this for you without pasting.)',
].join('\n')

/** `namzu auth login m365`: the browser, then the finished address pasted back. */
export async function runM365Login(deps: M365LoginDeps): Promise<number> {
	const { print, flags } = deps
	const options = {
		...(deps.home === undefined ? {} : { home: deps.home }),
		...(deps.fetch ? { fetch: deps.fetch } : {}),
		...(deps.origin === undefined ? {} : { origin: deps.origin }),
	}
	const retry = { retry: 'namzu auth login m365', remove: 'namzu auth logout m365' }
	const done = (outcome: M365LoginOutcome): number => {
		print(
			outcome.ok
				? [
						`Signed in to Microsoft 365 Copilot as ${outcome.credential.account}. The sign-in is stored on this machine, readable only by your account:`,
						`  ${outcome.storedAt}`,
						'',
						'Namzu renews it as it expires. Run namzu auth logout m365 to remove it.',
					].join('\n')
				: `${outcome.reason}\n\nRun ${retry.retry} to try again.`,
		)
		return outcome.ok ? EXIT_OK : EXIT_FAIL
	}

	if (flags.code !== undefined) return done(await completePendingM365Login(flags.code, options))

	let login: M365Login
	try {
		login = beginM365Login(options)
	} catch (err) {
		print(`Could not start a sign-in: ${err instanceof Error ? err.message : String(err)}`)
		return EXIT_FAIL
	}
	const open = deps.openBrowser ?? openInBrowser
	print(
		[
			(flags.noBrowser ? false : open(login.url))
				? 'Opening your browser to sign in. If nothing opened, use this address:'
				: 'Open this address to sign in, on this machine or any machine you can reach it from:',
			'',
			login.url,
			'',
			M365_ADDRESS_HELP,
		].join('\n'),
	)

	const stop = new AbortController()
	const timeout = new Promise<M365LoginOutcome | 'closed'>((resolve) =>
		setTimeout(
			() =>
				resolve({
					ok: false,
					reason: 'Timed out waiting for the sign-in to finish. Nothing was stored.',
				}),
			flags.timeoutMs,
		).unref(),
	)
	const pasted = firstStdinLine(stop.signal, deps.input).then(
		(line): Promise<M365LoginOutcome> | M365LoginOutcome | 'closed' =>
			line === null ? 'closed' : login.completeWithAddress(line),
	)
	const outcome = await Promise.race([pasted, timeout])
	stop.abort()
	if (outcome === 'closed') {
		// No paste can reach this process, so keep the attempt for `--code`.
		try {
			login.savePending()
		} catch (err) {
			login.cancel()
			print(
				`Could not keep the sign-in for a later address: ${err instanceof Error ? err.message : String(err)}\n\nRun namzu auth login m365 in a terminal that can take a paste.`,
			)
			return EXIT_FAIL
		}
		print(M365_WAITING_LINE)
		return EXIT_OK
	}
	login.cancel()
	return done(outcome)
}

export const logoutCommand: CommandDef = {
	name: 'logout',
	description: 'Remove a credential namzu stored on this machine.',
	passThrough: true,
	help: LOGOUT_HELP,
	handler: async ({ ctx, rawArgs }) => {
		const target = parseLogoutTarget(rawArgs)
		if (!target) {
			ctx.formatter.print({ text: LOGOUT_HELP })
			return EXIT_USAGE
		}
		if (isApiKeyLogoutTarget(target)) {
			const id = target.slice('key:'.length) as ProviderId
			const had = readStoredApiKey(id) !== null
			try {
				clearStoredApiKey(id)
			} catch (err) {
				ctx.formatter.print({
					text: `Could not remove ${apiKeysPath()}: ${err instanceof Error ? err.message : String(err)}`,
				})
				return EXIT_FAIL
			}
			ctx.formatter.print({
				text: describeApiKeyLogout(PROVIDER_REGISTRY[id].label, apiKeysPath(), had),
			})
			return EXIT_OK
		}
		if (target === 'm365copilot') {
			let had = false
			try {
				had = clearStoredM365Credential()
			} catch (err) {
				ctx.formatter.print({
					text: `Could not remove ${m365CredentialPath()}: ${err instanceof Error ? err.message : String(err)}`,
				})
				return EXIT_FAIL
			}
			ctx.formatter.print({ text: describeM365Logout(m365CredentialPath(), had) })
			return EXIT_OK
		}
		const path = target === 'google' ? googleApiKeyPath() : credentialsPath()
		// A sign-in shared from Namzu Desktop on Windows is Desktop's, not this terminal's:
		// signing out here removes only what this terminal owns and leaves Desktop's alone.
		const subscriptionAt = locateStoredSubscriptionCredential()
		const codexAt = locateStoredCodexCredential()
		const hadSubscription = subscriptionAt !== null && subscriptionAt.shared === null
		const hadCodex = codexAt !== null && codexAt.shared === null
		// Evaluated after the removal: a sign-out that leaves Desktop's sign-in as the one this
		// terminal now uses (it was hidden behind the terminal's own) must say so.
		const desktopNote = (): string => {
			const sub = locateStoredSubscriptionCredential()
			const codex = locateStoredCodexCredential()
			const shared =
				(sub?.shared && (target === 'anthropic' || target === 'all')) ||
				(codex?.shared && (target === 'codex' || target === 'all'))
			return shared ? `\n\n${DESKTOP_SHARED_LOGOUT_NOTE}` : ''
		}
		const hadGoogleKey = readStoredGoogleApiKey() !== null
		if (target === 'all') {
			const failures: string[] = []
			const hadKeys = listStoredApiKeyProviders().length > 0
			try {
				clearAllStoredApiKeys()
			} catch (error) {
				failures.push(`${apiKeysPath()}: ${error instanceof Error ? error.message : String(error)}`)
			}
			try {
				clearAllStoredCredentials()
			} catch (error) {
				failures.push(
					`${credentialsPath()}: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
			let hadM365 = false
			try {
				hadM365 = clearStoredM365Credential()
			} catch (error) {
				failures.push(
					`${m365CredentialPath()}: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
			try {
				clearStoredGoogleApiKey()
			} catch (error) {
				failures.push(
					`${googleApiKeyPath()}: ${error instanceof Error ? error.message : String(error)}`,
				)
			}
			ctx.formatter.print({
				text:
					failures.length > 0
						? `Some stored credentials could not be removed: ${failures.join('; ')}. Check both stores before retrying.`
						: `${describeAllCredentialsLogout(
								path,
								googleApiKeyPath(),
								hadSubscription || hadCodex || hadGoogleKey || hadKeys || hadM365,
								apiKeysPath(),
							)}${desktopNote()}`,
			})
			return failures.length > 0 ? EXIT_FAIL : EXIT_OK
		}
		try {
			if (target === 'anthropic') clearStoredSubscriptionCredential()
			else if (target === 'codex') clearStoredCodexCredential()
			else clearStoredGoogleApiKey()
		} catch (err) {
			ctx.formatter.print({
				text: `Could not remove ${path}: ${err instanceof Error ? err.message : String(err)}`,
			})
			return EXIT_FAIL
		}
		ctx.formatter.print({
			text: `${describeProviderLogout(
				path,
				target,
				target === 'anthropic' ? hadSubscription : target === 'codex' ? hadCodex : hadGoogleKey,
			)}${desktopNote()}`,
		})
		return EXIT_OK
	},
}

/** Why a sign-in that asked for the browser to return takes a code instead. */
export type SignInCodeReason = 'not-listening' | 'no-return'

export type ProviderSignInFlow =
	| {
			kind: 'url'
			url: string
			complete: (code: string) => Promise<{ ok: boolean; reason?: string }>
			/**
			 * The reasons `complete` returns are fixed sentences that carry no credential, so the
			 * host may show them. Without this, a failure is reported in the host's own words.
			 */
			plainReasons?: true
			instead?: SignInCodeReason
	  }
	| {
			/** The browser returns to this computer; a pasted address finishes it too. */
			kind: 'return'
			url: string
			/** Resolves when a code has arrived and is being exchanged; never if none does. */
			received: Promise<void>
			/** How it ended. Its reasons are fixed sentences that carry no credential. */
			wait: () => Promise<{ ok: boolean; reason?: string }>
			/** False when what was pasted cannot belong to this attempt, which goes on. */
			submit: (input: string) => boolean
	  }
	| {
			kind: 'device-code'
			url: string
			code: string
			wait: () => Promise<Pick<LoginOutcome, 'ok'>>
			instead?: SignInCodeReason
	  }

/** How the surface wants a sign-in; without it, the code way. */
export interface ProviderSignInWay {
	/** Ask the browser to return here by itself, where that can work. */
	readonly browser?: boolean
}

const SUBSCRIPTION_ID = 'anthropic'
const DEVICE_ID = 'codex'
const M365_ID = 'm365copilot'

function returnFlow(
	url: string,
	browser: BrowserAttempt<{ ok: boolean; reason?: string }>,
): ProviderSignInFlow {
	return {
		kind: 'return',
		url,
		received: browser.received,
		wait: () => browser.completion,
		submit: browser.submit,
	}
}

/** Account flows usable by a surface that owns browser launch and cancellation. */
export const providerSignInDrivers = {
	[SUBSCRIPTION_ID]: async (
		signal: AbortSignal,
		way: ProviderSignInWay = {},
	): Promise<ProviderSignInFlow> => {
		const local = way.browser === true && browserReturnsHere()
		const login = await beginSubscriptionLogin({ signal, loopback: local, returnTo: 'app' })
		if (login.browser) return returnFlow(login.url, login.browser)
		// With no listener the module has already made this the code page.
		return {
			kind: 'url',
			url: login.url,
			complete: login.completeWithPastedCode,
			plainReasons: true,
			...(way.browser ? { instead: local ? 'not-listening' : 'no-return' } : {}),
		}
	},
	[M365_ID]: async (signal: AbortSignal): Promise<ProviderSignInFlow> => {
		const login = beginM365Login({ signal })
		return {
			kind: 'url',
			url: login.url,
			complete: login.completeWithAddress,
			plainReasons: true,
		}
	},
	[DEVICE_ID]: async (
		signal: AbortSignal,
		way: ProviderSignInWay = {},
	): Promise<ProviderSignInFlow> => {
		let instead: SignInCodeReason | undefined
		if (way.browser) {
			if (!browserReturnsHere()) instead = 'no-return'
			else {
				const login = await beginCodexBrowserLogin({ signal, returnTo: 'app' })
				if (login.browser.listening) return returnFlow(login.url, login.browser)
				// Another program holds both ports: the one-time code is the way.
				login.cancel()
				instead = 'not-listening'
			}
		}
		const login = await beginCodexDeviceLogin({ signal })
		return {
			kind: 'device-code',
			url: login.url,
			code: login.userCode,
			wait: login.waitForCompletion,
			...(instead ? { instead } : {}),
		}
	},
}

/** Providers whose own sign-in can be removed from a surface that owns no terminal. */
export const providerSignOutDrivers: Readonly<Record<string, () => void>> = {
	// What `/logout claude` and `/logout codex` remove: Namzu's own sign-in. One another program
	// keeps, or Desktop's that a terminal in WSL shares, is not touched.
	[SUBSCRIPTION_ID]: () => {
		clearStoredSubscriptionCredential()
	},
	[DEVICE_ID]: () => {
		clearStoredCodexCredential()
	},
	[M365_ID]: () => {
		clearStoredM365Credential()
	},
}
