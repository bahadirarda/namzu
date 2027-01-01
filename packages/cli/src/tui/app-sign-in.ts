/** Signing in from the picker, a key typed there, and going on with the conversation afterwards. */

import { parseAccountId } from '@namzu/sdk'

import { isDefaultAccountId } from '../integrations/accounts/binding.js'
import { openCliAccounts } from '../integrations/accounts/open.js'
import { accountRemoved } from '../integrations/providers/account-detected.js'
import { resetAdoptedClaudeSession } from '../integrations/providers/claude-session-pick.js'
import { findDetected } from '../integrations/providers/discover.js'
import {
	type ApiKeyLogoutTarget,
	type CodexBrowserLogin,
	type CodexDeviceLogin,
	type CodexDeviceLoginOutcome,
	type DetectedProvider,
	type LoginOutcome,
	PROVIDER_REGISTRY,
	type Preferences,
	type ProviderId,
	type SubscriptionLogin,
	type SubscriptionProviderId,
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
	clearStoredM365Credential,
	clearStoredSubscriptionCredential,
	credentialsPath,
	googleApiKeyPath,
	isApiKeyLogoutTarget,
	listStoredApiKeyProviders,
	m365CredentialPath,
	parsePastedInput,
	primaryProvider,
	readStoredApiKey,
	readStoredCodexCredential,
	readStoredGeminiApiKey as readStoredGoogleApiKey,
	readStoredSubscriptionCredential,
	writePreferences,
} from '../integrations/providers/index.js'
import { recordAccountBound } from '../integrations/sessions/store.js'
import { tuiPalPreferences } from '../pals/tui-session.js'
import { credentialGap, type probeAgentSession } from './agent.js'
import type { AppScope } from './app-scope.js'
import { hasBorrowedSignIn } from './app-words.js'
import {
	type SignInView,
	codexBrowserView,
	codexCodeView,
	describeAllCredentialsLogout,
	describeApiKeyLogout,
	describeLoginOutcome,
	describeM365Logout,
	describeProviderLogout,
	describeSignedIn,
	subscriptionSignInView,
} from './login-prompt.js'
import { openInBrowser } from './open-browser.js'
import { homePath, productName } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import { selectPrimaryProvider, withoutAccounts } from './provider-selection.js'
import { type TypedKeySave, logoutWordFor, saveTypedKey } from './typed-key-save.js'

/** What App hands over, by the names it has there. */
type RemoveStoredCredentialScope = Pick<AppScope, 'runProbeRef' | 'pushMessage' | 'pushSystem'>

export function removeStoredCredentialIn(
	app: RemoveStoredCredentialScope,
	target: SubscriptionProviderId | 'google' | 'all' | ApiKeyLogoutTarget,
): void {
	const { runProbeRef, pushMessage, pushSystem } = app

	if (isApiKeyLogoutTarget(target)) {
		const id = target.slice('key:'.length) as ProviderId
		const had = readStoredApiKey(id) !== null
		try {
			clearStoredApiKey(id)
		} catch (error) {
			pushSystem('error', explainFailure(error, `Could not remove ${homePath(apiKeysPath())}.`))
			return
		}
		pushMessage(
			'system',
			describeApiKeyLogout(PROVIDER_REGISTRY[id].label, homePath(apiKeysPath()), had),
		)
		return
	}
	if (target === 'm365copilot') {
		let had = false
		try {
			had = clearStoredM365Credential()
		} catch (error) {
			pushSystem(
				'error',
				explainFailure(error, `Could not remove ${homePath(m365CredentialPath())}.`),
			)
			return
		}
		pushMessage('system', describeM365Logout(homePath(m365CredentialPath()), had))
		return
	}
	const path = target === 'google' ? googleApiKeyPath() : credentialsPath()
	const hadClaude = readStoredSubscriptionCredential() !== null
	const hadCodex = readStoredCodexCredential() !== null
	const hadGoogleKey = readStoredGoogleApiKey() !== null
	if (target === 'all') {
		const hadKeys = listStoredApiKeyProviders().length > 0
		const failures: string[] = []
		try {
			clearAllStoredApiKeys()
		} catch (error) {
			failures.push(explainFailure(error, `${apiKeysPath()}.`))
		}
		try {
			clearAllStoredCredentials()
		} catch (error) {
			failures.push(explainFailure(error, `${credentialsPath()}.`))
		}
		let hadM365 = false
		try {
			hadM365 = clearStoredM365Credential()
		} catch (error) {
			failures.push(explainFailure(error, `${m365CredentialPath()}.`))
		}
		try {
			clearStoredGoogleApiKey()
		} catch (error) {
			failures.push(explainFailure(error, `${googleApiKeyPath()}.`))
		}
		if (failures.length > 0) {
			pushMessage(
				'system',
				`Some stored credentials could not be removed: ${failures.join('; ')}. Check both stores before retrying.`,
			)
			return
		}
		pushMessage(
			'system',
			describeAllCredentialsLogout(
				path,
				googleApiKeyPath(),
				hadClaude || hadCodex || hadGoogleKey || hadKeys || hadM365,
				apiKeysPath(),
			),
		)
		if (hadClaude || hadCodex) {
			void runProbeRef.current?.({
				signedOut: [
					...(hadClaude ? (['anthropic'] as const) : []),
					...(hadCodex ? (['codex'] as const) : []),
				],
			})
		}
		return
	}
	try {
		if (target === 'anthropic') clearStoredSubscriptionCredential()
		else if (target === 'codex') clearStoredCodexCredential()
		else clearStoredGoogleApiKey()
	} catch (error) {
		pushSystem('error', explainFailure(error, `Could not remove ${homePath(path)}.`))
		return
	}
	pushMessage(
		'system',
		describeProviderLogout(
			path,
			target,
			target === 'anthropic' ? hadClaude : target === 'codex' ? hadCodex : hadGoogleKey,
		),
	)
	if ((target === 'anthropic' && hadClaude) || (target === 'codex' && hadCodex)) {
		void runProbeRef.current?.({ signedOut: [target] })
	}
}

/** What App hands over, by the names it has there. */
type StartLoginFromPickerScope = Pick<
	AppScope,
	| 'setPickerInitialView'
	| 'setPickerNotice'
	| 'setPickerSignIn'
	| 'loginRef'
	| 'codexLoginRef'
	| 'loginAbortCleanupRef'
	| 'cancelPendingLogin'
	| 'runProbeRef'
>

/**
 * Sign in from the PICKER, where the transcript does not exist.
 *
 * Separate from `startOrFinishLogin` for one reason, and it is the reason
 * the sign-in was unreachable in the first place: during this phase the
 * picker replaces the transcript, so `pushMessage` writes to a surface
 * nobody can see. What the person needs during the wait goes through `show`;
 * how it ended goes into `pickerNotice`, which the picker renders.
 *
 * On a local terminal the browser returns here by itself, with a paste field
 * open beside it. Over SSH, with no browser to start, or on tab, one service shows
 * a code to paste and the other takes a one-time code.
 */
export async function startLoginFromPickerIn(
	app: StartLoginFromPickerScope,
	provider: SubscriptionProviderId,
	signal: AbortSignal,
	attempt: { readonly useCode: boolean; readonly show: (view: SignInView) => void },
): Promise<'awaiting-input' | 'finished' | 'failed'> {
	const { setPickerInitialView, setPickerNotice, setPickerSignIn, loginRef, codexLoginRef } = app
	const { loginAbortCleanupRef, cancelPendingLogin, runProbeRef } = app

	if (signal.aborted) return 'failed'
	cancelPendingLogin()
	setPickerSignIn(null)
	setPickerNotice(null)
	const local = !attempt.useCode && browserReturnsHere()
	const conclude = async (
		outcome: LoginOutcome | CodexDeviceLoginOutcome,
		signedIn: 'anthropic' | 'codex',
	): Promise<'finished'> => {
		setPickerNotice(
			describeLoginOutcome(outcome, { again: 'To try again, choose that sign-in again.' }),
		)
		if (outcome.ok) {
			setPickerInitialView('providers')
			await runProbeRef.current?.({ signal, signedIn })
		}
		return 'finished'
	}
	if (provider === 'codex') {
		if (local) {
			let browser: CodexBrowserLogin
			try {
				browser = await beginCodexBrowserLogin({ signal })
			} catch (error) {
				if (!signal.aborted) {
					setPickerNotice(explainFailure(error, 'Could not start Codex sign-in.'))
				}
				return 'failed'
			}
			if (signal.aborted) {
				browser.cancel()
				return 'failed'
			}
			const browserOpened = openInBrowser(browser.url)
			// With no browser to start on this machine, the one-time code is the way.
			if (!browserOpened) browser.cancel()
			else {
				codexLoginRef.current = browser
				const view = codexBrowserView({
					url: browser.url,
					browserOpened,
					listening: browser.browser.listening,
				})
				attempt.show(view)
				void browser.browser.received.then(() => attempt.show({ ...view, finishing: true }))
				const outcome = await browser.browser.completion
				if (codexLoginRef.current !== browser || signal.aborted) return 'failed'
				codexLoginRef.current = null
				browser.cancel()
				return conclude(outcome, 'codex')
			}
		}
		let view: SignInView | undefined
		let start: CodexDeviceLogin
		try {
			start = await beginCodexDeviceLogin({
				signal,
				onTrouble: (note) => {
					if (view) attempt.show(note ? { ...view, note } : view)
				},
			})
		} catch (error) {
			if (!signal.aborted) {
				setPickerNotice(explainFailure(error, 'Could not start Codex sign-in.'))
			}
			return 'failed'
		}
		if (signal.aborted) {
			start.cancel()
			return 'failed'
		}
		codexLoginRef.current = start
		view = codexCodeView({
			url: start.url,
			userCode: start.userCode,
			browserOpened: openInBrowser(start.url),
		})
		attempt.show(view)
		const outcome = await start.waitForCompletion()
		if (codexLoginRef.current !== start || signal.aborted) return 'failed'
		codexLoginRef.current = null
		start.cancel()
		return conclude(outcome, 'codex')
	}
	let start: SubscriptionLogin
	let browserOpened: boolean
	try {
		start = await beginSubscriptionLogin({ signal, loopback: local })
		if (signal.aborted) {
			start.cancel()
			return 'failed'
		}
		browserOpened = openInBrowser(start.url)
		// With no browser to start on this machine, the code page is the way.
		if (start.browser && !browserOpened) {
			start.cancel()
			start = await beginSubscriptionLogin({ signal })
		}
	} catch (err) {
		if (signal.aborted) return 'failed'
		setPickerNotice(explainFailure(err, 'Could not start a sign-in.'))
		return 'failed'
	}
	if (signal.aborted) {
		start.cancel()
		return 'failed'
	}
	loginRef.current = start
	const cancelForPicker = () => {
		if (loginRef.current === start) loginRef.current = null
		if (loginAbortCleanupRef.current === cleanup) loginAbortCleanupRef.current = null
		start.cancel()
	}
	const cleanup = () => signal.removeEventListener('abort', cancelForPicker)
	loginAbortCleanupRef.current = cleanup
	signal.addEventListener('abort', cancelForPicker, { once: true })
	if (signal.aborted) {
		cancelForPicker()
		return 'failed'
	}
	const view = subscriptionSignInView({
		url: start.url,
		browserOpened,
		returns: start.browser !== undefined,
	})
	attempt.show(view)
	// The code page ends through the paste field: `finishLoginFromPicker`.
	if (!start.browser) return 'awaiting-input'
	void start.browser.received.then(() => attempt.show({ ...view, finishing: true }))
	const outcome = await start.browser.completion
	if (loginRef.current !== start || signal.aborted) return 'failed'
	loginRef.current = null
	cleanup()
	loginAbortCleanupRef.current = null
	start.cancel()
	return conclude(outcome, 'anthropic')
}

/** What App hands over, by the names it has there. */
type FinishLoginFromPickerScope = Pick<
	AppScope,
	| 'setPickerInitialView'
	| 'setPickerNotice'
	| 'loginRef'
	| 'codexLoginRef'
	| 'loginAbortCleanupRef'
	| 'runProbeRef'
>

export async function finishLoginFromPickerIn(
	app: FinishLoginFromPickerScope,
	pasted: string,
	signal: AbortSignal,
): Promise<'retry' | 'finished' | 'submitted'> {
	const { setPickerInitialView, setPickerNotice, loginRef, codexLoginRef } = app
	const { loginAbortCleanupRef, runProbeRef } = app

	// A sign-in waiting on the browser takes the paste too, and ends where it started.
	const waiting = codexLoginRef.current
	if (waiting && 'browser' in waiting) {
		return waiting.browser.submit(pasted) ? 'submitted' : 'retry'
	}
	const pending = loginRef.current
	if (!pending) {
		setPickerNotice('There is no Claude sign-in waiting for this code. Start it again.')
		return 'finished'
	}
	if (pending.browser) return pending.browser.submit(pasted) ? 'submitted' : 'retry'
	if (!parsePastedInput(pasted).code) {
		setPickerNotice(
			'That does not contain an authorization code. Paste the whole finished address, or the code Claude showed.',
		)
		return 'retry'
	}
	const outcome = await pending.completeWithPastedCode(pasted)
	if (loginRef.current !== pending || signal.aborted) return 'finished'
	loginRef.current = null
	loginAbortCleanupRef.current?.()
	loginAbortCleanupRef.current = null
	pending.cancel()
	setPickerNotice(
		describeLoginOutcome(outcome, { again: 'To try again, choose that sign-in again.' }),
	)
	if (outcome.ok) {
		setPickerInitialView('providers')
		await runProbeRef.current?.({ signal, signedIn: 'anthropic' })
	}
	return 'finished'
}

/** What App hands over, by the names it has there. */
type ContinueAfterSignInScope = Pick<
	AppScope,
	| 'setMessages'
	| 'palDefinitionRef'
	| 'setPhase'
	| 'setDetected'
	| 'detectedRef'
	| 'setKeyEntryFor'
	| 'setPickerInitialView'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'savedPrefsRef'
	| 'setPickerNotice'
	| 'credentialGapRowRef'
	| 'sessionAccountRef'
	| 'accountReasonRef'
	| 'resumeAccountRef'
	| 'previousSessionRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'pushMessage'
	| 'hydrateSession'
>

/**
 * The conversation after a sign-in: the provider and model in use stay, on the new credential.
 * Only a conversation with nothing usable moves to the service just signed in, and saves it.
 */
export async function continueAfterSignInIn(
	app: ContinueAfterSignInScope,
	probe: Awaited<ReturnType<typeof probeAgentSession>>,
	signedIn: SubscriptionProviderId,
	signal: AbortSignal,
) {
	const { setMessages, palDefinitionRef, setPhase, setDetected, detectedRef } = app
	const { setKeyEntryFor, setPickerInitialView, setPickerDetected, setPickerSelectionKind } = app
	const { savedPrefsRef, setPickerNotice, credentialGapRowRef, sessionAccountRef } = app
	const { accountReasonRef, resumeAccountRef, previousSessionRef, sessionsRef, scopeRef } = app
	const { pushMessage, hydrateSession } = app

	resetAdoptedClaudeSession()
	setKeyEntryFor(null)
	// With no conversation on screen yet, "No API key found" was never seen there: not shown now.
	const stale = credentialGapRowRef.current
	if (stale && !previousSessionRef.current) {
		setMessages((rows) => rows.filter((row) => row.content !== stale))
	}
	credentialGapRowRef.current = null
	// A key typed for this run only is in no store, so discovery does not find it.
	const typed = detectedRef.current.filter(
		(item) => item.source.kind === 'session' && item.entry.id !== signedIn,
	)
	const available = [
		...typed,
		...probe.detected.filter((item) => !typed.some((key) => key.entry.id === item.entry.id)),
	]
	setDetected(available)
	// Signing in ends an older `/auth` account of the same service.
	const withoutAccount = (prefs: Preferences): Preferences => ({
		...prefs,
		providers: prefs.providers.map((member) => {
			if (member.id !== signedIn || member.account === undefined) return member
			const { account: _account, ...usual } = member
			return usual
		}),
	})
	const running = previousSessionRef.current?.hasProvider ? savedPrefsRef.current : null
	const saved = probe.needsRepickReason ? null : probe.preferences
	if (probe.needsRepickReason) pushMessage('system', probe.needsRepickReason)
	const kept = [running, saved]
		.map((prefs) => prefs && withoutAccount(prefs))
		.find((prefs) => prefs && credentialGap(prefs, available) === null)
	const previous = saved ?? savedPrefsRef.current
	const chosen =
		kept ?? selectPrimaryProvider(previous && withoutAccount(previous), { id: signedIn })
	const pal = palDefinitionRef.current
	const prefs = (pal?.model ? tuiPalPreferences(pal, chosen) : undefined) ?? chosen
	const head = primaryProvider(prefs)

	const boundBefore = sessionAccountRef.current
	const recordedBefore = resumeAccountRef.current
	const olderAccount = [
		boundBefore?.id,
		recordedBefore,
		...(running?.providers ?? []).map((member) => member.account),
		...(saved?.providers ?? []).map((member) => member.account),
	].find(
		(id): id is string =>
			typeof id === 'string' &&
			!isDefaultAccountId(id) &&
			parseAccountId(id)?.provider === signedIn,
	)
	if (olderAccount) {
		if (boundBefore?.id === olderAccount) sessionAccountRef.current = null
		if (recordedBefore === olderAccount) resumeAccountRef.current = null
		// Written into the conversation, so a resume does not go back to it.
		accountReasonRef.current = 'user_switch'
	}
	const before = previousSessionRef.current
	try {
		if (saved?.providers.some((member) => member.id === signedIn && member.account)) {
			writePreferences(withoutAccount(saved))
		}
		const current = running ? primaryProvider(running) : undefined
		await hydrateSession(prefs, available, {
			signal,
			persistSelection: kept === undefined,
			keepEffort: current?.id === head.id && current.model === head.model,
		})
	} catch (error) {
		if (signal.aborted) return
		sessionAccountRef.current = boundBefore
		resumeAccountRef.current = recordedBefore
		const notice = explainFailure(
			error,
			`Signed in, but Namzu could not start ${productName(head.id) ?? head.id}.`,
		)
		setPickerDetected(null)
		setPickerSelectionKind('provider-and-model')
		setPickerInitialView('providers')
		pushMessage('system', notice)
		setPickerNotice(notice)
		setPhase('picker')
		return
	} finally {
		accountReasonRef.current = null
	}
	const session = previousSessionRef.current
	if (!session?.hasProvider || session === before) return
	// Recorded now: quitting before the next message would otherwise resume on the old account.
	if (olderAccount && (boundBefore?.id === olderAccount || recordedBefore === olderAccount)) {
		try {
			const sessions = sessionsRef.current
			const scope = scopeRef.current
			if (sessions && scope) {
				await recordAccountBound(sessions, scope.sessionId, {
					accountId: `${signedIn}:default`,
					provider: signedIn,
					reason: 'user_switch',
				})
			}
		} catch {
			// The next reply records it.
		}
	}
	let endedAccount: string | undefined
	if (olderAccount) {
		try {
			endedAccount = openCliAccounts({ defaultProviders: [] }).registry.get(olderAccount)?.label
		} catch {
			// Only its name is missing from the line.
		}
		endedAccount ??= parseAccountId(olderAccount)?.label
	}
	const found = findDetected(available, signedIn)
	pushMessage(
		'system',
		describeSignedIn({
			provider: signedIn as 'anthropic' | 'codex',
			model: session.modelSummary ?? productName(head.id) ?? head.id,
			...(head.id === signedIn ? {} : { staysOn: productName(head.id) ?? head.id }),
			...(endedAccount ? { endedAccount } : {}),
			helperWins: found?.keyHelper !== undefined,
			borrowedToo: hasBorrowedSignIn(found),
		}),
	)
}

/** What App hands over, by the names it has there. */
type HydrateFromPickerScope = Pick<
	AppScope,
	| 'setPickerInitialView'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'setPickerNotice'
	| 'hydrateSession'
>

export async function hydrateFromPickerIn(
	app: HydrateFromPickerScope,
	prefs: Preferences,
	detectedNow: readonly DetectedProvider[],
	signal: AbortSignal,
	options: {
		readonly revealAllOnFailure?: boolean
		readonly persistSelection?: boolean
		readonly chooseReasoningEffort?: boolean
		readonly auto?: boolean
		readonly sessionOnly?: boolean
	} = {},
): Promise<boolean> {
	const { setPickerInitialView, setPickerDetected, setPickerSelectionKind, setPickerNotice } = app
	const { hydrateSession } = app

	try {
		await hydrateSession(prefs, detectedNow, {
			signal,
			persistSelection: options.persistSelection,
			announce: true,
			chooseReasoningEffort: options.chooseReasoningEffort,
			...(options.auto !== undefined ? { auto: options.auto } : {}),
			...(options.sessionOnly ? { sessionOnly: true } : {}),
		})
		return !signal.aborted
	} catch (err) {
		// A superseded choice no longer owns even its failure message. Its
		// eventual session object is disposed inside `hydrateSession`; a live
		// choice stays on the picker with the actionable construction error.
		if (signal.aborted) return false
		if (options.revealAllOnFailure) {
			setPickerDetected(null)
			setPickerSelectionKind('provider-and-model')
			setPickerInitialView('providers')
		}
		// A construction refusal is already a sentence for a person
		// (`StartupRefusal`); anything else is described, never pasted.
		setPickerNotice(explainFailure(err, 'Could not start the selected provider.'))
		return false
	}
}

/** What App hands over, by the names it has there. */
type HandleTypedCredentialScope = Pick<
	AppScope,
	| 'detected'
	| 'setDetected'
	| 'setKeyEntryFor'
	| 'setPickerDetected'
	| 'setPickerSelectionKind'
	| 'savedPrefsRef'
	| 'setPickerNotice'
	| 'conversationPickRef'
	| 'pushMessage'
	| 'hydrateFromPicker'
>

/** A typed API key is saved only after its provider session opens. */
export function handleTypedCredentialIn(
	app: HandleTypedCredentialScope,
	credential: DetectedProvider,
	disposition: string,
	signal: AbortSignal,
) {
	const { detected, setDetected, setKeyEntryFor, setPickerDetected, setPickerSelectionKind } = app
	const { savedPrefsRef, setPickerNotice, conversationPickRef, pushMessage } = app
	const { hydrateFromPicker } = app

	const next = [credential, ...detected.filter((d) => d.entry.id !== credential.entry.id)]
	setDetected(next)
	setKeyEntryFor(null)
	setPickerDetected(null)
	setPickerSelectionKind('provider-and-model')
	setPickerNotice(null)
	// The disposition, not the key. `credential` never reaches a message.
	pushMessage('system', disposition)
	// Supplying a credential changes the primary's access, not unrelated
	// fallbacks, model pins, delegation or capability preferences.
	// A key typed now is what is meant, not an account the chain names for its provider.
	const onTypedKey = (base: Preferences | null): Preferences => {
		const chain = base && withoutAccounts(base, credential.entry.id)
		return chain && primaryProvider(chain).id === credential.entry.id
			? chain
			: selectPrimaryProvider(chain, { id: credential.entry.id as ProviderId })
	}
	const prefs = onTypedKey(savedPrefsRef.current)
	// A model picked with `s` runs this conversation and was not chosen as the default: what is
	// saved starts from the defaults it stood in for.
	const stoodFor = conversationPickRef.current.model?.prefs
	const toSave = stoodFor ? onTypedKey(stoodFor) : prefs
	void (async () => {
		const started = await hydrateFromPicker(prefs, next, signal)
		if (!started) return
		const id = credential.entry.id as ProviderId
		const label = credential.entry.label
		let saved: TypedKeySave
		try {
			saved = saveTypedKey(id, credential.apiKey ?? '')
		} catch (error) {
			pushMessage(
				'system',
				`${explainFailure(error, `${label} is connected, but its API key could not be saved privately.`)} It is usable only until you quit Namzu.`,
			)
			return
		}
		if (saved.kind === 'session-only') return
		const { path } = saved
		setDetected((current) =>
			current.map((provider) =>
				provider.entry.id === id &&
				provider.source.kind === 'session' &&
				provider.apiKey === credential.apiKey
					? {
							...provider,
							source:
								id === 'google'
									? { kind: 'stored-gemini-key', path }
									: { kind: 'stored-api-key', path },
						}
					: provider,
			),
		)
		const word = logoutWordFor(id)
		try {
			writePreferences(toSave)
		} catch (error) {
			const couldNot = `Your ${label} API key was saved at ${homePath(path)}, but your provider choice could not be saved.`
			pushMessage(
				'system',
				`${explainFailure(error, couldNot)} Run /logout ${word} to remove the key.`,
			)
			return
		}
		pushMessage(
			'system',
			`${label} API key saved privately at ${homePath(path)} for future launches. Run /logout ${word} to remove it.`,
		)
	})()
}

/** What App hands over, by the names it has there. */
type HandlePickerSubmitScope = Pick<
	AppScope,
	| 'detected'
	| 'setKeyEntryFor'
	| 'savedPrefsRef'
	| 'onItsAccount'
	| 'setPickerNotice'
	| 'conversationPickRef'
	| 'hydrateFromPicker'
>

export function handlePickerSubmitIn(
	app: HandlePickerSubmitScope,
	selection: { provider: string; model?: string; sessionOnly?: boolean },
	signal: AbortSignal,
) {
	const { detected, setKeyEntryFor, savedPrefsRef, onItsAccount, setPickerNotice } = app
	const { conversationPickRef, hydrateFromPicker } = app

	const persistSelection =
		!selection.sessionOnly &&
		detected.find((provider) => provider.entry.id === selection.provider)?.source.kind !== 'session'
	// A choice to be saved starts from the defaults that `s` picks stood in for, not from them.
	const base =
		(persistSelection ? conversationPickRef.current.model?.prefs : undefined) ??
		savedPrefsRef.current
	// An account that has since been removed is nothing for a pick to keep.
	const previous = base && withoutAccounts(base, selection.provider, accountRemoved)
	const prefs = selectPrimaryProvider(
		previous,
		onItsAccount({
			id: selection.provider as ProviderId,
			...(selection.model !== undefined ? { model: selection.model } : {}),
		}),
	)
	setKeyEntryFor(null)
	setPickerNotice(null)
	// Keep a narrowed signed-in roster stable while construction is pending.
	// Only a real refusal broadens back to the general, sign-in-capable picker.
	void hydrateFromPicker(prefs, detected, signal, {
		auto: false,
		revealAllOnFailure: true,
		chooseReasoningEffort: selection.model !== undefined,
		persistSelection,
		...(selection.sessionOnly ? { sessionOnly: true } : {}),
	})
}
