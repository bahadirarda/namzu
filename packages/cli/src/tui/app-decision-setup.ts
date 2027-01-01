/** Setting up the decision model, step by step. */

import type { SessionId } from '@namzu/sdk'
import { useCallback, useEffect, useRef } from 'react'

import { claimSetupPrompt } from '../integrations/computer-use/setup-prompt.js'
import {
	connectionToBlock,
	readBoundDecisionKey,
	readComputerUseOffer,
	readConnection,
	readOffer,
	readUserDecisionSetting,
	recordComputerUseOffer,
	recordOffer,
	shouldOfferComputerUseDecision,
	shouldOfferDecisionSetup,
} from '../integrations/decision/connection.js'
import {
	createPullReporter,
	discoverLocalServers,
	pullOllamaModel,
} from '../integrations/decision/local-setup.js'
import {
	describeMachine,
	detectMachine,
	machineDataDir,
	machineProfile,
} from '../integrations/decision/machine-profile.js'
import { maybeCreateDecisionModel } from '../integrations/decision/model.js'
import { findOpenAiKey, keyReuseNotice } from '../integrations/decision/openai.js'
import {
	decisionModelOptions,
	fetchDecisionModels,
	findOpenRouterKey,
	isValidDecisionModelId,
	openRouterKeyNotice,
} from '../integrations/decision/openrouter.js'
import { createDecisionPoints } from '../integrations/decision/points.js'
import { connectsWithoutAsking, planDecisionRoute } from '../integrations/decision/route-order.js'
import {
	type SetupReadView,
	buildSetupStart,
	declinedLocalModel,
	setupReadView,
	setupRecipeFor,
} from '../integrations/decision/setup-chat.js'
import {
	type ConnectionTestDeps,
	type SetupDraft,
	decisionPrivacyNote,
	draftToConnection,
	listAzureDeployments,
	saveConnection,
	testDecisionConnection,
	warmDecisionConnection,
} from '../integrations/decision/setup.js'
import {
	noDecisionSubscriptionReason,
	resetSharedSubscriptionRoutes,
	signedInDecisionSubscriptions,
} from '../integrations/decision/subscription.js'
import { setTitle } from '../integrations/sessions/store.js'
import type { AppScope } from './app-scope.js'
import {
	COMPUTER_USE_OFFER_NOTICE,
	COMPUTER_USE_OFFER_TITLE,
	answerDecisionFlow,
	computerUseOfferChoices,
} from './computer-use-decision-offer.js'
import {
	DECISION_LOCAL_TITLE,
	DECISION_OFF_NOTICE,
	DECISION_PULL_VALUES,
	DECISION_WHERE_TITLE,
	type LocalCandidate,
	type LocalChoices,
	buildLocalChoices,
	commandNotice,
	pullConfirm,
} from './decision-local-flow.js'
import {
	DECISION_KIND_OPTIONS,
	DECISION_KIND_VALUES,
	DECISION_OFFER_OPTIONS,
	DECISION_OFFER_TITLE,
	DECISION_OFFER_VALUES,
	type DecisionAdvance,
	type DecisionStep,
	advanceDecisionFlow,
	connectedMessages,
	decisionPrompt,
	startKeyedService,
	startOpenRouter,
} from './decision-setup-flow.js'
import {
	SUBSCRIPTION_OFFER_OPTIONS,
	SUBSCRIPTION_OFFER_VALUES,
	decisionWhereChoices,
	subscriptionFromValue,
	subscriptionOfferWording,
} from './decision-subscription-flow.js'
import { explainFailure } from './plain-failure.js'
import { type SetupWatch, openSetupConversation, watchSetup } from './setup-chat-watch.js'

/** What App hands over, by the names it has there. */
type DecisionSetupScope = Pick<
	AppScope,
	| 'decisionSetup'
	| 'ctx'
	| 'state'
	| 'phase'
	| 'session'
	| 'detectedRef'
	| 'permission'
	| 'replaceQueued'
	| 'choicePicker'
	| 'setSelectedChoice'
	| 'setChoicePicker'
	| 'textPrompt'
	| 'textPromptTokenRef'
	| 'decisionDraftRef'
	| 'decisionOfferPendingRef'
	| 'cuOfferPendingRef'
	| 'cuOfferMadeRef'
	| 'decisionRecordRef'
	| 'decisionOfferRouteRef'
	| 'decisionPrivacyGateRef'
	| 'decisionSessionId'
	| 'decisionStartCheckedRef'
	| 'decisionChooseRef'
	| 'decisionModelsRef'
	| 'decisionLocalRef'
	| 'decisionPullRef'
	| 'decisionSubmitRef'
	| 'connectedDecision'
	| 'setConnectedDecision'
	| 'setTextPrompt'
	| 'cardsHeld'
	| 'appLifetime'
	| 'sessionsRef'
	| 'scopeRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'commitPermissionMode'
	| 'decisionPointsRef'
	| 'startFreshConversation'
>

export function useDecisionSetup(app: DecisionSetupScope) {
	const { decisionSetup, ctx, state, phase, session, detectedRef, permission } = app
	const { replaceQueued, choicePicker, setSelectedChoice, setChoicePicker, textPrompt } = app
	const { textPromptTokenRef, decisionDraftRef, decisionOfferPendingRef, cuOfferPendingRef } = app
	const { cuOfferMadeRef, decisionRecordRef, decisionOfferRouteRef, decisionPrivacyGateRef } = app
	const { decisionSessionId, decisionStartCheckedRef, decisionChooseRef, decisionModelsRef } = app
	const { decisionLocalRef, decisionPullRef, decisionSubmitRef, connectedDecision } = app
	const { setConnectedDecision, setTextPrompt, cardsHeld, appLifetime, sessionsRef } = app
	const { scopeRef, pushMessage, pushSystem, commitPermissionMode, decisionPointsRef } = app
	const { startFreshConversation } = app

	// --- the decision model: offered after a model pick, connected in a few fields ----------
	const decisionOptions = useCallback(
		() => ({
			...(decisionSetup?.home ? { home: decisionSetup.home } : {}),
			env: decisionSetup?.env ?? process.env,
		}),
		[decisionSetup],
	)
	const decisionClock = useCallback(() => {
		const now = decisionSetup?.now
		return now ? () => new Date(now()) : () => new Date()
	}, [decisionSetup])
	/** Remembers an answer in the record of the offer that started this flow. */
	const recordDecisionAnswer = useCallback(
		(answer: 'later' | 'never', endsFlow = true) => {
			answerDecisionFlow(
				decisionRecordRef,
				answer,
				{
					'computer-use': (value) =>
						recordComputerUseOffer(value, decisionOptions(), decisionClock()),
					pick: (value) => recordOffer(value, decisionOptions(), decisionClock()),
				},
				endsFlow,
			)
		},
		[decisionOptions, decisionClock, decisionRecordRef],
	)
	const openDecisionPrompt = useCallback(
		(
			step: DecisionStep,
			draft: SetupDraft,
			hints?: { readonly deployments?: readonly string[] },
			notice?: string,
		) => {
			decisionDraftRef.current = draft
			const spec = decisionPrompt(step, hints)
			textPromptTokenRef.current += 1
			setChoicePicker(null)
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'decision-step',
				decisionStep: step,
				title: spec.title,
				placeholder: spec.placeholder,
				emptyNotice: spec.emptyNotice,
				initialValue: spec.initialValue,
				sessionId: scopeRef.current?.sessionId as SessionId,
				...(spec.mask ? { mask: true } : {}),
				...(spec.allowEmpty ? { allowEmpty: true } : {}),
			})
			if (notice) pushMessage('system', notice)
		},
		[pushMessage, setChoicePicker, setTextPrompt, decisionDraftRef, textPromptTokenRef, scopeRef],
	)
	const openOpenRouterModelStep = useCallback(
		(draft: SetupDraft) => {
			const models = decisionModelsRef.current
			if (!models || models.length === 0) {
				openDecisionPrompt('openrouter-model', draft)
				return
			}
			decisionDraftRef.current = draft
			const { values, options, defaultIndex } = decisionModelOptions(models)
			setSelectedChoice(defaultIndex)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'model',
				title: 'Which OpenRouter decision model?',
				values,
				options,
			})
		},
		[openDecisionPrompt, setChoicePicker, setSelectedChoice, decisionDraftRef, decisionModelsRef],
	)
	const finishDecisionSetup = useCallback(
		async (draft: SetupDraft) => {
			// The flow ends here: a later answer is not this flow's.
			decisionRecordRef.current = 'pick'
			const opts = decisionOptions()
			const subscription = draft.kind === 'subscription'
			const deps: ConnectionTestDeps = {
				readStoredKey: (address) => readBoundDecisionKey(address, opts),
				...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				sessionId: () => decisionSessionId(),
				...decisionSetup?.test,
			}
			let saved: ReturnType<typeof saveConnection>
			let result: Awaited<ReturnType<typeof testDecisionConnection>>
			if (subscription) {
				// The person is told what leaves the machine before the first call, and the connection is
				// tested before anything is saved: a plan that does not answer is never written as connected.
				const connection = draftToConnection(draft)
				if (!connection) return
				if (decisionPrivacyGateRef.current.needed())
					pushMessage('system', decisionPrivacyNote(connection))
				pushMessage('system', 'Connecting your ChatGPT plan and testing it…')
				resetSharedSubscriptionRoutes()
				await warmDecisionConnection(connection, opts.env, deps)
				result = await testDecisionConnection(connection, opts.env, deps)
				if (appLifetime.signal.aborted) return
				if (!result.ok) {
					pushMessage(
						'system',
						`Not connected: ${result.reason}. Quick decisions stay with Namzu's own rules.`,
					)
					return
				}
				try {
					saved = saveConnection(draft, { ...opts, keepRoutes: true })
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not save the decision model.'))
					return
				}
			} else {
				try {
					saved = saveConnection(draft, opts)
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not save the decision model.'))
					return
				}
				pushMessage(
					'system',
					draft.kind === 'local'
						? 'Decision model saved. Loading it and testing the connection…'
						: 'Decision model saved. Testing the connection…',
				)
				result = await testDecisionConnection(saved.connection, opts.env, deps)
				if (appLifetime.signal.aborted) return
			}
			const block = connectionToBlock(saved.connection)
			if (!result.ok && result.unsupportedModel && draft.kind === 'openrouter') {
				// Say so and ask for another; never fall back to a different model quietly.
				pushMessage(
					'system',
					`${draft.model} does not work with Namzu's questions (${result.reason}). Pick another model.`,
				)
				openOpenRouterModelStep(draft)
				return
			}
			for (const line of connectedMessages({
				kind: draft.kind,
				connection: saved.connection,
				result,
				points: block.points,
			})) {
				pushMessage('system', line)
			}
			// The points start now; the decide tool joins the next conversation.
			decisionPointsRef.current = createDecisionPoints({
				model: maybeCreateDecisionModel(block, opts.env, deps),
				provider: block.provider,
				modes: block.points,
			})
			setConnectedDecision(block)
		},
		[
			decisionOptions,
			decisionSetup,
			decisionSessionId,
			pushMessage,
			pushSystem,
			appLifetime,
			openOpenRouterModelStep,
			decisionPointsRef,
			decisionRecordRef,
			decisionPrivacyGateRef,
			setConnectedDecision,
		],
	)
	const handleDecisionAdvance = useCallback(
		(next: DecisionAdvance) => {
			if (next.kind === 'ask') {
				openDecisionPrompt(next.step, next.draft)
			} else if (next.kind === 'retry') {
				openDecisionPrompt(next.step, next.draft, undefined, next.notice)
			} else if (next.kind === 'list-models') {
				decisionDraftRef.current = next.draft
				void fetchDecisionModels({
					...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				}).then((list) => {
					if (appLifetime.signal.aborted) return
					if (list.ok) {
						decisionModelsRef.current = list.models
						openOpenRouterModelStep(next.draft)
					} else {
						decisionModelsRef.current = null
						openDecisionPrompt(
							'openrouter-model',
							next.draft,
							undefined,
							'The decision model list could not be loaded. Type a model name.',
						)
					}
				})
			} else if (next.kind === 'list-deployments') {
				decisionDraftRef.current = null
				const { endpoint, key } = next.draft
				void listAzureDeployments(endpoint as string, key as string, {
					...(decisionSetup?.fetch ? { fetch: decisionSetup.fetch } : {}),
				}).then((names) => {
					if (appLifetime.signal.aborted) return
					if (names.length === 1) void finishDecisionSetup({ ...next.draft, deployment: names[0] })
					else openDecisionPrompt('azure-deployment', next.draft, { deployments: names })
				})
			} else {
				decisionDraftRef.current = null
				void finishDecisionSetup(next.draft)
			}
		},
		[
			appLifetime,
			decisionSetup,
			finishDecisionSetup,
			openDecisionPrompt,
			openOpenRouterModelStep,
			decisionDraftRef,
			decisionModelsRef,
		],
	)
	decisionSubmitRef.current = (step, value) => {
		const draft: SetupDraft = decisionDraftRef.current ?? {
			kind: step.startsWith('http')
				? 'http'
				: step.startsWith('openrouter')
					? 'openrouter'
					: step.startsWith('openai')
						? 'openai'
						: 'azure',
		}
		handleDecisionAdvance(advanceDecisionFlow(draft, step, value))
	}
	const openApiKindPicker = useCallback(() => {
		setSelectedChoice(0)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'kind',
			title: 'What do you want to connect?',
			values: [...DECISION_KIND_VALUES],
			options: DECISION_KIND_OPTIONS,
		})
	}, [setChoicePicker, setSelectedChoice])
	const openWherePicker = useCallback(() => {
		decisionRecordRef.current = 'pick'
		setSelectedChoice(0)
		const choices = decisionWhereChoices(signedInDecisionSubscriptions(detectedRef.current))
		const why = noDecisionSubscriptionReason(detectedRef.current)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'where',
			title: why ? `${DECISION_WHERE_TITLE}\n${why}` : DECISION_WHERE_TITLE,
			values: [...choices.values],
			options: choices.options,
		})
	}, [setChoicePicker, setSelectedChoice, decisionRecordRef, detectedRef])
	const openLocalList = useCallback(
		(choices: LocalChoices) => {
			decisionLocalRef.current = choices
			setSelectedChoice(choices.defaultIndex)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'local',
				title: DECISION_LOCAL_TITLE,
				notice: choices.notice,
				values: [...choices.values],
				options: choices.options,
			})
		},
		[setChoicePicker, setSelectedChoice, decisionLocalRef],
	)
	const startLocalSetup = useCallback(async () => {
		pushMessage('system', 'Looking for a model server on this computer…')
		const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
		const servers = await discoverLocalServers(fetchImpl ? { fetch: fetchImpl } : {})
		const facts = await detectMachine({
			...(decisionSetup?.local?.run ? { run: decisionSetup.local.run } : {}),
			dataDir: machineDataDir(decisionOptions()),
			...decisionSetup?.local?.machine,
		})
		if (appLifetime.signal.aborted) return
		const choices = buildLocalChoices({ servers, machine: machineProfile(servers, facts) })
		pushMessage('system', `This computer: ${describeMachine(facts) || 'nothing could be read'}.`)
		pushMessage('system', choices.explain)
		openLocalList(choices)
	}, [appLifetime, decisionSetup, decisionOptions, openLocalList, pushMessage])
	const runLocalPull = useCallback(
		async (candidate: Extract<LocalCandidate, { kind: 'pull' }>) => {
			const report = createPullReporter(candidate.tag)
			pushMessage('system', `Asking Ollama to download ${candidate.tag}…`)
			const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
			const result = await pullOllamaModel(candidate.server.url, candidate.tag, {
				...(fetchImpl ? { fetch: fetchImpl } : {}),
				signal: appLifetime.signal,
				onProgress: (progress) => {
					const line = report(progress)
					if (line) pushMessage('system', line)
				},
			})
			if (appLifetime.signal.aborted) return
			if (!result.ok) {
				pushSystem('error', `The download failed: ${result.reason}. Nothing was saved.`)
				return
			}
			pushMessage('system', `${candidate.tag} is downloaded.`)
			void finishDecisionSetup({
				kind: 'local',
				url: candidate.server.url,
				model: candidate.tag,
			})
		},
		[appLifetime, decisionSetup, finishDecisionSetup, pushMessage, pushSystem],
	)
	/** What the engine says about this computer, in the shape a setup recipe reads. */
	const readSetupView = useCallback(async (): Promise<SetupReadView> => {
		const opts = decisionOptions()
		const fetchImpl = decisionSetup?.local?.fetch ?? decisionSetup?.fetch
		const servers = await discoverLocalServers(fetchImpl ? { fetch: fetchImpl } : {})
		const facts = await detectMachine({
			...(decisionSetup?.local?.run ? { run: decisionSetup.local.run } : {}),
			dataDir: machineDataDir(opts),
			...decisionSetup?.local?.machine,
		})
		// Loaded here: the first screen has no use for it.
		const { localView } = await import('../commands/desktop-host-decision.js')
		return setupReadView(opts, localView(servers, facts))
	}, [decisionSetup, decisionOptions])
	/** One watch per window: the job's conversation, the model it waits for, and when it began. */
	const setupWatchRef = useRef<SetupWatch | null>(null)
	/** The finished watch whose model is waiting for the person's "Use it". */
	const setupFoundRef = useRef<SetupWatch | null>(null)
	const turnStateRef = useRef(state)
	turnStateRef.current = state
	/**
	 * "Set it up for me": a new conversation, titled, that is ask-first whatever the default is (and
	 * adds no allowlist rule), whose first message is the recipe's prepared text with this computer's
	 * facts. Namzu then watches the engine's own read, never the agent's reply, until the model shows
	 * up on a local server, connects it, tests it and says one line.
	 */
	const startSetupChat = useCallback(async () => {
		const opts = decisionOptions()
		const view = await readSetupView()
		if (appLifetime.signal.aborted) return
		const recipe = setupRecipeFor(view, { declined: declinedLocalModel(opts) })
		const start = recipe ? buildSetupStart(recipe, view, { env: opts.env }) : undefined
		if (!recipe || !start) {
			// Nothing to hand over (a server was found meanwhile): the usual check goes on.
			void startLocalSetup()
			return
		}
		const target = await openSetupConversation(start, {
			startFresh: () => startFreshConversation(true),
			aborted: () => appLifetime.signal.aborted,
			setMode: (mode) => commitPermissionMode(mode, false),
			sessionId: () => scopeRef.current?.sessionId,
			setTitle: async (id, title) => {
				const sessions = sessionsRef.current
				if (sessions) await setTitle(sessions, id, title)
			},
			say: (text) => pushMessage('system', text),
			queue: (text) => replaceQueued([{ kind: 'human', text }]),
		})
		setupWatchRef.current?.stop()
		const sessionId = target
		if (!sessionId) return
		const checkDeps = {
			read: readSetupView,
			connect: (url: string, model: string) => {
				saveConnection({ kind: 'local', url, model }, decisionOptions())
			},
			test: async () => {
				const saved = readConnection(decisionOptions())
				if (!saved) return { ok: false, uncalibrated: false, text: 'Not connected.' }
				const loaded = await warmDecisionConnection(saved, opts.env, decisionSetup?.test)
				if (!loaded)
					return {
						ok: false,
						uncalibrated: false,
						text: 'Not connected: the model did not load. Check that its server is running.',
					}
				const result = await testDecisionConnection(saved, opts.env, decisionSetup?.test)
				return {
					ok: result.ok,
					uncalibrated: result.ok && result.uncalibrated === true,
					text: result.ok ? `Connected · ${result.ms} ms` : `Not connected: ${result.reason}`,
				}
			},
		}
		const watch = watchSetup({
			recipe,
			modelId: start.model.id,
			check: checkDeps,
			sessionId,
			currentSessionId: () => scopeRef.current?.sessionId,
			idle: () => turnStateRef.current === 'idle',
			now: decisionSetup?.now ?? Date.now,
			say: (text) => pushMessage('system', text),
			onFound: (text) => {
				// The person connected something else meanwhile: nothing is replaced without a yes.
				setupFoundRef.current = watch
				pushMessage('system', text)
				setSelectedChoice(0)
				setChoicePicker({
					kind: 'decision-setup',
					step: 'use-found',
					title: text,
					values: ['yes', 'no'],
					options: [
						{ label: 'Use it', description: 'Connect it as the decision model, then test it.' },
						{ label: 'Not now', description: 'Keep what is connected.' },
					],
				})
			},
			onEnd: () => {
				if (setupWatchRef.current === watch) setupWatchRef.current = null
			},
			signal: appLifetime.signal,
		})
		setupWatchRef.current = watch
	}, [
		appLifetime,
		decisionSetup,
		decisionOptions,
		readSetupView,
		startFreshConversation,
		commitPermissionMode,
		replaceQueued,
		pushMessage,
		startLocalSetup,
		setChoicePicker,
		setSelectedChoice,
		scopeRef,
		sessionsRef,
	])
	decisionChooseRef.current = (value, step) => {
		if (step === 'use-found') {
			const found = setupFoundRef.current
			setupFoundRef.current = null
			if (value === 'yes') void found?.useFound()
			return
		}
		if (step === 'cu-offer') {
			const offered = decisionOfferRouteRef.current
			decisionOfferRouteRef.current = null
			if (value === 'yes' && offered) {
				decisionRecordRef.current = 'pick'
				// Said yes on the line just shown: this attempt does not repeat it.
				decisionPrivacyGateRef.current.said()
				void finishDecisionSetup({ kind: 'subscription', route: offered })
				return
			}
			if (value === 'computer') {
				decisionRecordRef.current = 'computer-use'
				void startLocalSetup()
				return
			}
			if (value === 'setup') {
				// Said yes to the job, so it is not asked again at once; a connected model ends the offer for
				// good. "Don't ask again" is never written from here.
				decisionRecordRef.current = 'computer-use'
				try {
					recordDecisionAnswer('later')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
				void startSetupChat()
				return
			}
			if (value === 'yes') {
				decisionRecordRef.current = 'computer-use'
				void startLocalSetup()
				return
			}
			try {
				recordDecisionAnswer(value === 'never' ? 'never' : 'later')
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
			}
			return
		}
		if (step === 'offer') {
			decisionRecordRef.current = 'pick'
			const offered = decisionOfferRouteRef.current
			decisionOfferRouteRef.current = null
			if (value === 'yes' && offered) {
				decisionPrivacyGateRef.current.said()
				void finishDecisionSetup({ kind: 'subscription', route: offered })
				return
			}
			if (value === 'computer') {
				void startLocalSetup()
				return
			}
			if (value === 'yes') {
				openWherePicker()
				return
			}
			try {
				recordOffer(value === 'never' ? 'never' : 'later', decisionOptions(), decisionClock())
			} catch (error) {
				pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
			}
			return
		}
		if (step === 'where') {
			const route = subscriptionFromValue(value)
			if (route) void finishDecisionSetup({ kind: 'subscription', route })
			else if (value === 'api') openApiKindPicker()
			else if (value === 'computer') void startLocalSetup()
			else {
				try {
					recordDecisionAnswer('never')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
				pushMessage('system', DECISION_OFF_NOTICE)
			}
			return
		}
		if (step === 'local') {
			const candidate = decisionLocalRef.current?.candidates[Number(value)]
			if (!candidate) return
			if (candidate.kind === 'use') {
				void finishDecisionSetup({
					kind: 'local',
					url: candidate.server.url,
					model: candidate.model,
				})
			} else if (candidate.kind === 'pull') {
				decisionPullRef.current = candidate
				const ask = pullConfirm(candidate)
				setSelectedChoice(0)
				setChoicePicker({
					kind: 'decision-setup',
					step: 'pull',
					title: ask.title,
					notice: ask.notice,
					values: [...DECISION_PULL_VALUES],
					options: ask.options,
				})
			} else if (candidate.kind === 'command') {
				decisionRecordRef.current = 'pick'
				pushMessage('system', commandNotice(candidate))
			} else if (candidate.kind === 'api') {
				openApiKindPicker()
			} else {
				try {
					recordDecisionAnswer('later')
				} catch (error) {
					pushSystem('error', explainFailure(error, 'Could not remember that answer.'))
				}
			}
			return
		}
		if (step === 'pull') {
			const candidate = decisionPullRef.current
			decisionPullRef.current = null
			if (value === 'yes' && candidate) void runLocalPull(candidate)
			else if (decisionLocalRef.current) openLocalList(decisionLocalRef.current)
			return
		}
		if (step === 'model') {
			const draft = decisionDraftRef.current
			decisionDraftRef.current = null
			if (draft && isValidDecisionModelId(value))
				void finishDecisionSetup({ ...draft, model: value })
			return
		}
		if (value === 'openai') {
			const opts = decisionOptions()
			const found = findOpenAiKey(opts.env, opts.home)
			if (found) pushMessage('system', keyReuseNotice(found))
			handleDecisionAdvance(startKeyedService(found))
			return
		}
		if (value === 'openrouter') {
			const opts = decisionOptions()
			const found = findOpenRouterKey(opts.env, opts.home)
			if (found) pushMessage('system', openRouterKeyNotice(found))
			handleDecisionAdvance(startOpenRouter(found))
			return
		}
		openDecisionPrompt(value === 'http' ? 'http-url' : 'azure-paste', {
			kind: value === 'http' ? 'http' : 'azure',
		})
	}
	// After a model pick has settled (the effort menu closed, the session ready), offer once.
	// `decision: true` with nothing connected opens the connect flow once at start instead.
	useEffect(() => {
		if (!decisionSetup) return
		if (phase !== 'ready' || choicePicker !== null || textPrompt !== null || permission !== null)
			return
		// A card waiting for the message box comes first, as one on screen does.
		if (cardsHeld) return
		const opts = decisionOptions()
		const offerPick = decisionOfferPendingRef.current
		const atStart = !decisionStartCheckedRef.current
		if (!offerPick && !atStart) return
		decisionOfferPendingRef.current = false
		decisionStartCheckedRef.current = true
		if (opts.env.NAMZU_NO_DECISION === '1') return
		const setting = readUserDecisionSetting(opts)
		if (setting === 'shorthand' && ctx.decision === undefined && atStart) {
			// The same answers as the offer after a pick: "never" and a "not now" of the last day hold.
			const now = decisionSetup.now ?? Date.now
			if (
				!shouldOfferDecisionSetup({
					record: readOffer(opts),
					setting: 'absent',
					env: opts.env,
					now: now(),
				})
			)
				return
			openWherePicker()
			return
		}
		if (!offerPick) return
		const now = decisionSetup.now ?? Date.now
		if (
			!shouldOfferDecisionSetup({
				record: readOffer(opts),
				setting,
				env: opts.env,
				now: now(),
			})
		)
			return
		decisionRecordRef.current = 'pick'
		const plan = planDecisionRoute({
			saved: false,
			signedIn: signedInDecisionSubscriptions(detectedRef.current),
			activeProviderId: session?.providerId,
			hasOpenRouterKey: false,
			localServerFound: false,
		})
		if (plan.kind === 'subscription') {
			// The plan the chat already runs on sees the text anyway: connect it, memory only recording.
			if (connectsWithoutAsking(plan)) {
				void finishDecisionSetup({ kind: 'subscription', route: plan.route })
				return
			}
			decisionOfferRouteRef.current = plan.route
			const wording = subscriptionOfferWording(plan.route)
			pushMessage('system', wording.privacy)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'offer',
				title: wording.title,
				notice: wording.notice,
				values: [...SUBSCRIPTION_OFFER_VALUES],
				options: SUBSCRIPTION_OFFER_OPTIONS,
			})
			return
		}
		setSelectedChoice(0)
		setChoicePicker({
			kind: 'decision-setup',
			step: 'offer',
			title: DECISION_OFFER_TITLE,
			values: [...DECISION_OFFER_VALUES],
			options: DECISION_OFFER_OPTIONS,
		})
	}, [
		decisionSetup,
		decisionOptions,
		phase,
		choicePicker,
		textPrompt,
		permission,
		cardsHeld,
		ctx.decision,
		session,
		finishDecisionSetup,
		pushMessage,
		openWherePicker,
		setChoicePicker,
		setSelectedChoice,
		decisionOfferPendingRef,
		decisionOfferRouteRef,
		decisionStartCheckedRef,
		detectedRef,
		decisionRecordRef,
	])

	// The first computer-use step of a session with no decision model connected: offer, once, to check
	// this computer and set up a small helper model. It waits for the turn to end, so computer use
	// itself is never held up, and has its own record (see `shouldOfferComputerUseDecision`).
	useEffect(() => {
		if (!decisionSetup || !cuOfferPendingRef.current) return
		// After the turn: the offer never lands in the middle of a reply.
		if (state !== 'idle') return
		if (phase !== 'ready' || choicePicker !== null || textPrompt !== null || permission !== null)
			return
		if (cardsHeld) return
		cuOfferPendingRef.current = false
		cuOfferMadeRef.current = true
		const opts = decisionOptions()
		if (ctx.decision !== undefined || connectedDecision !== null) return
		const setting = readUserDecisionSetting(opts)
		const now = decisionSetup.now ?? Date.now
		if (
			!shouldOfferComputerUseDecision({
				record: readComputerUseOffer(opts),
				// `decision: true` with nothing connected counts as not connected.
				setting: setting === 'shorthand' ? 'absent' : setting,
				env: opts.env,
				now: now(),
				enabled: ctx.readComputerUseOfferLocalDecision?.() !== false,
			})
		)
			return
		// One setup prompt per session: the fast-model suggestion, if shown, took it.
		if (!claimSetupPrompt(scopeRef.current?.sessionId, 'decision-offer')) return
		const plan = planDecisionRoute({
			saved: false,
			signedIn: signedInDecisionSubscriptions(detectedRef.current),
			activeProviderId: session?.providerId,
			hasOpenRouterKey: false,
			localServerFound: false,
		})
		if (plan.kind === 'subscription') {
			// A subscription that works needs no machine check and no download.
			if (connectsWithoutAsking(plan)) {
				void finishDecisionSetup({ kind: 'subscription', route: plan.route })
				return
			}
			decisionOfferRouteRef.current = plan.route
			decisionRecordRef.current = 'computer-use'
			const wording = subscriptionOfferWording(plan.route)
			pushMessage('system', wording.privacy)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'cu-offer',
				title: wording.title,
				notice: wording.notice,
				values: [...SUBSCRIPTION_OFFER_VALUES],
				options: SUBSCRIPTION_OFFER_OPTIONS,
			})
			return
		}
		pushMessage('system', COMPUTER_USE_OFFER_NOTICE)
		decisionRecordRef.current = 'computer-use'
		// "Set it up for me" is one of the choices only when the recipe offers it for this computer.
		void (async () => {
			let setup = false
			try {
				const view = await readSetupView()
				setup = setupRecipeFor(view, { declined: declinedLocalModel(opts) }) !== undefined
			} catch {
				// Without the read the offer is made with its usual choices.
			}
			if (appLifetime.signal.aborted) return
			const choices = computerUseOfferChoices(setup)
			setSelectedChoice(0)
			setChoicePicker({
				kind: 'decision-setup',
				step: 'cu-offer',
				title: COMPUTER_USE_OFFER_TITLE,
				values: choices.values,
				options: choices.options,
			})
		})()
	}, [
		appLifetime,
		readSetupView,
		decisionSetup,
		decisionOptions,
		phase,
		choicePicker,
		textPrompt,
		permission,
		cardsHeld,
		ctx.decision,
		ctx.readComputerUseOfferLocalDecision,
		connectedDecision,
		session,
		finishDecisionSetup,
		state,
		pushMessage,
		setChoicePicker,
		setSelectedChoice,
		cuOfferMadeRef,
		cuOfferPendingRef,
		detectedRef,
		scopeRef,
		decisionRecordRef,
		decisionOfferRouteRef,
	])

	return { recordDecisionAnswer }
}
