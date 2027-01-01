/** What starts by itself at the end of a reply: the next waiting message, a goal round, a model picked meanwhile. */

import { useEffect } from 'react'

import { type RoundGateFacts, admissionBlocked } from '../rounds/gates.js'
import { admitGoalRound } from '../rounds/goal-admission.js'
import { isWaitingShellLine } from '../rounds/types.js'
import { schedulePaths } from '../schedule/paths.js'
import type { AppScope } from './app-scope.js'
import { plural } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import {
	deliveryLevel,
	sourceConversationBinding,
	sourceDeliveryLine,
	sourceDeliveryReadError,
} from './schedule/source-deliveries.js'
import { SYSTEM_ROW_GLYPH, systemRowStyle } from './system-rows.js'
import type { TriggerId } from './triggers/registry.js'

/** What App hands over, by the names it has there. */
type PollSourceDeliveriesScope = Pick<
	AppScope,
	| 'appLifetime'
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryViewRef'
	| 'sourceDeliveryPollRef'
	| 'sourceDeliveryIssueRef'
	| 'conversationMaterializedRef'
	| 'conversationGenRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'raiseWarningRef'
>

export function pollSourceDeliveriesIn(app: PollSourceDeliveriesScope) {
	const { appLifetime, sessionsRef, scopeRef, sourceDeliveryViewRef, sourceDeliveryPollRef } = app
	const { sourceDeliveryIssueRef, conversationMaterializedRef, conversationGenRef } = app
	const { pushMessage, pushSystem, raiseWarningRef } = app

	if (appLifetime.signal.aborted) return
	const sessions = sessionsRef.current
	const scope = scopeRef.current
	const source = sourceConversationBinding(sessions, scope, conversationMaterializedRef.current)
	if (!sessions?.root || !source) return
	const generation = conversationGenRef.current
	void sourceDeliveryViewRef.current
		?.poll(schedulePaths(sessions.root), source, generation)
		.then((deliveries) => {
			if (
				appLifetime.signal.aborted ||
				conversationGenRef.current !== generation ||
				sessionsRef.current !== sessions ||
				!conversationMaterializedRef.current ||
				scopeRef.current?.sessionId !== source.sessionId ||
				scopeRef.current?.projectId !== source.projectId ||
				scopeRef.current?.tenantId !== source.tenantId
			)
				return
			sourceDeliveryIssueRef.current = null
			for (const delivery of deliveries)
				pushMessage(
					'system',
					sourceDeliveryLine(delivery),
					false,
					SYSTEM_ROW_GLYPH,
					undefined,
					systemRowStyle(deliveryLevel(delivery.status)).color,
					undefined,
					undefined,
					true,
				)
			// A startup inbox may have more than one page. Yield to Ink between
			// bounded batches, then continue without waiting for the timer.
			if (deliveries.length > 0 && sourceDeliveryViewRef.current?.hasMore)
				setImmediate(() => sourceDeliveryPollRef.current())
		})
		.catch((error) => {
			if (
				appLifetime.signal.aborted ||
				conversationGenRef.current !== generation ||
				sessionsRef.current !== sessions ||
				!conversationMaterializedRef.current ||
				scopeRef.current?.sessionId !== source.sessionId ||
				scopeRef.current?.projectId !== source.projectId ||
				scopeRef.current?.tenantId !== source.tenantId
			)
				return
			const key = JSON.stringify([generation, source])
			if (sourceDeliveryIssueRef.current === key) return
			sourceDeliveryIssueRef.current = key
			const line = sourceDeliveryReadError(error)
			pushSystem('warning', line)
			raiseWarningRef.current('Sources', line)
		})
}

/** What App hands over, by the names it has there. */
type RoundsScope = Pick<
	AppScope,
	| 'goalHold'
	| 'state'
	| 'phase'
	| 'session'
	| 'shellRunRef'
	| 'shellFromRef'
	| 'shellRunning'
	| 'roundQueueRef'
	| 'queued'
	| 'queuePause'
	| 'queueSettleVersion'
	| 'enqueueQueued'
	| 'dequeueQueued'
	| 'compactingRef'
	| 'copyPicker'
	| 'copyPickerRef'
	| 'choicePicker'
	| 'choicePickerRef'
	| 'setSelectedChoice'
	| 'resumeOpeningRef'
	| 'queuedBehindCommandRef'
	| 'setChoicePicker'
	| 'textPrompt'
	| 'textPromptRef'
	| 'cardsHeld'
	| 'cardGate'
	| 'queuedUntypedRef'
	| 'abortRef'
	| 'modelSwitchVersion'
	| 'deferredModelRef'
	| 'reviewsComposingRef'
	| 'modelSwitchPending'
	| 'permissionResolveRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'questionDialog'
	| 'questionDialogRef'
	| 'conversationMaterializedRef'
	| 'leavingRef'
	| 'goalActivation'
	| 'goalDriveInFlightRef'
	| 'goalDriveVersion'
	| 'setGoalStatus'
	| 'pendingGoalResumeRef'
	| 'runningWorkHoldRef'
	| 'runningWorkHeldRef'
	| 'goalWaitsForWork'
	| 'setGoalWaitsForWork'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'resumeSettlingRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'conversationMutation'
	| 'exportingRef'
	| 'goalCommandInFlightRef'
	| 'toolChangesRef'
	| 'resumeWaitingRef'
	| 'pushMessage'
	| 'runTurn'
	| 'selectModelIntent'
	| 'modelCommandRef'
	| 'handleSubmit'
>

export function useRounds(app: RoundsScope) {
	const { goalHold, state, phase, session, shellRunRef, shellFromRef, shellRunning } = app
	const { roundQueueRef, queued, queuePause, queueSettleVersion, enqueueQueued } = app
	const { dequeueQueued, compactingRef, copyPicker, copyPickerRef, choicePicker } = app
	const { choicePickerRef, setSelectedChoice, resumeOpeningRef, queuedBehindCommandRef } = app
	const { setChoicePicker, textPrompt, textPromptRef, cardsHeld, cardGate } = app
	const { queuedUntypedRef, abortRef, modelSwitchVersion, deferredModelRef } = app
	const { reviewsComposingRef, modelSwitchPending, permissionResolveRef, sessionsRef } = app
	const { scopeRef, questionDialog, questionDialogRef, conversationMaterializedRef } = app
	const { leavingRef, goalActivation, goalDriveInFlightRef, goalDriveVersion } = app
	const { setGoalStatus, pendingGoalResumeRef, runningWorkHoldRef, runningWorkHeldRef } = app
	const { goalWaitsForWork, setGoalWaitsForWork, wakeGoalDriver, persistenceTailRef } = app
	const { conversationGenRef, resumeSettlingRef, hasUnsettledTurn, conversationMutationRef } = app
	const { conversationMutation, exportingRef, goalCommandInFlightRef, toolChangesRef } = app
	const { resumeWaitingRef, pushMessage, runTurn, selectModelIntent, modelCommandRef } = app
	const { handleSubmit } = app

	/**
	 * What the four automatic starters (queue pump, goal driver, peer mail, wake
	 * notice) check before they may start a turn, read at this instant. The rules
	 * that combine them live in `rounds/gates.ts`.
	 */
	const roundGateFacts = (): RoundGateFacts => ({
		idle: state === 'idle',
		ready: phase === 'ready',
		hasProvider: session?.hasProvider === true,
		turnRunning: Boolean(abortRef.current),
		unsettledTurn: hasUnsettledTurn() || resumeSettlingRef.current !== null,
		pendingModelSwitch: modelSwitchPending(),
		conversationMutation:
			Boolean(conversationMutationRef.current) ||
			leavingRef.current ||
			resumeOpeningRef.current ||
			toolChangesRef.current > 0 ||
			resumeWaitingRef.current > 0 ||
			reviewsComposingRef.current > 0,
		exporting: Boolean(exportingRef.current),
		compacting: Boolean(compactingRef.current),
		textPrompt: Boolean(textPromptRef.current),
		// A card waits for its answer the same way: nothing starts behind it.
		choicePicker:
			Boolean(choicePickerRef.current) ||
			questionDialogRef.current !== null ||
			permissionResolveRef.current !== null ||
			cardGate.holding,
		copyPicker: Boolean(copyPickerRef.current),
		goalCommandInFlight: Boolean(goalCommandInFlightRef.current),
		goalAdmissionInFlight: Boolean(goalDriveInFlightRef.current),
		queueLength: roundQueueRef.current.items().length,
		queuePaused: roundQueueRef.current.pause() !== null,
		noticeQueued: roundQueueRef.current.items().some((prompt) => prompt.kind === 'notice'),
		runningWork: runningWorkHeldRef.current,
		shellAhead:
			shellRunRef.current !== null &&
			(shellFromRef.current?.queued === true ||
				isWaitingShellLine(roundQueueRef.current.items()[0])),
	})

	/**
	 * Whether the goal round should still wait for running agents and jobs, read
	 * fresh from the session. Only a goal round that wants to start calls this, so
	 * the ten minutes count from the moment a round is first held, and the line
	 * that says the wait ran out is only ever printed for a goal.
	 */
	const readRunningWork = (): boolean => {
		const read = session?.outstandingWork
		if (!read) return false
		let held = false
		try {
			const out = runningWorkHoldRef.current.look(read(), (goalHold?.now ?? Date.now)())
			held = out.holding
			if (out.justReleased)
				pushMessage(
					'system',
					`The goal continues although ${plural(out.running.length, 'agent or job')} still ${out.running.length === 1 ? 'runs' : 'run'}: it waited ten minutes. The model sees what is still going.`,
				)
		} catch {
			// Work that cannot be read never holds a goal.
		}
		runningWorkHeldRef.current = held
		return held
	}

	// Only while a goal round is held for running work: wake the goal driver when
	// the last piece ends or the wait runs out. A job or workflow run that ends
	// tells the session at once (`onWorkEnd`); running agents offer no end event,
	// so a one-second look stays as the fallback for them and for the bound.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the look reads the live session through refs; only a new session or a change of waiting restarts it.
	useEffect(() => {
		if (!goalWaitsForWork || !session?.outstandingWork) return
		const look = () => {
			const sessionId = scopeRef.current?.sessionId
			if (!sessionId || !goalActivation.get(sessionId)) {
				// The goal went away while it waited: nothing is waiting any more.
				runningWorkHoldRef.current.reset()
				runningWorkHeldRef.current = false
				wakeGoalDriver()
				return
			}
			const before = runningWorkHeldRef.current
			if (readRunningWork() !== before) wakeGoalDriver()
		}
		const every =
			goalHold?.every ??
			((fn: () => void, ms: number) => {
				const timer = setInterval(fn, ms)
				return () => clearInterval(timer)
			})
		const stopLooking = every(look, 1_000)
		const stopListening = session.onWorkEnd?.(look)
		return () => {
			stopLooking()
			stopListening?.()
		}
	}, [session, goalWaitsForWork, wakeGoalDriver])

	// Keep the footer on the same durable goal record the driver mutates. A ref
	// alone cannot repaint React, so every goal mutation bumps goalDriveVersion;
	// generation/session checks stop a late disk read labelling a resumed chat.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		void goalDriveVersion
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		if (!sessions?.goals || !scope) {
			setGoalStatus(null)
			return
		}
		const generation = conversationGenRef.current
		const sessionId = scope.sessionId
		let disposed = false
		void sessions.goals
			.getGoal(sessionId, sessions.tenantId)
			.then((goal) => {
				if (
					disposed ||
					conversationGenRef.current !== generation ||
					scopeRef.current?.sessionId !== sessionId
				) {
					return
				}
				setGoalStatus(goal)
				if (
					pendingGoalResumeRef.current === sessionId &&
					phase === 'ready' &&
					!choicePickerRef.current
				) {
					pendingGoalResumeRef.current = null
					if (goal && (goal.phase === 'active' || goal.phase === 'paused')) {
						setSelectedChoice(0)
						setChoicePicker({
							kind: 'resume-goal',
							title: 'Continue the saved goal?',
							notice: goal.objective,
							sessionId,
							values: ['resume', 'later'],
							options: [
								{
									label: 'Resume goal',
									description: 'Continue automatic work toward this objective.',
								},
								{
									label: 'Not now',
									description: 'Keep automatic work stopped; resume later with /goal resume.',
								},
							],
						})
					}
				}
			})
			.catch(() => {
				if (!disposed && conversationGenRef.current === generation) setGoalStatus(null)
			})
		return () => {
			disposed = true
		}
	}, [goalDriveVersion, phase, session, setChoicePicker])

	// Admit automatic work only at a whole-App durable boundary. This effect
	// reserves; it never starts a turn itself. The one queue pump below remains
	// the sole starter, which is what keeps a human prompt that arrives during
	// admission ahead of the resulting goal round.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		void goalDriveVersion
		// The ref is the synchronous gate; this state read is the wake-up edge.
		// A failed fork/edit can close its mutation boundary while the screen stays
		// idle, so no other dependency would necessarily re-run this driver.
		void conversationMutation
		if (admissionBlocked('goal', { ...roundGateFacts(), runningWork: false }) !== null) return
		const durableSessions = sessionsRef.current
		const scope = scopeRef.current
		if (!durableSessions || !scope || !conversationMaterializedRef.current) return
		const generation = conversationGenRef.current
		const sessionId = scope.sessionId
		const armed = goalActivation.get(sessionId)
		if (!armed) {
			runningWorkHoldRef.current.reset()
			runningWorkHeldRef.current = false
			setGoalWaitsForWork(false)
			return
		}
		// A goal round wants to start: wait for running work, at most ten minutes.
		const waiting = readRunningWork()
		setGoalWaitsForWork(waiting)
		if (waiting) return

		goalDriveInFlightRef.current = true
		void (async () => {
			try {
				const admission = await admitGoalRound<TriggerId>({
					goals: durableSessions.goals,
					tenantId: durableSessions.tenantId,
					sessionId,
					generation,
					activation: goalActivation,
					armed,
					persistenceTail: () => persistenceTailRef.current,
					boundaryChanged: () =>
						conversationGenRef.current !== generation ||
						scopeRef.current?.sessionId !== sessionId ||
						state !== 'idle' ||
						Boolean(abortRef.current) ||
						hasUnsettledTurn(generation) ||
						modelSwitchPending() ||
						Boolean(conversationMutationRef.current) ||
						Boolean(exportingRef.current) ||
						compactingRef.current ||
						Boolean(textPromptRef.current) ||
						Boolean(choicePickerRef.current) ||
						Boolean(copyPickerRef.current) ||
						Boolean(goalCommandInFlightRef.current) ||
						roundQueueRef.current.items().length > 0,
					revokedMeanwhile: () =>
						conversationGenRef.current !== generation ||
						scopeRef.current?.sessionId !== sessionId ||
						modelSwitchPending() ||
						Boolean(conversationMutationRef.current) ||
						Boolean(goalCommandInFlightRef.current),
					explainFailure: (error) => explainFailure(error, 'Automatic goal continuation stopped.'),
				})
				if (admission.kind === 'admitted') enqueueQueued(admission.round)
				else if (admission.kind !== 'none') pushMessage('system', admission.message)
			} finally {
				goalDriveInFlightRef.current = false
				wakeGoalDriver()
			}
		})()
	}, [
		shellRunning,
		enqueueQueued,
		goalActivation,
		goalDriveVersion,
		modelSwitchVersion,
		hasUnsettledTurn,
		phase,
		pushMessage,
		conversationMutation,
		session,
		state,
		textPrompt,
		choicePicker,
		questionDialog,
		cardsHeld,
		copyPicker,
		wakeGoalDriver,
	])

	// Apply a model picked mid-reply as soon as nothing holds the conversation.
	// Declared before the queue pump below on purpose: it reserves the switch
	// (`pendingModelSwitchRef`) synchronously, which is what keeps the next
	// queued prompt from starting on the old session.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		const deferred = deferredModelRef.current
		if (!deferred) return
		// The queue is deliberately not a reason to wait: those prompts are meant
		// to run on the model the operator just chose.
		const facts = { ...roundGateFacts(), queueLength: 0, queuePaused: false }
		if (admissionBlocked('peer', facts) !== null) return
		deferredModelRef.current = null
		void selectModelIntent(deferred.query, {
			atBoundary: true,
			quiet: deferred.quiet,
			hooksAsked: deferred.hooked === true,
			...(deferred.beforeFailure ? { beforeFailure: true } : {}),
			...(deferred.keep ? { keep: deferred.keep } : {}),
		})
	}, [
		shellRunning,
		state,
		phase,
		queued,
		queueSettleVersion,
		modelSwitchVersion,
		textPrompt,
		choicePicker,
		questionDialog,
		cardsHeld,
		copyPicker,
		hasUnsettledTurn,
		selectModelIntent,
	])

	// Drain the queue: when a turn settles (idle) and nothing is running,
	// send the next queued message automatically.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the list predates linting of .tsx files; changing it changes when this runs, so it is left as written.
	useEffect(() => {
		if (admissionBlocked('queue', roundGateFacts()) !== null) return
		// Read and remove from the synchronous source of truth. `queued` is the
		// render snapshot that scheduled this effect; a later input may already
		// have appended to the ref, and replacing from that old snapshot would
		// erase it.
		const next = dequeueQueued()
		if (next === undefined) return
		// A command that waited for the reply runs as a command, not as a message.
		// The queue is empty of it and the screen is idle, so it takes the same
		// submit path it would have taken had it been typed now.
		if (next.kind === 'human' && next.command) {
			// What was queued behind the command waits aside while it starts: the
			// commands that refuse to run over a queued message (restoring or
			// exporting a conversation, forking to a worktree) would otherwise
			// refuse themselves because of the very messages meant to follow them.
			// Whatever the command queues for itself goes ahead of those.
			const behind = roundQueueRef.current.items()
			roundQueueRef.current.replace([])
			queuedBehindCommandRef.current = behind
			modelCommandRef.current = next.byModel === true
			queuedUntypedRef.current = next.notTyped ?? []
			try {
				handleSubmit(next.text, undefined, 'submit', {
					source: 'queued-command',
				})
			} finally {
				modelCommandRef.current = false
				queuedUntypedRef.current = []
				roundQueueRef.current.replace([...roundQueueRef.current.items(), ...behind])
				queuedBehindCommandRef.current = null
			}
			return
		}
		void runTurn(next)
	}, [
		shellRunning,
		state,
		phase,
		queued,
		queueSettleVersion,
		modelSwitchVersion,
		queuePause,
		textPrompt,
		choicePicker,
		questionDialog,
		cardsHeld,
		copyPicker,
		dequeueQueued,
		handleSubmit,
		hasUnsettledTurn,
		runTurn,
	])

	return { roundGateFacts }
}
