/** What happens while nobody types: the recap, the suggested prompt and the compaction of a conversation left alone. */

import { type SessionId, type TurnId, generateTurnId } from '@namzu/sdk'
import { useCallback, useEffect, useRef, useState } from 'react'

import { IDLE_COMPACTION_NOTICE } from '../integrations/compaction/idle-compaction.js'
import { IdleNotifier } from '../integrations/notifications/idle.js'
import { generatePromptSuggestion } from '../integrations/sessions/prompt-suggestion.js'
import { generateRecap } from '../integrations/sessions/recap.js'
import { isWorkflowRunAgent } from '../integrations/workflows/view.js'
import type { AppScope } from './app-scope.js'
import { AwayRecap } from './away-recap.js'
import { awayBackgroundNote, finishedSince, totalRunning } from './background-eviction.js'
import { compactedByService, keepRecentRows } from './compact-transcript.js'
import { idleMinTokens } from './context-usage.js'
import { recapWaitMs } from './recap-setting.js'
import { recapRows, recapTurns } from './recap-turns.js'
import { terminalFocus } from './terminal-focus.js'
import { useIdleCompaction } from './use-idle-compaction.js'

/** What App hands over, by the names it has there. */
type IdleWorkScope = Pick<
	AppScope,
	| 'ctx'
	| 'fullscreenOn'
	| 'messages'
	| 'setMessages'
	| 'readingScreen'
	| 'modelHistoryRef'
	| 'state'
	| 'phase'
	| 'session'
	| 'permission'
	| 'setCompactionTally'
	| 'backgroundJobs'
	| 'usage'
	| 'roundQueueRef'
	| 'compactingRef'
	| 'setCompacting'
	| 'choicePicker'
	| 'textPrompt'
	| 'composerHasDraft'
	| 'cardsHeld'
	| 'subagents'
	| 'subagentsRef'
	| 'runningBackgroundNow'
	| 'nextId'
	| 'abortRef'
	| 'lastKeyAtRef'
	| 'scopeRef'
	| 'scheduleRef'
	| 'setContextHidden'
	| 'conversationGenRef'
	| 'resetTranscript'
	| 'pushSystem'
	| 'recapOn'
	| 'recapOnRef'
	| 'sendTerminalNotification'
>

export function useIdleWork(app: IdleWorkScope) {
	const { ctx, fullscreenOn, messages, setMessages, readingScreen, modelHistoryRef, state } = app
	const { phase, session, permission, setCompactionTally, backgroundJobs, usage } = app
	const { roundQueueRef, compactingRef, setCompacting, choicePicker, textPrompt } = app
	const { composerHasDraft, cardsHeld, subagents, subagentsRef, runningBackgroundNow } = app
	const { nextId, abortRef, lastKeyAtRef, scopeRef, scheduleRef, setContextHidden } = app
	const { conversationGenRef, resetTranscript, pushSystem, recapOn, recapOnRef } = app
	const { sendTerminalNotification } = app

	// The "waiting for your input" notice (`tui.notifications` with `idle-prompt`):
	// a minute after a turn ends with nobody at the keyboard. The condition lives
	// in `IdleNotifier`; this only tells it what the screen knows.
	const idleStateRef = useRef({
		dialogOpen: false,
		session: session,
		sendNotification: sendTerminalNotification,
	})
	idleStateRef.current = {
		// The detailed transcript is the person reading: nothing is rewritten under it.
		dialogOpen:
			permission !== null ||
			cardsHeld ||
			textPrompt !== null ||
			choicePicker !== null ||
			phase !== 'ready' ||
			readingScreen,
		session,
		sendNotification: sendTerminalNotification,
	}
	const idleNotifierRef = useRef<IdleNotifier | null>(null)
	if (idleNotifierRef.current === null) {
		idleNotifierRef.current = new IdleNotifier({
			now: Date.now,
			setTimer: (run, ms) => setTimeout(run, ms),
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			lastInteractionAt: () => lastKeyAtRef.current,
			isTurnRunning: () => abortRef.current !== null,
			isDialogOpen: () => idleStateRef.current.dialogOpen,
			hasPendingWake: () =>
				roundQueueRef.current.items().length > 0 || (scheduleRef.current?.hasPending() ?? false),
			hasBackgroundWork: () => {
				const live = idleStateRef.current.session
				return (
					(live?.jobs?.().some((job) => job.status === 'running') ?? false) ||
					(live?.subagents
						?.getSnapshot()
						.some((agent) => ['starting', 'queued', 'working'].includes(agent.status)) ??
						false)
				)
			},
			send: () => idleStateRef.current.sendNotification({ kind: 'idle-prompt' }),
		})
	}
	useEffect(() => {
		if (state !== 'idle') idleNotifierRef.current?.turnStarted()
		if (state !== 'idle') idleCompaction.compactor.requestStarted()
	}, [state])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a change in either list is the signal; the notifier reads the live values itself.
	useEffect(() => {
		idleNotifierRef.current?.backgroundChanged()
	}, [backgroundJobs, subagents])
	useEffect(() => () => idleNotifierRef.current?.dispose(), [])
	// The away recap (`./away-recap.ts`): one line, written by the small model,
	// when the person comes back after being away from the terminal.
	const messagesLiveRef = useRef(messages)
	messagesLiveRef.current = messages
	const composerHasDraftRef = useRef(composerHasDraft)
	composerHasDraftRef.current = composerHasDraft
	const recapTurnRef = useRef<{
		readonly sessionId: SessionId
		readonly turnId: TurnId
	} | null>(null)
	const manualRecapRef = useRef<AbortController | null>(null)
	const pushRecap = useCallback(
		(text: string) => {
			const id = nextId()
			setMessages((previous) => [
				...previous,
				{ id, role: 'system', content: text, kind: 'recap' as const },
			])
		},
		[nextId, setMessages],
	)
	/** The recap text for the open conversation, or `undefined` when it cannot be had. */
	const writeRecap = useCallback(
		async (signal: AbortSignal): Promise<string | undefined> => {
			const sideModel = idleStateRef.current.session?.sideModel
			const sessionId = scopeRef.current?.sessionId
			if (!sideModel || !sessionId) return undefined
			// The spend is counted on the conversation's latest turn; a conversation
			// resumed in this launch with no turn yet gets a fresh one to count on.
			const turn = recapTurnRef.current
			return generateRecap({
				sideModel,
				sessionId,
				turnId: turn?.sessionId === sessionId ? turn.turnId : generateTurnId(),
				turns: recapTurns(messagesLiveRef.current),
				signal,
			})
		},
		[scopeRef],
	)
	const awayRecapRef = useRef<AwayRecap | null>(null)
	if (awayRecapRef.current === null) {
		awayRecapRef.current = new AwayRecap({
			now: Date.now,
			setTimer: (run, ms) => setTimeout(run, ms),
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			focus: terminalFocus,
			enabled: () => recapOnRef.current,
			isTurnRunning: () => abortRef.current !== null,
			draftPresent: () => composerHasDraftRef.current,
			backgroundNote: (since) =>
				awayBackgroundNote(
					finishedSince(
						{
							jobs: idleStateRef.current.session?.jobs?.() ?? [],
							agents: subagentsRef.current.filter(
								(agent) => agent.replayed !== true && !isWorkflowRunAgent(agent),
							),
						},
						since,
					),
					totalRunning(runningBackgroundNow()),
				),
			loopScheduled: () => scheduleRef.current?.hasPending() ?? false,
			rows: () => recapRows(messagesLiveRef.current),
			generate: (signal) => writeRecap(signal),
			append: pushRecap,
			waitMs: recapWaitMs(process.env),
		})
	}
	useEffect(() => {
		if (state !== 'idle') {
			awayRecapRef.current?.turnStarted()
			manualRecapRef.current?.abort()
		}
	}, [state])
	// biome-ignore lint/correctness/useExhaustiveDependencies: the setting is the signal; the recap reads the live value itself.
	useEffect(() => {
		awayRecapRef.current?.refresh()
	}, [recapOn])
	useEffect(() => () => awayRecapRef.current?.dispose(), [])
	// A suggested next message (`promptSuggestions`): when a reply has just ended and the
	// composer is empty, the small model proposes one short message, shown in the empty composer
	// and taken with Tab. A side job like the recap: no small model, a failed request or an
	// unusable reply shows nothing, and anything the person does first (typing, sending, a new
	// turn) drops it.
	const [promptSuggestion, setPromptSuggestion] = useState<string | undefined>(undefined)
	const suggestionControllerRef = useRef<AbortController | null>(null)
	const suggestionPrevStateRef = useRef(state)
	useEffect(() => {
		const was = suggestionPrevStateRef.current
		suggestionPrevStateRef.current = state
		if (state !== 'idle') {
			suggestionControllerRef.current?.abort()
			suggestionControllerRef.current = null
			setPromptSuggestion(undefined)
			return
		}
		if (was === 'idle' || ctx.promptSuggestions === false) return
		if (composerHasDraftRef.current) return
		// Only after a finished reply: a failure or a notice is not something to follow up.
		const last = messagesLiveRef.current[messagesLiveRef.current.length - 1]
		if (last?.role !== 'assistant' || last.pending || last.content.trim().length === 0) return
		const sideModel = idleStateRef.current.session?.sideModel
		const sessionId = scopeRef.current?.sessionId
		if (!sideModel || !sessionId) return
		const controller = new AbortController()
		suggestionControllerRef.current = controller
		const generation = conversationGenRef.current
		const turn = recapTurnRef.current
		void generatePromptSuggestion({
			sideModel,
			sessionId,
			turnId: turn?.sessionId === sessionId ? turn.turnId : generateTurnId(),
			turns: recapTurns(messagesLiveRef.current),
			signal: controller.signal,
		})
			.catch(() => undefined)
			.then((text) => {
				if (suggestionControllerRef.current === controller) suggestionControllerRef.current = null
				if (
					text === undefined ||
					controller.signal.aborted ||
					conversationGenRef.current !== generation ||
					composerHasDraftRef.current
				)
					return
				setPromptSuggestion(text)
			})
	}, [state, ctx.promptSuggestions, conversationGenRef, scopeRef])
	useEffect(() => () => suggestionControllerRef.current?.abort(), [])
	// Compacting a large conversation nobody is using before its one-hour prompt
	// cache lapses (`compaction.idleCompaction`). The decision lives in
	// `IdleCompactor`; this supplies what the screen knows and shows the result.
	const idleCompaction = useIdleCompaction({
		conversationKey: () =>
			`${scopeRef.current?.sessionId ?? ''}|${session?.providerSummary ?? ''}|${session?.modelSummary ?? ''}`,
		settings: () => {
			const settings = session?.idleCompaction
			return settings && { minTokens: idleMinTokens(settings.minTokens, usage?.context) }
		},
		lastInteractionAt: () => lastKeyAtRef.current,
		isTurnRunning: () => abortRef.current !== null || compactingRef.current,
		isDialogOpen: () => idleStateRef.current.dialogOpen,
		hasPendingWake: () =>
			roundQueueRef.current.items().length > 0 || (scheduleRef.current?.hasPending() ?? false),
		hasBackgroundWork: () => {
			const live = idleStateRef.current.session
			return (
				(live?.jobs?.().some((job) => job.status === 'running') ?? false) ||
				(live?.subagents
					?.getSnapshot()
					.some((agent) => ['starting', 'queued', 'working'].includes(agent.status)) ??
					false)
			)
		},
		compact: async () => {
			const live = idleStateRef.current.session
			if (!live || compactingRef.current) return false
			compactingRef.current = true
			setCompacting(true)
			try {
				const result = await live.compact(modelHistoryRef.current, undefined, 'idle')
				if (!result) return false
				modelHistoryRef.current = [...result.messages]
				// The size of the new context is not known until the next reply.
				idleCompaction.contextTokens.current = undefined
				setContextHidden(true)
				const keptTurns = result.messages.filter(
					(m) => m.role === 'user' || m.role === 'assistant',
				).length
				// Default screen: the printed rows stay (see `/compact`); fullscreen redraws the trimmed list.
				if (fullscreenOn && !compactedByService(result.summary)) {
					resetTranscript()
					setMessages((prev) => keepRecentRows(prev, keptTurns))
				}
				pushSystem('notice', IDLE_COMPACTION_NOTICE)
				setCompactionTally((tally) => ({
					...tally,
					passes: tally.passes + 1,
					summaries: tally.summaries + 1,
				}))
				return true
			} finally {
				compactingRef.current = false
				setCompacting(false)
			}
		},
	})

	return {
		idleStateRef,
		idleNotifierRef,
		messagesLiveRef,
		composerHasDraftRef,
		recapTurnRef,
		manualRecapRef,
		writeRecap,
		awayRecapRef,
		promptSuggestion,
		idleCompaction,
	}
}
