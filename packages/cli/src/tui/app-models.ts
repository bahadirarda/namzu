/** Changing the model: the picker, a switch now and one that waits for the reply to end. */

import type { PluginModelSwitchInfo } from '@namzu/sdk'

import { canSelectModel } from '../integrations/providers/access.js'
import type { AgentSession } from './agent.js'
import type { AppScope } from './app-scope.js'
import type { ChoicePickerState, PendingModelSwitch } from './app-state.js'
import { modelSwitchLabel, modelSwitchWords, savePrimaryAsDefault } from './app-words.js'
import { filterChoiceOptions, moveChoiceSelection } from './choice-selection.js'
import { fastModeOptionsFor, fastModeVerdict } from './fast-mode.js'
import {
	AUTO_ALREADY_ON,
	AUTO_ON_NOTICE,
	AUTO_TURNED_OFF_SUFFIX,
	autoRefusal,
	isAutoQuery,
	resolveModelSelectionIntent,
} from './model-selection-intent.js'
import { explainFailure } from './plain-failure.js'
import { selectPrimaryProvider } from './provider-selection.js'
import { modelPickedLine, savedModelNotes } from './scope-choice.js'

/** What App hands over, by the names it has there. */
type AskModelSwitchHooksScope = Pick<AppScope, 'questionRef' | 'pushMessage' | 'askQuestion'>

/**
 * Ask the `pre_model_switch` hooks of the session being left whether the
 * model may change. A refusal, or an `ask` the person turns down, leaves the
 * model as it is and says so; the answer is whether to go on.
 */
export async function askModelSwitchHooksIn(
	app: AskModelSwitchHooksScope,
	owner: AgentSession,
	to: { readonly id: string; readonly model: string },
	source: PluginModelSwitchInfo['source'],
	requested: string | null,
	signal?: AbortSignal,
): Promise<boolean> {
	const { questionRef, pushMessage, askQuestion } = app

	const hooks = owner.lifecycleHooks
	if (!hooks) return true
	const info: PluginModelSwitchInfo = {
		fromModel: modelSwitchLabel(owner.providerId, owner.modelSummary),
		toModel: modelSwitchLabel(to.id, to.model),
		requestedModel: requested,
		source,
	}
	const verdict = await hooks.preModelSwitch(info, signal)
	if (verdict.kind === 'allow') return true
	if (verdict.kind === 'deny') {
		pushMessage(
			'system',
			`A hook stopped the switch to ${modelSwitchWords(to)}: ${verdict.reason} The current model is unchanged.`,
		)
		return false
	}
	if (questionRef.current) {
		pushMessage(
			'system',
			`A hook asks before switching to ${modelSwitchWords(to)}. Answer the open question first; the current model is unchanged.`,
		)
		return false
	}
	const answer = await askQuestion(
		{
			questionId: `model-switch:${to.id}/${to.model}`,
			question: `Switch to ${modelSwitchWords(to)}?${verdict.reason ? ` ${verdict.reason}` : ''}`,
			header: 'A hook asks first',
			options: [
				{
					id: 'yes',
					label: 'Yes, switch',
					description: 'Change the model for this conversation',
				},
				{ id: 'no', label: 'No', description: 'Keep the current model' },
			],
			multiSelect: false,
			allowFreeText: false,
		},
		signal,
	)
	if (answer.kind === 'answer' && answer.selectedOptionIds.includes('yes')) return true
	pushMessage('system', 'The model is unchanged.')
	return false
}

/** What App hands over, by the names it has there. */
type DeferModelSelectionScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'stateRef'
	| 'session'
	| 'detected'
	| 'currentProvider'
	| 'savedPrefsRef'
	| 'menuDetected'
	| 'onItsAccount'
	| 'autoActiveRef'
	| 'reasoningEffortChangesRef'
	| 'fastModeRef'
	| 'roundQueueRef'
	| 'compactingRef'
	| 'conversationPickRef'
	| 'accountLists'
	| 'abortRef'
	| 'setModelSwitchVersion'
	| 'activeTurnInboxRef'
	| 'appLifetime'
	| 'deferredModelRef'
	| 'heldPickEffortRef'
	| 'modelLookupsRef'
	| 'modelPicksRef'
	| 'modelFoundRef'
	| 'refusalFallbackActiveRef'
	| 'replyBeganRef'
	| 'liveModelPickRef'
	| 'wakeGoalDriver'
	| 'hasUnsettledTurn'
	| 'pushMessage'
	| 'askModelSwitchHooks'
>

/**
 * A model chosen while a reply is being written, or while anything else
 * holds the conversation, is never refused.
 *
 * The request already in flight keeps its model. A model the session's own
 * provider serves is read before the next request of the same reply (see
 * `liveModelPickRef`); anything else, a different provider or Auto, needs the
 * session rebuilt, so it waits for the reply to end and says so. Either way
 * the session itself is switched at that boundary, so the screen, the saved
 * choice and the next reply agree with what was told here.
 */
export async function deferModelSelectionIn(
	app: DeferModelSelectionScope,
	query: string,
	wantsAuto: boolean,
	source: PluginModelSwitchInfo['source'] = 'command',
	keep?: 'default' | 'conversation',
): Promise<void> {
	const { ctxRef, stateRef, session, detected, currentProvider, savedPrefsRef } = app
	const { menuDetected, onItsAccount, autoActiveRef, reasoningEffortChangesRef } = app
	const { fastModeRef, roundQueueRef, compactingRef, conversationPickRef, accountLists } = app
	const { abortRef, setModelSwitchVersion, activeTurnInboxRef, appLifetime } = app
	const { deferredModelRef, heldPickEffortRef, modelLookupsRef, modelPicksRef } = app
	const { modelFoundRef, refusalFallbackActiveRef, replyBeganRef, liveModelPickRef } = app
	const { wakeGoalDriver, hasUnsettledTurn, pushMessage, askModelSwitchHooks } = app

	if (!session || !currentProvider) return
	const pick = modelPicksRef.current
	const overtaken = () => modelFoundRef.current > pick
	// Read before any wait: the reply may end while the name is looked up.
	heldPickEffortRef.current =
		(activeTurnInboxRef.current ? replyBeganRef.current?.effortChanges : undefined) ??
		reasoningEffortChangesRef.current
	// Chosen after a failure it goes on with what the failure holds; chosen before, it does not.
	const beforeFailure = roundQueueRef.current.pause() === null
	if (wantsAuto) {
		modelFoundRef.current = pick
		deferredModelRef.current = { query, quiet: false, beforeFailure }
		pushMessage('system', 'Switching to Auto when this reply finishes.')
		return
	}
	const held = { beforeFailure, ...(keep ? { keep } : {}) }
	// Taken before the first wait: a queued message must not start on the old model
	// while the name is looked up.
	modelLookupsRef.current += 1
	try {
		let resolved: Awaited<ReturnType<typeof resolveModelSelectionIntent>>
		try {
			resolved = await resolveModelSelectionIntent(query, {
				currentProvider,
				detected: menuDetected,
				describeModels: accountLists.describeModels,
				signal: appLifetime.signal,
			})
		} catch (error) {
			if (appLifetime.signal.aborted || overtaken()) return
			pushMessage(
				'system',
				`${explainFailure(error, 'Could not look up that model.')} The current model is unchanged.`,
			)
			return
		}
		if (appLifetime.signal.aborted || overtaken()) return
		if (resolved.kind === 'rejected') {
			pushMessage(
				'system',
				resolved.reason +
					(resolved.choices?.length
						? ` Choices: ${resolved.choices.map((choice) => `${choice.provider}/${choice.model}`).join(', ')}.`
						: ''),
			)
			return
		}
		modelFoundRef.current = pick
		const { selection } = resolved
		const target = `${selection.id}/${selection.model}`
		const replyOver = () =>
			stateRef.current === 'idle' &&
			abortRef.current === null &&
			!hasUnsettledTurn() &&
			!compactingRef.current
		if (replyOver()) {
			// The reply ended meanwhile: the switch is made now, and says so itself.
			liveModelPickRef.current = null
			deferredModelRef.current = { query: target, quiet: false, ...held }
			return
		}
		if (selection.id === currentProvider && !autoActiveRef.current) {
			if (refusalFallbackActiveRef.current) {
				// The fallback is pinned for the rest of this reply, so the pick
				// cannot be used live; it takes over when the reply finishes.
				deferredModelRef.current = {
					query: target,
					quiet: false,
					model: selection.model,
					beforeRefusal: false,
					...held,
				}
				pushMessage(
					'system',
					`Switching to ${selection.id} · ${selection.model} when this reply finishes.`,
				)
				return
			}
			if (fastModeRef.current) {
				// Fast mode rides on every request of this reply, and the driver
				// refuses `speed` on a model without it. A pick that cannot keep it
				// takes over when the reply finishes, where the session is rebuilt
				// and fast mode is dropped with the reason.
				const verdict = await fastModeVerdict(
					selection.id,
					selection.model,
					await fastModeOptionsFor(
						{
							providerId: selection.id,
							modelSummary: selection.model,
							speedTiersFor: session.speedTiersFor,
							...(selection.id === session.providerId && session.otherHost !== undefined
								? { otherHost: session.otherHost }
								: {}),
							readModelFacts: session.readModelFacts,
						},
						fastModeRef.current,
					),
				)
				if (overtaken()) return
				if (!verdict.ok) {
					deferredModelRef.current = { query: target, quiet: false, ...held }
					pushMessage(
						'system',
						`Switching to ${selection.id} · ${selection.model} when this reply finishes. Fast mode ends then: ${verdict.reason}`,
					)
					return
				}
			}
			if (!(await askModelSwitchHooks(session, selection, source, query))) return
			if (overtaken()) return
			if (replyOver()) {
				deferredModelRef.current = { query: target, quiet: false, hooked: true, ...held }
				return
			}
			let saved = ''
			if (keep === 'default') {
				try {
					savePrimaryAsDefault(
						selectPrimaryProvider(
							conversationPickRef.current.model?.prefs ?? savedPrefsRef.current,
							onItsAccount(selection),
						),
						detected,
					)
					saved = ` It is saved as your default.${savedModelNotes(ctxRef.current.autoDefault === true)}`
				} catch (error) {
					saved = ` ${explainFailure(error, 'It could not be saved as your default.')}`
				}
			}
			liveModelPickRef.current = { session, model: selection.model }
			deferredModelRef.current = {
				query: target,
				quiet: true,
				model: selection.model,
				beforeRefusal: true,
				hooked: true,
				beforeFailure,
				...(keep === 'conversation' ? { keep } : {}),
			}
			pushMessage(
				'system',
				`Using ${selection.model} from the next request. The one being answered now keeps its model.${saved}`,
			)
			return
		}
		liveModelPickRef.current = null
		deferredModelRef.current = { query: target, quiet: false, ...held }
		pushMessage(
			'system',
			`Switching to ${selection.id} · ${selection.model} when this reply finishes.`,
		)
	} finally {
		modelLookupsRef.current -= 1
		setModelSwitchVersion((version) => version + 1)
		wakeGoalDriver()
	}
}

/** What App hands over, by the names it has there. */
type SelectModelIntentScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'setMessages'
	| 'palDefinitionRef'
	| 'state'
	| 'phase'
	| 'session'
	| 'detected'
	| 'currentProvider'
	| 'savedPrefsRef'
	| 'menuDetected'
	| 'onItsAccount'
	| 'autoActiveRef'
	| 'roundQueueRef'
	| 'compactingRef'
	| 'conversationPickRef'
	| 'accountLists'
	| 'abortRef'
	| 'pendingModelSwitchRef'
	| 'setModelSwitchVersion'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'deferredModelRef'
	| 'heldPickEffortRef'
	| 'modelPicksRef'
	| 'modelFoundRef'
	| 'liveModelPickRef'
	| 'permissionResolveRef'
	| 'scopeRef'
	| 'goalDriveInFlightRef'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'exportingRef'
	| 'pushMessage'
	| 'pushCommandResult'
	| 'hydrateSession'
	| 'askModelSwitchHooks'
	| 'announceModelSwitch'
	| 'deferModelSelection'
>

export async function selectModelIntentIn(
	app: SelectModelIntentScope,
	query: string,
	options: {
		readonly fromPicker?: boolean
		/** The held-back pick being applied now that nothing holds the conversation. */
		readonly atBoundary?: boolean
		/** Already told when the pick was made; say nothing more on success. */
		readonly quiet?: boolean
		/** The `pre_model_switch` hooks answered when the pick was made. */
		readonly hooksAsked?: boolean
		/** From a list: saved as the default, or held to this conversation. */
		readonly keep?: 'default' | 'conversation'
		/** Picked before the reply failed: what the failure holds stays held. */
		readonly beforeFailure?: boolean
	} = {},
): Promise<void> {
	const { ctxRef, setMessages, palDefinitionRef, state, phase, session, detected } = app
	const { currentProvider, savedPrefsRef, menuDetected, onItsAccount, autoActiveRef } = app
	const { roundQueueRef, compactingRef, conversationPickRef, accountLists, abortRef } = app
	const { pendingModelSwitchRef, setModelSwitchVersion, appLifetime, previousSessionRef } = app
	const { deferredModelRef, heldPickEffortRef, modelPicksRef, modelFoundRef } = app
	const { liveModelPickRef, permissionResolveRef, scopeRef, goalDriveInFlightRef } = app
	const { wakeGoalDriver, persistenceTailRef, conversationGenRef, hasUnsettledTurn } = app
	const { conversationMutationRef, exportingRef, pushMessage, pushCommandResult } = app
	const { hydrateSession, askModelSwitchHooks, announceModelSwitch, deferModelSelection } = app

	const wantsAuto = isAutoQuery(query)
	if (wantsAuto) {
		const refusal = autoRefusal(ctxRef.current.routing !== undefined, !!palDefinitionRef.current)
		if (refusal) {
			pushMessage('system', refusal)
			return
		}
		if (autoActiveRef.current && !options.fromPicker) {
			// Staying on Auto is the later choice than a model that waits for the reply.
			modelPicksRef.current += 1
			modelFoundRef.current = modelPicksRef.current
			deferredModelRef.current = null
			pushMessage('system', AUTO_ALREADY_ON)
			return
		}
	}
	if (!session || !currentProvider || (phase !== 'ready' && !options.fromPicker)) {
		pushMessage('system', 'Choose a model with /model once a provider is connected.')
		return
	}
	// A held pick being applied is not a new one.
	if (!options.atBoundary) modelPicksRef.current += 1
	const pick = modelPicksRef.current
	/** The model is known: an earlier name still being looked up, or found since, gives way. */
	const found = () => {
		if (options.atBoundary) return
		modelFoundRef.current = pick
		deferredModelRef.current = null
	}
	if (
		!options.atBoundary &&
		(state !== 'idle' ||
			abortRef.current ||
			hasUnsettledTurn() ||
			pendingModelSwitchRef.current ||
			roundQueueRef.current.items().length > 0 ||
			permissionResolveRef.current ||
			compactingRef.current ||
			conversationMutationRef.current ||
			exportingRef.current ||
			goalDriveInFlightRef.current)
	) {
		await deferModelSelection(
			query,
			wantsAuto,
			options.fromPicker ? 'picker' : 'command',
			options.keep,
		)
		return
	}
	const wasAuto = autoActiveRef.current
	const left = { provider: session.providerId, model: session.modelSummary }
	const source: PluginModelSwitchInfo['source'] = wantsAuto
		? 'auto'
		: options.fromPicker
			? 'picker'
			: 'command'
	const controller = new AbortController()
	const pending: PendingModelSwitch = {
		turnToken: {},
		generation: conversationGenRef.current,
		sessionId: scopeRef.current?.sessionId,
		ownerSession: session,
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
		previousSessionRef.current === session
	const beforePublish = () => {
		if (
			!owns() ||
			abortRef.current ||
			hasUnsettledTurn() ||
			conversationMutationRef.current ||
			compactingRef.current ||
			exportingRef.current ||
			permissionResolveRef.current ||
			session.jobs?.().some((job) => job.status === 'running') ||
			session.subagents
				?.getSnapshot()
				.some((agent) => ['starting', 'queued', 'working'].includes(agent.status))
		) {
			throw new Error(
				'Active work or the conversation changed before model selection could complete.',
			)
		}
	}
	try {
		beforePublish()
		if (wantsAuto) {
			const prefs = savedPrefsRef.current
			if (!prefs) throw new Error('No model is connected yet.')
			found()
			if (
				!options.hooksAsked &&
				!(await askModelSwitchHooks(
					session,
					{ id: 'auto', model: 'auto' },
					source,
					query,
					pending.signal,
				))
			)
				return
			await persistenceTailRef.current
			beforePublish()
			await hydrateSession(prefs, detected, {
				signal: pending.signal,
				persistSelection: false,
				auto: true,
				beforePublish,
				...(options.beforeFailure ? { keepQueueHeld: true } : {}),
				...(options.atBoundary ? { keepEffortChangedSince: heldPickEffortRef.current } : {}),
			})
			if (
				pendingModelSwitchRef.current === pending &&
				!pending.signal.aborted &&
				previousSessionRef.current !== session
			) {
				announceModelSwitch(left, { id: 'auto', model: 'auto' }, source, query)
				if (!options.quiet) pushMessage('system', AUTO_ON_NOTICE)
			}
			return
		}
		const lookupNoticeId = pushMessage('system', `Looking up ${query} in the model lists…`)
		const resolved = await resolveModelSelectionIntent(query, {
			currentProvider,
			detected: menuDetected,
			describeModels: accountLists.describeModels,
			signal: pending.signal,
		}).finally(() => {
			// The progress line is superseded by the answer under it.
			setMessages((prev) => prev.filter((message) => message.id !== lookupNoticeId))
		})
		if (!owns()) return
		if (resolved.kind === 'rejected') {
			pushMessage(
				'system',
				resolved.reason +
					(resolved.choices?.length
						? ` Choices: ${resolved.choices.map((choice) => `${choice.provider}/${choice.model}`).join(', ')}.`
						: ''),
			)
			return
		}
		found()
		pending.selection = resolved.selection
		if (
			!options.hooksAsked &&
			!(await askModelSwitchHooks(session, resolved.selection, source, query, pending.signal))
		)
			return
		await persistenceTailRef.current
		beforePublish()
		const saves = options.keep === 'default'
		await hydrateSession(
			selectPrimaryProvider(
				(saves ? conversationPickRef.current.model?.prefs : undefined) ?? savedPrefsRef.current,
				onItsAccount(resolved.selection),
			),
			detected,
			{
				signal: pending.signal,
				persistSelection: saves,
				auto: false,
				beforePublish,
				...(options.keep === 'conversation' ? { sessionOnly: true } : {}),
				...(options.beforeFailure ? { keepQueueHeld: true } : {}),
				...(options.atBoundary ? { keepEffortChangedSince: heldPickEffortRef.current } : {}),
			},
		)
		if (
			pendingModelSwitchRef.current === pending &&
			!pending.signal.aborted &&
			previousSessionRef.current !== session
		) {
			announceModelSwitch(left, resolved.selection, source, query)
			if (!options.quiet)
				pushCommandResult(
					'/model',
					`${modelPickedLine(
						resolved.selection.model,
						saves,
						options.keep === 'conversation',
						ctxRef.current.autoDefault === true,
					)}${wasAuto ? `.${AUTO_TURNED_OFF_SUFFIX}` : ''}`,
				)
		}
	} catch (error) {
		// A same-provider pick was already in use for the requests of the reply;
		// the rebuild failing means the session keeps its own model, so the pick
		// must stop applying or the message below would be false.
		if (liveModelPickRef.current?.session === session) liveModelPickRef.current = null
		if (owns())
			pushMessage(
				'system',
				`${explainFailure(error, 'Could not switch the model.')} The current model is unchanged.`,
			)
	} finally {
		if (pendingModelSwitchRef.current === pending) {
			pendingModelSwitchRef.current = null
			setModelSwitchVersion((version) => version + 1)
			wakeGoalDriver()
		}
	}
}

/** What App hands over, by the names it has there. */
type OpenLiveModelPickerScope = Pick<
	AppScope,
	| 'palDefinitionRef'
	| 'session'
	| 'currentProvider'
	| 'menuDetected'
	| 'choicePickerRef'
	| 'setChoiceQuery'
	| 'choiceQueryRef'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'accountLists'
	| 'appLifetime'
	| 'pushMessage'
>

/**
 * `/model` with a reply in progress: a panel beside the stream listing the
 * current provider's models, not the full-screen chooser that would hide it.
 * Another provider is one typed line away (`/model provider/model`).
 */
export async function openLiveModelPickerIn(app: OpenLiveModelPickerScope): Promise<void> {
	const { palDefinitionRef, session, currentProvider, menuDetected, choicePickerRef } = app
	const { setChoiceQuery, choiceQueryRef, setSelectedChoice, setChoicePicker, accountLists } = app
	const { appLifetime, pushMessage } = app

	const entry = menuDetected.find((item) => item.entry.id === currentProvider)
	if (!session?.hasProvider || !currentProvider || !entry) {
		pushMessage('system', 'Choose a model with /model once a provider is connected.')
		return
	}
	const panel = {
		kind: 'model-live' as const,
		title: `Select a model for ${entry.entry.label}`,
		notice: 'For another provider, type /model provider/model.',
		provider: currentProvider,
		// A temporary key's model is never saved, and a Pal keeps the one it was set up with.
		saves: entry.source.kind !== 'session' && !palDefinitionRef.current,
	}
	// Shown before the list is asked for, and filled when it arrives.
	const loading: ChoicePickerState = {
		...panel,
		values: [],
		options: [],
		loading: `Asking ${entry.entry.label} what it has…`,
	}
	setSelectedChoice(0)
	setChoicePicker(loading)
	const listing = await accountLists
		.describeModels(currentProvider, entry, appLifetime.signal)
		.catch(() => undefined)
	// Left, or put away for another screen: the list has nowhere to go.
	const shown = choicePickerRef.current
	if (appLifetime.signal.aborted || shown?.kind !== 'model-live' || shown.loading === undefined)
		return
	const models =
		listing?.kind === 'ok'
			? listing.models.filter((model) => canSelectModel(entry.entry, entry.apiKey, model.id))
			: []
	if (models.length === 0) {
		setChoicePicker(null)
		pushMessage(
			'system',
			`The model list for ${entry.entry.label} could not be read. Type /model <name> to choose one.`,
		)
		return
	}
	const current = session.modelSummary
	const options = models.map((model) => ({
		label: model.name,
		description: model.name === model.id ? '' : model.id,
		current: model.id === current || model.name === current,
		searchText: `${model.id} ${model.name}`,
	}))
	// What was typed to filter while the list was on its way stands.
	const query = choiceQueryRef.current
	setChoicePicker({
		...panel,
		values: models.map((model) => model.id),
		options,
		...(shown.searching ? { searching: true } : {}),
	})
	choiceQueryRef.current = query
	setChoiceQuery(query)
	setSelectedChoice(
		query
			? moveChoiceSelection(filterChoiceOptions(options, query), 0, 'first')
			: Math.max(
					0,
					options.findIndex((option) => option.current),
				),
	)
}
