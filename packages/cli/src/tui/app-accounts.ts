/** The accounts of a provider: the chooser, adding, renaming and removing one, and going on with another when an allowance is spent. */

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { type Account, parseAccountId } from '@namzu/sdk'
import { useCallback, useEffect } from 'react'

import { bindAccount, findAccountByName } from '../integrations/accounts/binding.js'
import { loginAddressIn, runCodexLogin } from '../integrations/accounts/codex-login.js'
import { openCliAccounts, storedAccountSignedIn } from '../integrations/accounts/open.js'
import { accountProductName, accountState } from '../integrations/accounts/rows.js'
import { credentialBackendId } from '../integrations/credentials/mode.js'
import { hasApiCredential } from '../integrations/providers/access.js'
import { readCodexCredentialFile } from '../integrations/providers/harness-credentials.js'
import { storageOffSentence } from '../integrations/providers/store-failure.js'
import {
	ADD_ACCOUNT_VALUE,
	type AccountWizard,
	accountProblem,
	addKindPicker,
	advanceWizard,
	apiKeyProviderPicker,
	buildAccountPicker,
	promptFor,
	startApiKeyWizard,
	wizardProvider,
} from './account-flow.js'
import type { AgentEvent } from './agent.js'
import type { AppScope } from './app-scope.js'
import type {
	ChoicePickerState,
	HandoffPark,
	PendingModelSwitch,
	QueuedPrompt,
} from './app-state.js'
import { waitsOutLimits } from './limit-wait.js'
import { LIMIT_CONTINUE_CAP, LIMIT_FLOOR_MS } from './pause-auto-resume.js'
import { explainFailure } from './plain-failure.js'
import { retryAfterMs } from './turn-interruption.js'
import { moment, spentResetAt } from './usage-limits.js'

/** What App hands over, by the names it has there. */
type AccountsScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'state'
	| 'phase'
	| 'session'
	| 'detected'
	| 'currentProvider'
	| 'savedPrefsRef'
	| 'queued'
	| 'compactingRef'
	| 'choicePickerRef'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'textPromptTokenRef'
	| 'accountLoginRef'
	| 'accountWizardRef'
	| 'pendingAccountSwitchRef'
	| 'sessionAccountRef'
	| 'accountReasonRef'
	| 'setTextPrompt'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'endLimitWait'
	| 'accountSwitchBlockedRef'
	| 'limitHitsRef'
	| 'abortRef'
	| 'pendingModelSwitchRef'
	| 'modelSwitchVersion'
	| 'setModelSwitchVersion'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'permissionResolveRef'
	| 'scopeRef'
	| 'goalDriveInFlightRef'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'peersRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'exportingRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'hydrateSession'
	| 'terminalLimits'
	| 'sendAgainFirst'
	| 'accountActionsRef'
>

export function useAccounts(app: AccountsScope) {
	const { ctxRef, state, phase, session, detected, currentProvider, savedPrefsRef, queued } = app
	const { compactingRef, choicePickerRef, setSelectedChoice, setChoicePicker } = app
	const { textPromptTokenRef, accountLoginRef, accountWizardRef, pendingAccountSwitchRef } = app
	const { sessionAccountRef, accountReasonRef, setTextPrompt, handoffParkRef } = app
	const { setHandoffPark, endLimitWait, accountSwitchBlockedRef, limitHitsRef, abortRef } = app
	const { pendingModelSwitchRef, modelSwitchVersion, setModelSwitchVersion, appLifetime } = app
	const { previousSessionRef, permissionResolveRef, scopeRef, goalDriveInFlightRef } = app
	const { wakeGoalDriver, persistenceTailRef, conversationGenRef, peersRef } = app
	const { hasUnsettledTurn, conversationMutationRef, exportingRef, pushMessage, pushSystem } = app
	const { hydrateSession, terminalLimits, sendAgainFirst, accountActionsRef } = app

	const openAccounts = useCallback(
		() =>
			openCliAccounts({
				defaultProviders: detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id),
			}),
		[detected],
	)
	const accountSwitchBlocked = useCallback(
		() =>
			!session ||
			!currentProvider ||
			state !== 'idle' ||
			phase !== 'ready' ||
			abortRef.current !== null ||
			hasUnsettledTurn() ||
			pendingModelSwitchRef.current !== null ||
			permissionResolveRef.current !== null ||
			compactingRef.current ||
			conversationMutationRef.current !== null ||
			exportingRef.current ||
			goalDriveInFlightRef.current,
		[
			session,
			currentProvider,
			state,
			phase,
			hasUnsettledTurn,
			abortRef,
			conversationMutationRef,
			pendingModelSwitchRef,
			permissionResolveRef,
			goalDriveInFlightRef,
			compactingRef,
			exportingRef,
		],
	)
	accountSwitchBlockedRef.current = accountSwitchBlocked
	const performAccountSwitch = useCallback(
		async (
			account: Account,
			reason: 'user_switch' | 'limit_switch',
			resubmit: QueuedPrompt | null,
		): Promise<void> => {
			const owner = session
			const base = savedPrefsRef.current
			if (!owner || !base) {
				pushMessage('system', 'No model is connected yet, so there is nothing to switch.')
				return
			}
			const controller = new AbortController()
			const pending: PendingModelSwitch = {
				turnToken: {},
				generation: conversationGenRef.current,
				sessionId: scopeRef.current?.sessionId,
				ownerSession: owner,
				controller,
				signal: AbortSignal.any([appLifetime.signal, controller.signal]),
			}
			pendingModelSwitchRef.current = pending
			setModelSwitchVersion((version) => version + 1)
			const owns = () =>
				pendingModelSwitchRef.current === pending &&
				!pending.signal.aborted &&
				conversationGenRef.current === pending.generation &&
				scopeRef.current?.sessionId === pending.sessionId &&
				previousSessionRef.current === owner
			const label = `${accountProductName(account.provider)} · ${account.label}`
			const previousBound = sessionAccountRef.current
			try {
				await persistenceTailRef.current
				if (!owns()) return
				accountReasonRef.current = reason
				// Cleared for the build: a switch back to the usual sign-in names no
				// account, and must not be read as "keep the old one". Restored below if
				// the build is refused.
				sessionAccountRef.current = null
				await hydrateSession(bindAccount(base, account), detected, {
					signal: pending.signal,
					persistSelection: false,
					beforePublish: () => {
						if (!owns() || abortRef.current || hasUnsettledTurn()) {
							throw new Error('The conversation changed before the account could be switched.')
						}
					},
				})
				if (previousSessionRef.current !== owner) {
					pushMessage('system', `Now using ${label}.`)
					if (resubmit && conversationGenRef.current === pending.generation)
						sendAgainFirst(resubmit)
				}
			} catch (error) {
				if (previousSessionRef.current === owner) sessionAccountRef.current = previousBound
				if (owns()) {
					pushMessage(
						'system',
						`${explainFailure(error, `Could not switch to ${label}.`)} This conversation stays on its current account.`,
					)
				}
			} finally {
				accountReasonRef.current = null
				if (pendingModelSwitchRef.current === pending) {
					pendingModelSwitchRef.current = null
					setModelSwitchVersion((version) => version + 1)
					wakeGoalDriver()
				}
			}
		},
		[
			session,
			detected,
			hasUnsettledTurn,
			hydrateSession,
			pushMessage,
			sendAgainFirst,
			wakeGoalDriver,
			appLifetime.signal,
			abortRef,
			conversationGenRef,
			previousSessionRef,
			setModelSwitchVersion,
			sessionAccountRef,
			scopeRef,
			persistenceTailRef,
			savedPrefsRef,
			pendingModelSwitchRef,
			accountReasonRef,
		],
	)
	const requestAccountSwitch = useCallback(
		(
			account: Account,
			reason: 'user_switch' | 'limit_switch',
			resubmit: QueuedPrompt | null,
		): void => {
			// Before the switch is under way, so no timer sends on the account being left or taken.
			endLimitWait()
			if (accountSwitchBlocked()) {
				pendingAccountSwitchRef.current = {
					account,
					reason,
					resubmit,
					generation: conversationGenRef.current,
				}
				// A switch the app made says so itself ("Continuing on ..."); only a chosen one needs this.
				if (reason === 'user_switch') {
					pushMessage(
						'system',
						`Will use ${accountProductName(account.provider)} · ${account.label} from the next reply.`,
					)
				}
				return
			}
			void performAccountSwitch(account, reason, resubmit)
		},
		[
			accountSwitchBlocked,
			performAccountSwitch,
			pushMessage,
			endLimitWait,
			conversationGenRef,
			pendingAccountSwitchRef,
		],
	)
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-evaluated on the same boundaries the queue is.
	useEffect(() => {
		const pending = pendingAccountSwitchRef.current
		if (!pending || accountSwitchBlocked()) return
		pendingAccountSwitchRef.current = null
		// A message is not sent again in a conversation other than the one it failed in.
		const same = pending.generation === conversationGenRef.current
		void performAccountSwitch(pending.account, pending.reason, same ? pending.resubmit : null)
	}, [state, phase, queued, modelSwitchVersion, accountSwitchBlocked, performAccountSwitch])

	const currentAccountId = useCallback(
		(): string | undefined =>
			sessionAccountRef.current?.id ?? (currentProvider ? `${currentProvider}:default` : undefined),
		[currentProvider, sessionAccountRef],
	)
	const openAccountPicker = useCallback(
		(limit?: {
			readonly resubmit: QueuedPrompt | null
			readonly label: string
		}) => {
			const accounts = openAccounts()
			let list: Account[]
			try {
				list = accounts.registry.list()
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not read your accounts.'))
				return
			}
			const activity = accounts.activity.read()
			const currentId = currentAccountId()
			const usual = new Set(
				detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id as string),
			)
			const model = buildAccountPicker({
				accounts: list,
				activity,
				currentId,
				now: Date.now(),
				signedIn: storedAccountSignedIn,
				hasUsualSignIn: (provider) => usual.has(provider),
				...(limit ? { limitedLabel: limit.label } : {}),
			})
			const at = limit
				? model.values.findIndex((id) => id !== currentId && id !== ADD_ACCOUNT_VALUE)
				: model.values.indexOf(currentId ?? '')
			setSelectedChoice(Math.max(0, at))
			setChoicePicker({
				kind: 'account',
				title: model.title,
				...(model.notice ? { notice: model.notice } : {}),
				values: model.values,
				options: model.options,
				...(limit ? { limit: { resubmit: limit.resubmit } } : {}),
			})
		},
		[openAccounts, currentAccountId, detected, pushSystem, setChoicePicker, setSelectedChoice],
	)
	const takenLabels = useCallback(
		(provider: string): string[] => {
			try {
				return openAccounts()
					.registry.list(provider)
					.map((account) => account.label)
			} catch {
				return []
			}
		},
		[openAccounts],
	)
	const openWizardPrompt = useCallback(
		(wizard: AccountWizard) => {
			const scope = scopeRef.current
			if (!scope) return
			accountWizardRef.current = wizard
			const prompt = promptFor(wizard, takenLabels(wizardProvider(wizard)))
			textPromptTokenRef.current += 1
			setChoicePicker(null)
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'account-step',
				title: prompt.title,
				placeholder: prompt.placeholder,
				emptyNotice: prompt.emptyNotice,
				initialValue: prompt.initialValue,
				sessionId: scope.sessionId,
				...(prompt.mask ? { mask: true } : {}),
				...(prompt.allowEmpty ? { allowEmpty: true } : {}),
			})
		},
		[takenLabels, setChoicePicker, setTextPrompt, accountWizardRef, textPromptTokenRef, scopeRef],
	)
	const signInCodexAccount = useCallback(
		async (label: string): Promise<void> => {
			if (credentialBackendId() === 'none') {
				pushMessage('system', `Could not start a sign-in. ${storageOffSentence()}`)
				return
			}
			const accounts = openAccounts()
			const controller = new AbortController()
			accountLoginRef.current = controller
			accountWizardRef.current = null
			pushMessage(
				'system',
				`Signing in ${label} with Codex. Finish in the browser window · Esc cancels.`,
			)
			const dir = accounts.codexHomeFor(label)
			let result: Awaited<ReturnType<typeof runCodexLogin>>
			try {
				result = await runCodexLogin({
					dir,
					signal: controller.signal,
					onOutput: (line) => {
						const address = loginAddressIn(line)
						if (address) pushMessage('system', `If no window opened, go to ${address}`)
					},
				})
			} finally {
				if (accountLoginRef.current === controller) accountLoginRef.current = null
			}
			if (result.kind === 'cancelled') {
				pushMessage('system', 'Sign-in cancelled. Nothing was added.')
				return
			}
			if (result.kind === 'failed') {
				pushMessage('system', result.message)
				return
			}
			try {
				const sameSignIn = accounts.registry
					.list('codex')
					.find(
						(other) =>
							other.source.kind === 'codex-home' &&
							readCodexCredentialFile(join(other.source.dir, 'auth.json'))?.accountId ===
								result.accountId,
					)
				if (sameSignIn) {
					rmSync(dir, { recursive: true, force: true })
					pushMessage('system', `That ChatGPT account is already added as ${sameSignIn.label}.`)
					return
				}
				accounts.registry.add({
					provider: 'codex',
					label,
					kind: 'codex-home',
					display: result.accountId.slice(-4),
				})
				pushMessage('system', `Added Codex · ${label}.`)
				openAccountPicker()
			} catch (error) {
				rmSync(dir, { recursive: true, force: true })
				pushMessage('system', accountProblem(error, 'Could not add the account.'))
			}
		},
		[openAccounts, pushMessage, openAccountPicker, accountLoginRef, accountWizardRef],
	)
	const submitAccountStep = useCallback(
		(value: string) => {
			const wizard = accountWizardRef.current
			if (!wizard) return
			const step = advanceWizard(wizard, value, takenLabels(wizardProvider(wizard)))
			switch (step.kind) {
				case 'retry':
					pushMessage('system', step.notice)
					openWizardPrompt(wizard)
					return
				case 'next':
					openWizardPrompt(step.wizard)
					return
				case 'sign-in-codex':
					void signInCodexAccount(step.label)
					return
				case 'rename': {
					accountWizardRef.current = null
					try {
						const accounts = openAccounts()
						const renamed = accounts.registry.rename(step.id, step.label)
						accounts.activity.forget(step.id)
						pushMessage('system', `Renamed to ${renamed.label}.`)
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not rename the account.'))
					}
					openAccountPicker()
					return
				}
				case 'add-key': {
					accountWizardRef.current = null
					try {
						openAccounts().registry.add({
							provider: step.provider,
							label: step.label,
							kind: 'api-key',
							apiKey: step.key,
							...(step.baseUrl !== undefined ? { baseUrl: step.baseUrl } : {}),
							...(step.defaultModel !== undefined ? { defaultModel: step.defaultModel } : {}),
						})
						pushMessage('system', `Added ${accountProductName(step.provider)} · ${step.label}.`)
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not add the account.'))
					}
					openAccountPicker()
					return
				}
			}
		},
		[
			takenLabels,
			openWizardPrompt,
			signInCodexAccount,
			openAccounts,
			openAccountPicker,
			pushMessage,
			accountWizardRef,
		],
	)
	const chooseAccountItem = useCallback(
		(picker: ChoicePickerState, value: string) => {
			if (picker.kind === 'account') {
				if (value === ADD_ACCOUNT_VALUE) {
					const add = addKindPicker()
					setSelectedChoice(0)
					setChoicePicker({ kind: 'account-add', ...add, back: picker })
					return
				}
				let account: Account | undefined
				try {
					account = openAccounts().registry.get(value)
				} catch {
					account = undefined
				}
				if (!account) {
					pushMessage('system', 'That account is no longer set up.')
					setChoicePicker(null)
					return
				}
				if (!storedAccountSignedIn(account)) {
					pushMessage(
						'system',
						`${account.label} needs to be signed in again. Remove it with Ctrl+X, then add it once more.`,
					)
					setChoicePicker(null)
					return
				}
				setChoicePicker(null)
				if (value === currentAccountId()) {
					pushMessage('system', `Already using ${account.label}.`)
					if (picker.limit?.resubmit) sendAgainFirst(picker.limit.resubmit)
					return
				}
				requestAccountSwitch(
					account,
					picker.limit ? 'limit_switch' : 'user_switch',
					picker.limit?.resubmit ?? null,
				)
				return
			}
			if (picker.kind === 'account-add') {
				if (value === 'codex') openWizardPrompt({ kind: 'codex' })
				else {
					const providers = apiKeyProviderPicker()
					setSelectedChoice(0)
					setChoicePicker({
						kind: 'account-provider',
						...providers,
						back: picker,
					})
				}
				return
			}
			if (picker.kind === 'account-provider') {
				openWizardPrompt(startApiKeyWizard(value))
				return
			}
			if (picker.kind === 'account-remove') {
				if (value === 'remove') {
					try {
						const accounts = openAccounts()
						accounts.registry.remove(picker.accountId)
						accounts.activity.forget(picker.accountId)
						pushMessage('system', 'Account removed. Its saved key went with it.')
					} catch (error) {
						pushMessage('system', accountProblem(error, 'Could not remove the account.'))
					}
				}
				openAccountPicker()
			}
		},
		[
			openAccounts,
			currentAccountId,
			openWizardPrompt,
			openAccountPicker,
			requestAccountSwitch,
			pushMessage,
			setChoicePicker,
			setSelectedChoice,
			sendAgainFirst,
		],
	)
	const manageAccount = useCallback(
		(action: 'rename' | 'remove' | 'auto', id: string) => {
			if (parseAccountId(id)?.label === 'default') {
				pushMessage('system', 'Your usual sign-in is managed with /login and /logout.')
				return
			}
			let account: Account | undefined
			try {
				account = openAccounts().registry.get(id)
			} catch {
				account = undefined
			}
			if (!account) return
			if (action === 'auto') {
				if (account.source.kind !== 'api-key') {
					pushMessage('system', 'Only API-key accounts can switch automatically.')
					return
				}
				const accounts = openAccounts()
				const on = accounts.activity.read().autoSwitch[id] !== true
				accounts.activity.setAutoSwitch(id, on)
				pushMessage(
					'system',
					on
						? `${account.label} will switch to another API-key account by itself when its allowance runs out.`
						: `${account.label} will stop and ask when its allowance runs out.`,
				)
				openAccountPicker()
				return
			}
			if (id === sessionAccountRef.current?.id) {
				pushMessage(
					'system',
					`This conversation is using ${account.label}. Switch to another account first.`,
				)
				return
			}
			if (action === 'rename') {
				openWizardPrompt({ kind: 'rename', id })
				return
			}
			const picker = choicePickerRef.current ?? undefined
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'account-remove',
				title: `Remove ${account.label}?`,
				notice:
					account.source.kind === 'api-key'
						? 'The saved key is deleted from this computer.'
						: 'Its Codex sign-in is deleted from this computer.',
				accountId: id,
				values: ['cancel', 'remove'],
				options: [
					{ label: 'Keep it', description: '' },
					{
						label: 'Remove',
						description: 'Conversations using it will need another account.',
					},
				],
				...(picker ? { back: picker } : {}),
			})
		},
		[
			openAccounts,
			openAccountPicker,
			openWizardPrompt,
			pushMessage,
			setChoicePicker,
			setSelectedChoice,
			choicePickerRef,
			sessionAccountRef,
		],
	)
	const noteSpentAllowance = useCallback(
		(event: Extract<AgentEvent, { kind: 'error' }>, waiting: QueuedPrompt | undefined) => {
			const currentId = currentAccountId()
			if (!currentId) return
			const accounts = openAccounts()
			const now = Date.now()
			const returnsIn = retryAfterMs(event)
			if (returnsIn === undefined) accounts.activity.markMayBeLimited(currentId, now)
			else accounts.activity.markLimited(currentId, now + returnsIn)
			peersRef.current?.publish()
			let list: Account[] = []
			try {
				list = accounts.registry.list()
			} catch {
				return
			}
			const activity = accounts.activity.read()
			const usual = new Set(
				detected
					.filter((item) => hasApiCredential(item.entry, item.apiKey))
					.map((item) => item.entry.id as string),
			)
			const others = list.filter(
				(account) =>
					account.id !== currentId &&
					!(account.label === 'default' && !usual.has(account.provider)) &&
					storedAccountSignedIn(account) &&
					(activity.limitedUntil[account.id] ?? 0) <= now &&
					accountState(account, activity, now).kind !== 'may-be-limited',
			)
			const current = list.find((account) => account.id === currentId)
			const label = current
				? `${accountProductName(current.provider)} · ${current.label}`
				: 'This account'
			if (
				others.length > 0 &&
				current?.source.kind === 'api-key' &&
				activity.autoSwitch[current.id] === true
			) {
				const target = others.find(
					(account) => account.provider === current.provider && account.source.kind === 'api-key',
				)
				if (target) {
					pushMessage('system', `${label} used up its allowance. Continuing on ${target.label}.`)
					requestAccountSwitch(target, 'limit_switch', waiting ?? null)
					return
				}
			}
			const offered = others.length > 0
			const waits = waitsOutLimits(ctxRef.current.tui)
			// Nothing to offer and nothing to wait with.
			if (!offered && !waiting) return
			const generation = conversationGenRef.current
			const park: HandoffPark = {
				turnId: 'allowance',
				spentAllowance: {
					resubmit: waiting ?? null,
					label,
					accountId: currentId,
					...(offered ? {} : { others: false }),
					...(waiting ? { waiting, generation } : {}),
					...(waits ? {} : { manual: true as const }),
				},
			}
			// Held also while the time is being asked for, so that Esc or a new message ends it.
			setHandoffPark(park)
			if (!waiting || !waits) return
			const waitFor = (opensAt: number | undefined) => {
				if (handoffParkRef.current !== park || conversationGenRef.current !== generation) return
				const attempt = limitHitsRef.current + 1
				if (opensAt === undefined || attempt > LIMIT_CONTINUE_CAP) {
					if (!offered) setHandoffPark(null)
					if (opensAt !== undefined)
						pushMessage(
							'system',
							'The limit came back again and again, so Namzu no longer continues on its own.',
						)
					return
				}
				limitHitsRef.current = attempt
				const at = Math.max(opensAt, Date.now() + LIMIT_FLOOR_MS)
				setHandoffPark({ ...park, autoResume: { attempt, at, named: true } })
				pushMessage(
					'system',
					`Set to continue automatically at ${moment(at, Date.now())}. Press Esc to stop.`,
				)
			}
			const retryAt = returnsIn === undefined || returnsIn < 0 ? undefined : now + returnsIn
			const providerId = current?.provider ?? currentProvider
			// A time the service named for this request is taken as it is.
			if (retryAt !== undefined || !providerId || !terminalLimits.signedIn(providerId)) {
				waitFor(retryAt)
				return
			}
			// The reply that hit the limit carries no window; the account's usage says when it opens.
			void terminalLimits.refresh(providerId).then(
				(view) => {
					const opens = spentResetAt(
						view.providers.find((entry) => entry.provider === providerId),
						Date.now(),
					)
					waitFor(opens)
				},
				() => waitFor(undefined),
			)
		},
		[
			currentAccountId,
			openAccounts,
			detected,
			pushMessage,
			requestAccountSwitch,
			setHandoffPark,
			currentProvider,
			terminalLimits,
			conversationGenRef,
			handoffParkRef,
			peersRef,
			limitHitsRef,
			ctxRef,
		],
	)
	// A wait belongs to the account that hit the limit: after a switch there is nothing to wait for.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new session is what may carry another account.
	useEffect(() => {
		const park = handoffParkRef.current
		const limited = park?.spentAllowance?.accountId ?? park?.autoResume?.account
		const account = currentAccountId()
		if (limited === undefined || account === undefined || account === limited) return
		if (endLimitWait()) pushMessage('system', 'Automatic continue cancelled.')
	}, [session, currentAccountId, pushMessage, endLimitWait])
	accountActionsRef.current = {
		open: openAccountPicker,
		choose: chooseAccountItem,
		manage: manageAccount,
		submitStep: submitAccountStep,
		noteSpentAllowance,
		startAdd: () => {
			const add = addKindPicker()
			setSelectedChoice(0)
			setChoicePicker({ kind: 'account-add', ...add })
		},
		switchByName: (name: string) => {
			let found: ReturnType<typeof findAccountByName>
			try {
				found = findAccountByName(openAccounts().registry, name)
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not read your accounts.'))
				return
			}
			if ('error' in found) {
				pushMessage('system', found.error)
				return
			}
			if (found.account.id === currentAccountId()) {
				pushMessage('system', `Already using ${found.account.label}.`)
				return
			}
			if (!storedAccountSignedIn(found.account)) {
				pushMessage('system', `${found.account.label} needs to be signed in again.`)
				return
			}
			requestAccountSwitch(found.account, 'user_switch', null)
		},
	}
}
