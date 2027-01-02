/** Running a reply: sending the prompt, drawing what the session reports, stopping it and going on from a pause. */

import {
	MONITOR_TOOL_NAME,
	type Message,
	type ReasoningEffort,
	type RuntimeContextMessageKind,
	type RuntimeContextOrigin,
	SKILL_TOOL_NAME,
	TurnCancelled,
	type TurnId,
	createAssistantMessage,
	createRuntimeContextMessage,
	createUserMessage,
	generateTurnId,
} from '@namzu/sdk'

import { type TurnGuards, ranMs, resolveTurnGuards } from '../config/turn-guards.js'
import { messageTimeNote, previousSentAt } from '../context/message-time.js'
import { OPERATOR_SHELL_SOURCE, fileAttachmentSource } from '../context/runtime-message.js'
import { pullRequestOfShellCall } from '../integrations/github/pull-request.js'
import { mergeOrigins } from '../integrations/monitors/inbox.js'
import { describePendingWorkflowNotices } from '../integrations/outstanding/progress-notices.js'
import { peerMailLabel, peerMailMessage } from '../integrations/peers/runtime.js'
import { primaryProvider } from '../integrations/providers/index.js'
import { typedTextOf } from '../integrations/sessions/display-title.js'
import { newShellRecordId } from '../integrations/sessions/pending-shell.js'
import { wordsOf } from '../integrations/sessions/person-words.js'
import {
	activeConversationTurn,
	closableProviderPause,
	loadConversation,
	readConversationRecords,
	requireWritableConversation,
	unansweredReviewPark,
} from '../integrations/sessions/store.js'
import { NARRATION_TOOL_NAME } from '../integrations/subagents/runtime.js'
import { sizeGuidelineLabel } from '../integrations/workflows/size.js'
import { isWorkflowRunAgent } from '../integrations/workflows/view.js'
import { autoTallyLine } from '../permissions/auto-classifier.js'
import type { PermissionMode } from '../permissions/mode.js'
import { TERMINAL_CONNECTION_WAIT } from '../provider-retry.js'
import { joinText } from '../reply-text.js'
import { recordGoalRound } from '../rounds/goal-guards.js'
import {
	type QueuePauseOutcome,
	humanPromptMeta,
	isRecallableHumanPrompt,
	mergeUndeliveredLiveInput,
} from '../rounds/types.js'
import { EMPTY_WAKE_SNAPSHOT, type WakeSnapshot, jobList } from '../rounds/wake-ledger.js'
import { composeSkillsPrompt } from '../skills/store.js'
import type { TaskListItem } from './TaskList.js'
import { settleLine } from './agent-transcript-rows.js'
import type { AgentEvent, SendOptions, SessionScope } from './agent.js'
import type { AppScope } from './app-scope.js'
import type {
	ActiveTurnInbox,
	HandoffPark,
	LiveInput,
	PendingModelSwitch,
	QueuedPrompt,
	ResumePrompt,
	RunningTool,
	ShellRecord,
	StreamState,
} from './app-state.js'
import { settleShellRecords } from './app-words.js'
import { pendingBackgroundAgents } from './background-agents.js'
import { describeBrowserHandoff } from './browser-notices.js'
import {
	describeCapabilityNotice,
	describeHistoryRepairNotice,
	describeTranscriptWrites,
	withDebugDetail,
} from './capability-notice.js'
import { COMPACTED_HINT } from './compaction-rows.js'
import { windowGuessLine } from './context-grid.js'
import { runningReplySpeed } from './fast-mode.js'
import { GENERATE_IMAGE_TOOL } from './generated-image-rows.js'
import { endedBackgroundRow, jobExitRow } from './job-exit-row.js'
import { waitsOutLimits } from './limit-wait.js'
import { memoryUsedRow, mergeUsedMemories } from './memory-used-row.js'
import {
	type ExpandedMessage,
	NO_MENTION_SOURCES,
	attachMentionedResources,
	expandFileMentions,
	loadMentionedMedia,
} from './mentions.js'
import { describeModelRefusal, refusalDetail } from './model-refusal.js'
import {
	type ModelSwitchOutcome,
	type ModelSwitchRequest,
	resolveModelSwitch,
} from './model-switch.js'
import { countedMonitorRow } from './monitor-event-rows.js'
import {
	claimMismatchLine,
	goalEndingLine,
	handedBackLines,
	outcomeNotice,
} from './outcome-line.js'
import { blankRanges, chipPastedRanges, expandMentionsAround } from './paste-chips.js'
import { LIMIT_CONTINUE_CAP, LIMIT_FLOOR_MS, autoResumeDelayMs } from './pause-auto-resume.js'
import { explainFailure } from './plain-failure.js'
import {
	type ProviderWaitNotice,
	classifyInterruption,
	debugRequested,
	describePlainInterruption,
	describeProviderWait,
	isSelfMending,
	isSpentAllowance,
} from './plain-interruption.js'
import { selectPrimaryProvider } from './provider-selection.js'
import { withTakenOverRow } from './queued-calls.js'
import { withProgress } from './running-tool-progress.js'
import type { ScheduledResumeParams } from './schedule/resume.js'
import { SIGNIN_AUTO_RESUME_CAP, SIGNIN_WATCH_MS, startSignInWatch } from './sign-in-watch.js'
import { createTurnActivity, observeTurnEvent } from './skills/learning.js'
import { parseSlash } from './slashCommands.js'
import { sendWithRebuiltHistory } from './stale-history-retry.js'
import { isCallNotRun, stoppedTurnLine } from './stopped-turn-line.js'
import { DROPPED_REPLY_NOTICE, paceDecision, voidReply } from './stream-flow.js'
import { CLOSING_GLYPH, goalRoundHeadline, interruptionRow, systemRowStyle } from './system-rows.js'
import {
	type TaskOperation,
	isTaskTool,
	removeTask,
	taskCallLabel,
	taskOperationFor,
	upsertTask,
} from './task-activity.js'
import { tokenColor } from './theme.js'
import {
	autoRefusalOf,
	formatToolCall,
	interruptedCallHeads,
	toolEndRows,
} from './tool-end-rows.js'
import { triggerContextTexts, triggerEffort } from './triggers/context-text.js'
import { notAppliedLine, transcriptTagLine } from './triggers/copy.js'
import { unavailable as triggerUnavailable } from './triggers/detect.js'
import { triggerDefinition } from './triggers/registry.js'
import {
	PAUSED_TURN_LINES,
	describeTurnStop,
	handoffContinuationNote,
	retryAfterMs,
} from './turn-interruption.js'
import { typedInputOf } from './typed-input.js'
import { moment } from './usage-limits.js'
import { webCallTitle, webLiveStatus } from './web-activity.js'

/** What App hands over, by the names it has there. */
type AbandonActiveTurnScope = Pick<
	AppScope,
	| 'state'
	| 'session'
	| 'setHandoffPark'
	| 'pausedTurnMayBeWaitingRef'
	| 'abortRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'conversationMaterializedRef'
	| 'pushMessage'
	| 'pushSystem'
>

// `/resume`: open the picker with this folder's recent conversations.
/**
 * `/abandon`: close this conversation's paused or interrupted turn without
 * resuming it (`turn_failed{ abandoned }`), so the next prompt can begin a
 * turn. A turn running in this process is stopped with esc, not abandoned.
 */
export async function abandonActiveTurnIn(
	app: AbandonActiveTurnScope,
	reason: string,
): Promise<void> {
	const { state, session, setHandoffPark, pausedTurnMayBeWaitingRef, abortRef, sessionsRef } = app
	const { scopeRef, conversationMaterializedRef, pushMessage, pushSystem } = app

	const sessions = sessionsRef.current
	const scope = scopeRef.current
	if (!sessions || !scope || !conversationMaterializedRef.current) {
		pushMessage('system', 'Nothing to stop: this conversation has no reply yet.')
		return
	}
	if (abortRef.current || state !== 'idle') {
		pushMessage(
			'system',
			'A reply is running here. Press Esc to stop it; /abandon closes a paused or interrupted one.',
		)
		return
	}
	try {
		const active = await activeConversationTurn(sessions, scope.sessionId)
		if (!active) {
			pushMessage('system', 'This conversation has no paused or interrupted reply to abandon.')
			return
		}
		if (!session?.abandonTurn) {
			pushMessage('system', 'This conversation cannot stop a paused reply.')
			return
		}
		await session.abandonTurn(active.turnId as TurnId, reason)
		setHandoffPark(null)
		pausedTurnMayBeWaitingRef.current = false
		pushMessage('system', PAUSED_TURN_LINES.abandoned)
	} catch (err) {
		pushSystem('error', explainFailure(err, 'Couldn’t stop the paused reply.'))
	}
}

/** What App hands over, by the names it has there. */
type ResumeActiveTurnScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'modelHistoryRef'
	| 'state'
	| 'setState'
	| 'session'
	| 'detected'
	| 'permissionModeRef'
	| 'recoveringRef'
	| 'roundQueueRef'
	| 'setQueueSettleVersion'
	| 'setQueuePause'
	| 'advanceQueueContinuation'
	| 'replaceQueued'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'pausedTurnMayBeWaitingRef'
	| 'abortRef'
	| 'permissionAsksRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'scheduleRef'
	| 'conversationMaterializedRef'
	| 'conversationGenRef'
	| 'unsettledTurnGenerationsRef'
	| 'resumeSettlingRef'
	| 'toolChangesRef'
	| 'toolChangeWaitersRef'
	| 'resumeWaitingRef'
	| 'discardThinking'
	| 'pushMessage'
	| 'pushSystem'
	| 'replyCutOffRef'
	| 'movedAsideRef'
	| 'clearReplyLive'
	| 'takeToolServerSwitches'
	| 'runTurnRef'
	| 'showConversationAsItIs'
	| 'resumeActiveTurnRef'
>

export async function resumeActiveTurnIn(
	app: ResumeActiveTurnScope,
	resume?: {
		/** Continuing a turn a tool paused for a person: what the tool asked for. */
		readonly handoffReason?: string | undefined
		/** What the person typed while the turn waited: the model reads it as theirs and answers it first. */
		readonly operatorNote?: string | undefined
		/** A try the schedule made by itself: it adds no line of its own to the transcript. */
		readonly automatic?: boolean
		/** Say why in the transcript when there is nothing to continue, instead of returning false quietly. */
		readonly explain?: boolean
		/** The pause being continued, when the caller has already taken it off the screen. */
		readonly park?: HandoffPark
	},
): Promise<boolean> {
	const { ctxRef, modelHistoryRef, state, setState, session, detected, permissionModeRef } = app
	const { recoveringRef, roundQueueRef, setQueueSettleVersion, setQueuePause } = app
	const { advanceQueueContinuation, replaceQueued, handoffParkRef, setHandoffPark } = app
	const { pausedTurnMayBeWaitingRef, abortRef, permissionAsksRef, sessionsRef, scopeRef } = app
	const { scheduleRef, conversationMaterializedRef, conversationGenRef } = app
	const { unsettledTurnGenerationsRef, resumeSettlingRef, toolChangesRef } = app
	const { toolChangeWaitersRef, resumeWaitingRef, discardThinking, pushMessage, pushSystem } = app
	const { replyCutOffRef, movedAsideRef, clearReplyLive, takeToolServerSwitches } = app
	const { runTurnRef, showConversationAsItIs, resumeActiveTurnRef } = app

	const sessions = sessionsRef.current
	const scope = scopeRef.current
	if (!sessions || !scope || !conversationMaterializedRef.current || !session?.hasProvider) {
		if (resume?.explain)
			pushMessage('system', 'Nothing to continue here: this conversation has no reply yet.')
		return false
	}
	// What was offered, or paused on screen, is the only reply that answer is about. Read
	// before anything is waited for: a message sent meanwhile takes it off the screen.
	const offered = resume?.park ?? handoffParkRef.current
	// A tool server being changed is changed before the reply goes on, so it runs without what
	// was turned off. The conversation and its pause are read again after the wait.
	if (toolChangesRef.current > 0) {
		const generation = conversationGenRef.current
		resumeWaitingRef.current += 1
		try {
			await new Promise<void>((resolve) => toolChangeWaitersRef.current.push(resolve))
			if (generation !== conversationGenRef.current) return true
			return await resumeActiveTurnRef.current({
				...resume,
				...(offered ? { park: offered } : {}),
			})
		} finally {
			resumeWaitingRef.current -= 1
			setQueueSettleVersion((version) => version + 1)
		}
	}
	const resumedSessionId = scope.sessionId
	// An approved plan may move the person to a new conversation while this reply is still
	// settling: from then on the screen and the history are no longer its own.
	const generation = conversationGenRef.current
	const stillHere = (): boolean => conversationGenRef.current === generation
	const active = await activeConversationTurn(sessions, resumedSessionId).catch(() => undefined)
	// With nothing active, only an offer made at opening can be older than the screen.
	const stale = active ? offered?.turnId !== active.turnId : offered?.reopened === true
	if (offered && stale && !abortRef.current) {
		setHandoffPark(null)
		await showConversationAsItIs(sessions, resumedSessionId, stillHere)
		return true
	}
	if (!active) {
		if (resume?.explain) pushMessage('system', 'Nothing to continue here: no reply is paused.')
		return false
	}
	// A continued reply whose run is still being settled owns the turn too.
	if (abortRef.current || resumeSettlingRef.current !== null || state !== 'idle') {
		pushMessage('system', 'Wait for the current reply to finish before continuing the paused one.')
		return true
	}
	// Questions about tool calls cannot outlive the session that asked them:
	// the calls did not run, nobody is asked again, and the turn is closed.
	if (
		session.abandonTurn &&
		!(await scheduleRef.current?.isParked()) &&
		(await unansweredReviewPark(sessions, resumedSessionId).catch(() => undefined))
	) {
		try {
			await session.abandonTurn(
				active.turnId as TurnId,
				'The session ended while the questions about its tool calls were open.',
			)
			pushMessage('system', PAUSED_TURN_LINES.unansweredReview)
		} catch (err) {
			pushSystem('error', explainFailure(err, 'Couldn’t close the unanswered questions.'))
		}
		return true
	}
	// A reply whose process is gone, or one that was told something after its saved step,
	// goes on in a new turn that reads the whole conversation (`unfinished-reply.ts`).
	const cut = await import('./unfinished-reply.js')
	const way = await cut.continuationOf(sessions, resumedSessionId, active)
	// Reading takes a moment: a reply sent meanwhile has the screen.
	if (!stillHere() || abortRef.current) return true
	// And a try the schedule made is dropped if its wait was ended or replaced meanwhile.
	if (resume?.automatic && handoffParkRef.current !== offered) return true
	if (way.from === 'nowhere') {
		pushMessage('system', way.why)
		return true
	}
	// A bare `/resume` then opens the list, as with no reply to continue.
	if (way.from === 'nothing-saved') {
		if (resume?.explain) pushMessage('system', 'Nothing to continue here: send a message.')
		return false
	}
	if (way.from === 'whole-conversation') {
		setHandoffPark(null)
		pausedTurnMayBeWaitingRef.current = false
		if (!resume?.automatic) pushMessage('system', PAUSED_TURN_LINES.resuming)
		replaceQueued([
			{
				kind: 'notice',
				text: cut.CUT_REPLY_CONTINUATION,
				generation,
				continuesCutReply: active.turnId,
			},
			...roundQueueRef.current.items(),
		])
		advanceQueueContinuation()
		return true
	}
	const cutReply = offered?.turnId === active.turnId && offered.cutReply === true
	setHandoffPark(null)
	pausedTurnMayBeWaitingRef.current = false
	const ac = new AbortController()
	abortRef.current = ac
	// As for a new reply: nothing else starts until this one's stream has unwound.
	const turnToken = {}
	unsettledTurnGenerationsRef.current.set(turnToken, generation)
	resumeSettlingRef.current = turnToken
	replyCutOffRef.current = false
	movedAsideRef.current.clear()
	clearReplyLive()
	setState('thinking')
	discardThinking()
	let scheduledRun = false
	// What the continued run's calls did, for the task's own record of it.
	const scheduledCalls: Extract<AgentEvent, { kind: 'tool-end' }>[] = []
	let restoreBrowser: (() => Promise<void>) | undefined
	try {
		// A scheduled run parked on a decision: the operator answers the
		// parked batch here, and the turn continues under the job's rules.
		const scheduled = active.paused
			? await scheduleRef.current?.prepareResume(
					permissionModeRef.current,
					{
						cwd: ctxRef.current.cwd,
						roots: session.directories?.list() ?? [],
						sandboxed: session.sandbox.workspace !== 'host',
						// The resumed turn runs on the job's provider: one this
						// session has no credential for is refused before asking.
						providers: detected.map((item) => item.entry.id),
						browser: session.browser !== undefined,
						planRefusal: session.planRefusal,
					},
					ac.signal,
				)
			: undefined
		if (scheduled && 'leave' in scheduled) {
			if (!scheduled.told)
				pushMessage('system', 'The scheduled run stays waiting. /resume asks again.')
			return true
		}
		if (scheduled && 'abandon' in scheduled) {
			scheduledRun = true
			if (!session.abandonTurn) throw new Error('this session cannot abandon turns')
			await session.abandonTurn(active.turnId as TurnId, scheduled.abandon)
			pushMessage('system', PAUSED_TURN_LINES.abandonedScheduled)
			return true
		}
		scheduledRun = scheduled !== undefined
		const { browser: jobBrowser, ...scheduledParams } = scheduled ?? { jobMode: undefined }
		// A job's browser grant: this turn drives the job's profile, held
		// to its sites, and the session's own comes back when it ends.
		if (jobBrowser && session.browser) {
			restoreBrowser = await session.browser.runAs(jobBrowser)
			pushMessage(
				'system',
				`The browser uses the job’s profile ${jobBrowser.profile} for this run, on its sites only.`,
			)
		}
		// As before a new message: a server turned off since the pause, from any window or
		// terminal, is not used by the rest of this reply.
		takeToolServerSwitches(session)
		// Said once the turn really continues: a scheduled park can still
		// be left waiting or abandoned above.
		if (!resume?.automatic) pushMessage('system', PAUSED_TURN_LINES.resuming)
		// What was cut short, found on opening, is told to the model as a new reply is. A saved
		// step takes no later news, so the finding of it is waited for.
		if (!scheduled) await recoveringRef.current
		if (!stillHere() || ac.signal.aborted) return true
		const note = resume?.handoffReason
			? handoffContinuationNote(resume.handoffReason, undefined, undefined, resume.operatorNote)
			: undefined
		let settled: StreamState | undefined
		await runTurnRef.current?.({
			kind: 'resume',
			text: '',
			turnId: active.turnId as TurnId,
			controller: ac,
			token: turnToken,
			...(scheduled
				? { scheduled: scheduledParams as Omit<ScheduledResumeParams, 'browser'> }
				: {}),
			...(note ? { note } : {}),
			cutReply,
			onEvent: (event) => {
				if (scheduledRun && event.kind === 'tool-end') scheduledCalls.push(event)
			},
			onSettled: (st) => {
				settled = st
			},
		})
		// The resumed segment was appended to the log; the fold is the context
		// the next prompt continues from.
		const history = await loadConversation(sessions, resumedSessionId)
		if (stillHere()) modelHistoryRef.current = history
		// A successfully completed checkpoint frees the conversation's active
		// slot. Only then may prompts queued behind the paused turn start. A
		// repeated pause, failed resume, unreadable log, or conversation switch
		// keeps dependent work held for an explicit operator decision.
		const holding = roundQueueRef.current.pause()?.outcome
		if (
			(holding === 'paused' || holding === 'failed') &&
			scopeRef.current?.sessionId === resumedSessionId
		) {
			const next = await activeConversationTurn(sessions, resumedSessionId).catch(() => null)
			if (settled?.completed && next === undefined) advanceQueueContinuation()
			// A try that failed and left the reply paused keeps the hold a pause put there, which
			// the try that succeeds lifts.
			else if (holding === 'failed' && next?.paused) setQueuePause({ outcome: 'paused' })
		}
	} catch (err) {
		if (stillHere()) pushSystem('error', explainFailure(err, 'Couldn’t continue this reply.'))
	} finally {
		// A reply that started since owns the screen.
		const replaced = abortRef.current !== null && abortRef.current !== ac
		if (abortRef.current === ac) abortRef.current = null
		unsettledTurnGenerationsRef.current.delete(turnToken)
		if (stillHere() && !replaced) {
			permissionAsksRef.current?.closeOwn({
				kind: 'reject',
				feedback: 'The owning turn ended.',
			})
			clearReplyLive()
			setState('idle')
		}
		// A scheduled run answered here records its end in its job now —
		// completed, failed or cancelled — not at a scheduler's next tick,
		// which may never come. One that parked again stays waiting.
		try {
			if (scheduledRun) await scheduleRef.current?.settleAnswered(scheduledCalls)
			await restoreBrowser?.().catch(() => undefined)
		} finally {
			if (resumeSettlingRef.current === turnToken) resumeSettlingRef.current = null
			setQueueSettleVersion((version) => version + 1)
		}
	}
	return true
}

/** What App hands over, by the names it has there. */
type WatchSignInScope = Pick<
	AppScope,
	| 'state'
	| 'phase'
	| 'handoffParkRef'
	| 'signInAutoResumesRef'
	| 'signInWatchGaveUpRef'
	| 'signInWatchStartRef'
	| 'abortRef'
	| 'browserControlRef'
	| 'signInWatchTurn'
	| 'signInWatchOn'
	| 'resumeActiveTurnRef'
	| 'pushMessageRef'
	| 'composerHasDraftRef'
>

export function watchSignInIn(app: WatchSignInScope) {
	const { state, phase, handoffParkRef, signInAutoResumesRef, signInWatchGaveUpRef } = app
	const { signInWatchStartRef, abortRef, browserControlRef, signInWatchTurn, signInWatchOn } = app
	const { resumeActiveTurnRef, pushMessageRef, composerHasDraftRef } = app

	if (signInWatchTurn === undefined) signInWatchStartRef.current = null
	if (signInWatchTurn === undefined || !signInWatchOn) return
	if (signInWatchGaveUpRef.current === signInWatchTurn) return
	if (phase !== 'ready' || state !== 'idle') return
	const control = browserControlRef.current
	if (!control || control.status().headless) return
	// A restart (the screen was busy for a moment) keeps the time already spent.
	const startedAt =
		signInWatchStartRef.current?.turnId === signInWatchTurn
			? signInWatchStartRef.current.at
			: Date.now()
	signInWatchStartRef.current = { turnId: signInWatchTurn, at: startedAt }
	const remaining = SIGNIN_WATCH_MS - (Date.now() - startedAt)
	if (remaining <= 0) return
	return startSignInWatch({
		watchMs: remaining,
		peek: () => control.peekSignIn(),
		ready: () =>
			handoffParkRef.current?.turnId === signInWatchTurn &&
			!composerHasDraftRef.current &&
			!abortRef.current,
		onTimeout: () => {
			if (handoffParkRef.current?.turnId !== signInWatchTurn) return
			signInWatchGaveUpRef.current = signInWatchTurn
			pushMessageRef.current(
				'system',
				'Still waiting for you to sign in. Press Enter when you have, or Esc to stop.',
			)
		},
		onCleared: () => {
			const parked = handoffParkRef.current
			if (parked?.turnId !== signInWatchTurn || parked.reason === undefined) return
			if (signInAutoResumesRef.current >= SIGNIN_AUTO_RESUME_CAP) {
				signInWatchGaveUpRef.current = signInWatchTurn
				pushMessageRef.current(
					'system',
					'Stopped checking for your sign-in. Press Enter when you have signed in, or Esc to stop.',
				)
				return
			}
			signInAutoResumesRef.current += 1
			pushMessageRef.current('system', 'Looks like you signed in. Continuing.')
			void resumeActiveTurnRef.current({ handoffReason: parked.reason, automatic: true })
		},
	})
}

/** What App hands over, by the names it has there. */
type InterruptTurnScope = Pick<
	AppScope,
	| 'setState'
	| 'roundQueueRef'
	| 'setPendingSteers'
	| 'setQueuePause'
	| 'replaceQueued'
	| 'discardQueued'
	| 'composerShellRef'
	| 'abortRef'
	| 'admissionRef'
	| 'activeTurnTokenRef'
	| 'cancelPendingModelSwitch'
	| 'activeTurnInboxRef'
	| 'permissionAsksRef'
	| 'scopeRef'
	| 'boxContentRef'
	| 'goalActivation'
	| 'wakeGoalDriver'
	| 'replyCutOffRef'
	| 'clearReplyLive'
	| 'returnToBox'
	| 'stopMovedAsideCommands'
>

/**
 * Stop the running turn, and hand the screen back in a usable state.
 *
 * Returns whether there was one to stop, because the caller has different
 * things to say in the two cases.
 *
 * The screen cleanup lives HERE, at the act that decided to stop, rather
 * than in the turn's own `finally`. That was safe only while nothing could
 * start another turn in between. `/resume` can — the abandoned loop unwinds
 * long after the resumed conversation is on screen, and possibly after a
 * turn in it has already begun — so a `finally` that resets the composer,
 * the active tools and the abort handle would be resetting somebody else's.
 *
 * The pending permission prompt is settled first. A turn parked on that
 * promise never reaches its own `finally` at all, so aborting alone would
 * leave it hanging with its reply unsaved. It is the same decision Ctrl+C
 * sends at that prompt, for the same reason.
 */
export function interruptTurnIn(
	app: InterruptTurnScope,
	recoverInput = false,
	keepCommands = false,
): boolean {
	const { setState, roundQueueRef, setPendingSteers, setQueuePause, replaceQueued } = app
	const { discardQueued, composerShellRef, abortRef, admissionRef, activeTurnTokenRef } = app
	const { cancelPendingModelSwitch, activeTurnInboxRef, permissionAsksRef, scopeRef } = app
	const { boxContentRef, goalActivation, wakeGoalDriver, replyCutOffRef, clearReplyLive } = app
	const { returnToBox, stopMovedAsideCommands } = app

	const cancelledSwitch = cancelPendingModelSwitch()
	permissionAsksRef.current?.closeAll({
		kind: 'reject',
		feedback: 'User interrupted.',
	})
	const ac = abortRef.current
	if (!ac) {
		// A prompt still at the turn boundary: nothing has begun, so taking
		// the slot back is the whole interrupt. It drops itself when its
		// await returns.
		if (admissionRef.current) {
			const stopped = admissionRef.current.prompt
			admissionRef.current = null
			// Nothing of it was sent or drawn: a message the person stops goes back to the box.
			const box = boxContentRef.current.text
			if (
				recoverInput &&
				stopped.kind !== 'resume' &&
				isRecallableHumanPrompt(stopped) &&
				!composerShellRef.current &&
				!box.startsWith('!') &&
				parseSlash(box) === null
			)
				returnToBox(stopped)
			const activeSessionId = scopeRef.current?.sessionId
			if (activeSessionId) goalActivation.disarm(activeSessionId)
			wakeGoalDriver()
			if (recoverInput && roundQueueRef.current.items().length > 0)
				setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
			else discardQueued()
			setState('idle')
			return true
		}
		if (cancelledSwitch) {
			if (recoverInput && roundQueueRef.current.items().length > 0)
				setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
			else discardQueued()
		}
		return cancelledSwitch
	}
	replyCutOffRef.current = true
	// A send-now is not a stop: what the reply was running moves to a job.
	ac.abort(new TurnCancelled('user', { keepCommands }))
	// A command this reply moved aside, so a typed message could reach the
	// model, is part of what is being stopped.
	if (!keepCommands) stopMovedAsideCommands()
	// The kernel has not drained these inputs yet, so reclaim them before
	// closing the inbox. Esc and Ctrl+C hold them: nothing starts by itself
	// (send-now releases them). Leaving a conversation drops them.
	const undeliveredSteers = recoverInput ? (activeTurnInboxRef.current?.close() ?? []) : []
	const activeSessionId = scopeRef.current?.sessionId
	if (activeSessionId) goalActivation.disarm(activeSessionId)
	wakeGoalDriver()
	activeTurnTokenRef.current = null
	activeTurnInboxRef.current = null
	setPendingSteers([])
	// Dropped now so a second interrupt does not re-abort.
	abortRef.current = null
	if (recoverInput && undeliveredSteers.length > 0) {
		// Send now puts the steers first; a stop keeps the order they were sent in.
		replaceQueued(
			keepCommands
				? [...undeliveredSteers.map((input) => input.prompt), ...roundQueueRef.current.items()]
				: mergeUndeliveredLiveInput(roundQueueRef.current.items(), undeliveredSteers),
		)
		setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
	} else if (recoverInput && roundQueueRef.current.items().length > 0) {
		// What still waits stays visible but does not start on a cancelled answer.
		setQueuePause({ outcome: 'stopped', source: 'operator-interrupt' })
	} else discardQueued()
	clearReplyLive()
	setState('idle')
	return true
}

/** What App hands over, by the names it has there. */
type InterruptWithRowScope = Pick<
	AppScope,
	| 'session'
	| 'setJobSnapshot'
	| 'activeToolsRef'
	| 'pushMessage'
	| 'pushRow'
	| 'interruptTurn'
	| 'planTakeBack'
	| 'applyTakeBack'
>

/**
 * The one way a turn is interrupted from the keyboard: stop it, then leave
 * the one interruption row behind. The row hangs under the call that was
 * running when there was one (read before the stop clears it), and says
 * only "Interrupted" after a send-now steer, whose answer is already on its
 * way. `always` draws the row even when nothing was running to stop.
 * `recalled` says the waiting messages are on their way into the box, so the
 * stopped turn's own message must not be put there over them.
 */
export function interruptWithRowIn(
	app: InterruptWithRowScope,
	recoverInput: boolean,
	options?: {
		readonly steered?: boolean
		readonly always?: boolean
		readonly recalled?: boolean
	},
) {
	const { session, setJobSnapshot, activeToolsRef, pushMessage, pushRow, interruptTurn } = app
	const { planTakeBack, applyTakeBack } = app

	const callRunning = activeToolsRef.current.length > 0
	// The calls the interrupt cuts off have no row of their own yet (a row is
	// written when a call ends); the line under them must not stand alone.
	const cutOff = interruptedCallHeads(activeToolsRef.current)
	const takeBack = options?.steered || options?.recalled ? undefined : planTakeBack()
	// A send-now keeps the running command: it becomes a job before the
	// stop returns, so a job that was not there before is that command.
	const jobsBefore = options?.steered
		? new Set((session?.jobs?.() ?? []).map((job) => job.id))
		: undefined
	const interrupted = interruptTurn(recoverInput, options?.steered === true)
	if (interrupted && takeBack) {
		applyTakeBack(takeBack)
		return interrupted
	}
	const movedToBackground =
		jobsBefore !== undefined &&
		(session?.jobs?.() ?? []).some((job) => job.status === 'running' && !jobsBefore.has(job.id))
	if (movedToBackground) setJobSnapshot({ ownerSession: session, jobs: session?.jobs?.() ?? [] })
	if (interrupted || options?.always === true) {
		const row = interruptionRow({
			callRunning,
			...(options?.steered ? { steered: true } : {}),
			...(movedToBackground ? { movedToBackground: true } : {}),
		})
		for (const head of cutOff) pushRow(head)
		pushMessage('system', row.content, false, row.glyph, undefined, row.color)
	}
	return interrupted
}

/** What App hands over, by the names it has there. */
type ApplyEventScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'lastAssistantMessage'
	| 'setMessages'
	| 'setState'
	| 'session'
	| 'savedPrefsRef'
	| 'autoActiveRef'
	| 'setCompactionTally'
	| 'wakeLedgerRef'
	| 'monitorEventRowsRef'
	| 'setJobSnapshot'
	| 'setUsage'
	| 'setThinking'
	| 'setProviderWaitNotice'
	| 'providerWaitNoticeRef'
	| 'setReviewing'
	| 'setTurnTokens'
	| 'turnTokensShownAt'
	| 'turnTokensTimer'
	| 'setActiveTools'
	| 'setTasks'
	| 'tasksRef'
	| 'setChecklistExpanded'
	| 'settledRef'
	| 'setSummarising'
	| 'sessionAccountRef'
	| 'setHandoffPark'
	| 'limitHitsRef'
	| 'ownPausedRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'pausedTurnMayBeWaitingRef'
	| 'selfMendingPauseRowRef'
	| 'takeBackRef'
	| 'subagentsRef'
	| 'runningBackgroundNow'
	| 'nextId'
	| 'readSearchGroup'
	| 'commandCaptureRef'
	| 'previousSessionRef'
	| 'refusalFallbackActiveRef'
	| 'browserControlRef'
	| 'activeToolsRef'
	| 'stoppedAtPromptRef'
	| 'turnOutputRowsRef'
	| 'refusalEndedTurnRef'
	| 'checkStoppedTurnRef'
	| 'callsNotRunRef'
	| 'scopeRef'
	| 'pendingPullRequestLinksRef'
	| 'scheduleLiveRef'
	| 'setContextHidden'
	| 'thinkingForNextRowRef'
	| 'discardThinking'
	| 'replyModelRef'
	| 'pushMessage'
	| 'pushSystem'
	| 'raiseWarningRef'
	| 'pushRow'
	| 'closingWaitRef'
	| 'setClosingWaitVersion'
	| 'showTurnDurationRef'
	| 'turnToolCallsRef'
	| 'triggerFollowUpsRef'
	| 'conversationLearning'
	| 'offerSkillSuggestion'
	| 'endedWorkflowTurnsRef'
	| 'flushWorkflowNotices'
	| 'pauseClockRef'
	| 'flushStream'
	| 'finalizeMessage'
	| 'terminalLimits'
	| 'windowGuessNotedRef'
	| 'writeTaskBlock'
	| 'sidePane'
	| 'accountActionsRef'
	| 'messagesLiveRef'
	| 'idleCompaction'
>

export function applyEventIn(app: ApplyEventScope, event: AgentEvent, st: StreamState) {
	const { ctxRef, lastAssistantMessage, setMessages, setState, session, savedPrefsRef } = app
	const { autoActiveRef, setCompactionTally, wakeLedgerRef, monitorEventRowsRef } = app
	const { setJobSnapshot, setUsage, setThinking, setProviderWaitNotice } = app
	const { providerWaitNoticeRef, setReviewing, setTurnTokens, turnTokensShownAt } = app
	const { turnTokensTimer, setActiveTools, setTasks, tasksRef, setChecklistExpanded } = app
	const { settledRef, setSummarising, sessionAccountRef, setHandoffPark, limitHitsRef } = app
	const { ownPausedRef, autoResumeAttemptRef, limitTriesRef, pausedTurnMayBeWaitingRef } = app
	const { selfMendingPauseRowRef, takeBackRef, subagentsRef, runningBackgroundNow, nextId } = app
	const { readSearchGroup, commandCaptureRef, previousSessionRef, refusalFallbackActiveRef } = app
	const { browserControlRef, activeToolsRef, stoppedAtPromptRef, turnOutputRowsRef } = app
	const { refusalEndedTurnRef, checkStoppedTurnRef, callsNotRunRef, scopeRef } = app
	const { pendingPullRequestLinksRef, scheduleLiveRef, setContextHidden } = app
	const { thinkingForNextRowRef, discardThinking, replyModelRef, pushMessage, pushSystem } = app
	const { raiseWarningRef, pushRow, closingWaitRef, setClosingWaitVersion } = app
	const { showTurnDurationRef, turnToolCallsRef, triggerFollowUpsRef, conversationLearning } = app
	const { offerSkillSuggestion, endedWorkflowTurnsRef, flushWorkflowNotices, pauseClockRef } = app
	const { flushStream, finalizeMessage, terminalLimits, windowGuessNotedRef } = app
	const { writeTaskBlock, accountActionsRef, messagesLiveRef, idleCompaction } = app

	if (st.learning) observeTurnEvent(st.learning, event)
	// Above the first thing the new reply puts on screen, not before it has come.
	if (st.droppedNotice && (event.kind === 'delta' || event.kind === 'tool-start')) {
		st.droppedNotice = false
		pushSystem('notice', DROPPED_REPLY_NOTICE)
	}
	// A request that starts over (a retry, or the next member of a chain):
	// what the failed attempt showed of the reply is void.
	const voidStreamedReply = () => {
		if (st.releaseTimer) clearTimeout(st.releaseTimer)
		st.releaseTimer = undefined
		st.pending = ''
		st.text = st.text.slice(0, st.messageTextStart ?? st.text.length)
		st.streamedChars = 0
		setTurnTokens(st.reportedOutputTokens ?? 0)
		discardThinking()
		const abandoned = new Set(st.replyRows)
		if (st.assistantId) abandoned.add(st.assistantId)
		st.replyRows = []
		st.assistantId = null
		// Parts of it already printed cannot be taken back: that reply stays as
		// it was written and the new attempt follows it.
		if (abandoned.size > 0)
			setMessages((prev) =>
				voidReply(
					prev,
					abandoned,
					() => ({
						id: nextId(),
						role: 'system',
						content: DROPPED_REPLY_NOTICE,
						glyph: systemRowStyle('notice').glyph,
						glyphColor: systemRowStyle('notice').color,
					}),
					settledRef.current,
				),
			)
	}
	if (event.kind === 'provider-fallback') {
		st.fellBack = true
		if (event.restart) voidStreamedReply()
	}
	// The refused attempt's partial reply is void once another model answers.
	if (event.kind === 'model-refusal' && event.outcome === 'fallback') voidStreamedReply()
	// The wait notice lasts until the provider answers with anything else.
	if (event.kind === 'provider-wait') {
		const notice = describeProviderWait(
			event,
			st.fellBack ? undefined : scheduleLiveRef.current?.model?.provider,
		)
		providerWaitNoticeRef.current = notice
		setProviderWaitNotice(notice)
		// The failed attempt had already streamed part of a reply and the
		// request starts over: what it showed is void.
		if (event.restart) voidStreamedReply()
	} else if (event.kind === 'hook-status') {
		// A hook's own words for what it is doing, on the same line and with
		// the same lifetime: until anything else arrives.
		const hookNotice: ProviderWaitNotice = { what: event.text }
		providerWaitNoticeRef.current = hookNotice
		setProviderWaitNotice(hookNotice)
	} else if (providerWaitNoticeRef.current !== null) {
		providerWaitNoticeRef.current = null
		setProviderWaitNotice(null)
	}
	const plainOptions = () => ({
		debug: debugRequested(),
		...(previousSessionRef.current?.credentialKind && savedPrefsRef.current
			? {
					credential: {
						providerId: primaryProvider(savedPrefsRef.current).id,
						kind: previousSessionRef.current.credentialKind,
					},
				}
			: {}),
		...(scheduleLiveRef.current?.model?.model
			? { model: scheduleLiveRef.current.model.model }
			: {}),
	})
	if (event.kind === 'tool-start' && event.toolName === SKILL_TOOL_NAME) {
		conversationLearning().skillUsed = true
	}
	const closeAssistant = () => {
		// Before finalising, never after: the tail of a reply is almost
		// always an incomplete block, so a close that did not flush would
		// drop the last paragraph of nearly every answer.
		flushStream(st)
		if (st.assistantId) {
			finalizeMessage(st.assistantId)
			st.assistantId = null
		}
	}
	// Redrawn at most five times a second: a count that changes on every
	// delta would re-render the live region per token for a figure no
	// one reads at that rate. A provider report always lands.
	// A count held back is drawn when the interval ends, so the last one
	// of a burst is never left unshown while the stream goes quiet.
	const noteTokens = (force = false) => {
		const show = () => {
			turnTokensShownAt.current = Date.now()
			setTurnTokens((st.reportedOutputTokens ?? 0) + Math.ceil((st.streamedChars ?? 0) / 4))
		}
		const wait = 200 - (Date.now() - turnTokensShownAt.current)
		if (force || wait <= 0) {
			if (turnTokensTimer.current) clearTimeout(turnTokensTimer.current)
			turnTokensTimer.current = undefined
			show()
		} else if (!turnTokensTimer.current) {
			turnTokensTimer.current = setTimeout(() => {
				turnTokensTimer.current = undefined
				show()
			}, wait)
		}
	}
	if (event.kind === 'delta' || event.kind === 'reasoning') {
		st.streamedChars = (st.streamedChars ?? 0) + event.text.length
		noteTokens()
	} else if (event.kind === 'stream-progress' && event.chars > 0) {
		// A tool call being written counts like any other output.
		st.streamedChars = (st.streamedChars ?? 0) + event.chars
		noteTokens()
	} else if (event.kind === 'usage' && event.outputTokens !== undefined) {
		st.reportedOutputTokens = event.outputTokens
		st.streamedChars = 0
		noteTokens(true)
	}
	if (event.kind !== 'usage' && 'budget' in event && event.budget) {
		const budget = event.budget
		const own = st.lastUsage
		setUsage((previous) => ({
			totalTokens: budget.ownTokens,
			budget,
			cost: {
				...(own?.cost ?? {
					totalCost: 0,
					cacheDiscount: 0,
					unpricedTokens: 0,
				}),
				unpricedTokens:
					(own?.cost.unpricedTokens ?? 0) + Math.max(0, budget.ownTokens - (own?.totalTokens ?? 0)),
			},
			...(own && previous?.context ? { context: previous.context } : {}),
		}))
	}
	switch (event.kind) {
		case 'delta': {
			if (st.pendingFallback) st.pendingFallback.answered = true
			if (takeBackRef.current && event.text.trim().length > 0) takeBackRef.current.answered = true
			if (
				event.messageId &&
				(st.sourceMessageId !== event.messageId ||
					(event.textPart && st.sourceTextPartId !== event.textPart.id))
			) {
				if (st.sourceMessageId !== undefined) {
					closeAssistant()
					// A row of its own on screen, a paragraph of its own in the reply that is copied.
					st.paragraphDue = true
				}
				st.sourceMessageId = event.messageId
				st.sourceTextPartId = event.textPart?.id
			}
			setState('thinking')
			if (event.messageId && event.turnId && st.sessionId) {
				lastAssistantMessage.current = {
					messageId: event.messageId,
					sessionId: st.sessionId,
				}
			}
			setThinking(null)
			if (st.messageTextStart === undefined || st.messageEnded) {
				st.messageTextStart = st.text.length
				st.messageEnded = false
			}
			if (st.paragraphDue && event.text.trim()) {
				st.text = joinText(st.text, event.text)
				st.paragraphDue = false
			} else st.text += event.text
			// Arrived text is drawn at once when the last redraw was long enough ago,
			// and otherwise with the next one: at most about twelve a second however
			// fast it arrives, one timer while something waits, nothing when nothing
			// arrives.
			st.pending = (st.pending ?? '') + event.text
			const pace = paceDecision(Date.now(), st.releasedAt, st.releaseTimer !== undefined)
			if (pace.action === 'flush') flushStream(st)
			else if (pace.action === 'arm') {
				st.releaseTimer = setTimeout(() => {
					st.releaseTimer = undefined
					flushStream(st)
				}, pace.delay)
			}
			break
		}
		case 'tool-start': {
			if (st.pendingFallback) st.pendingFallback.answered = true
			if (takeBackRef.current) takeBackRef.current.answered = true
			turnToolCallsRef.current += 1
			closeAssistant()
			// A call that only looks joins the open counted line; any other call ends
			// it. A shell command does not decide yet: it joins when it ends well, and
			// one that fails, stops or moves to the background ends the line then.
			if (event.fold) readSearchGroup.start(`${event.turnId ?? ''}:${event.toolUseId}`, event.fold)
			else if (
				!(
					(event.toolName === 'bash' || event.toolName === 'powershell') &&
					event.command !== undefined
				)
			)
				readSearchGroup.close()
			setThinking(null)
			setState('tool')
			const waitingAgent =
				event.toolName === 'wait_for_task' && event.taskId
					? subagentsRef.current.find((agent) => agent.taskId === event.taskId)
					: undefined
			const tool: RunningTool = {
				...(waitingAgent
					? {
							taskId: waitingAgent.taskId,
							waitingOn: waitingAgent.description,
						}
					: {}),
				id: event.toolUseId,
				...(event.turnId ? { turnId: event.turnId } : {}),
				toolName: event.toolName,
				activity: event.activity,
				...(event.fold ? { fold: event.fold } : {}),
				label: waitingAgent
					? `Waiting · ${waitingAgent.description}`
					: event.web
						? webCallTitle(event.web)
						: isTaskTool(event.toolName)
							? taskCallLabel(event.toolName)
							: formatToolCall(event.toolName, event.summary, event.standalone),
				startedAt: Date.now(),
				detail: event.detail,
				...(event.command ? { command: event.command } : {}),
				...(event.timeoutMs !== undefined ? { timeoutMs: event.timeoutMs } : {}),
				...(event.proposed ? { proposed: event.proposed } : {}),
				...(event.web ? { web: event.web, progress: webLiveStatus(event.web) } : {}),
			}
			// A call that was asked about already has its row (waiting, or running
			// once it was approved): the start takes it over, in the place it holds.
			activeToolsRef.current = withTakenOverRow(activeToolsRef.current, tool)
			setActiveTools(activeToolsRef.current)
			break
		}
		case 'auto-review':
			setReviewing((now) => {
				const next = new Map(now)
				if (event.status === 'started') next.set(event.toolUseId, event.subject)
				else next.delete(event.toolUseId)
				return next
			})
			break
		case 'tool-progress': {
			const running = activeToolsRef.current
			const index = running.findIndex(
				(tool) =>
					tool.id === event.toolUseId &&
					(event.turnId === undefined || tool.turnId === event.turnId),
			)
			// A terminal event may already have removed this call. Never recreate
			// a live row from late diagnostic state.
			if (index < 0) break
			const updated = withProgress(running[index] as RunningTool, event)
			// A call counted in the group's line stops counting as running there too.
			if (event.ended) readSearchGroup.finish(`${event.turnId ?? ''}:${event.toolUseId}`, [])
			activeToolsRef.current = [...running.slice(0, index), updated, ...running.slice(index + 1)]
			setActiveTools(activeToolsRef.current)
			break
		}
		case 'tool-end': {
			if (isCallNotRun(event.output)) callsNotRunRef.current += 1
			// A background bash call or a monitor creates its job before this
			// event. A job action may also stop one. Re-read the owning session
			// here so the footer and rail update while the model continues.
			if (
				event.toolName === 'bash' ||
				event.toolName === 'powershell' ||
				event.toolName === 'job' ||
				event.toolName === MONITOR_TOOL_NAME
			)
				setJobSnapshot({
					ownerSession: previousSessionRef.current,
					jobs: previousSessionRef.current?.jobs?.() ?? [],
				})
			const running = activeToolsRef.current
			// Match strictly by toolUseId. Never fall back to "the first
			// active tool" — under parallel calls that mis-attributes a
			// result to the wrong call. If no id matches, render the
			// completion on its own (label from the end event itself).
			const i = running.findIndex(
				(tool) =>
					tool.id === event.toolUseId &&
					(event.turnId === undefined || tool.turnId === event.turnId),
			)
			const done = i >= 0 ? running[i] : undefined
			// A call that ran and did more than look may have changed the working folder.
			if (!event.skipped && !done?.fold) app.sidePane.folderChanged()
			// A shell call that opened or changed a pull request links the conversation to it.
			if (event.toolName === 'bash' || event.toolName === 'powershell') {
				const linked = pullRequestOfShellCall({
					command: done?.command,
					output: event.output,
					isError: event.isError,
				})
				const linkedSession = scopeRef.current?.sessionId
				if (linked && linkedSession) {
					pendingPullRequestLinksRef.current = [
						...pendingPullRequestLinksRef.current.filter(
							(item) => item.sessionId !== linkedSession || item.link.url !== linked.url,
						),
						{ sessionId: linkedSession, link: linked },
					]
				}
			}
			if (i >= 0) {
				activeToolsRef.current = [...running.slice(0, i), ...running.slice(i + 1)]
				setActiveTools(activeToolsRef.current)
			}
			// Lifecycle updates own completion rows, even when the model never waits.
			// Keep unknown waits and errors visible; never hide an unrepresented task.
			const inspectableWait =
				done?.taskId &&
				subagentsRef.current.some(
					(agent) =>
						agent.taskId === done.taskId &&
						agent.transcript.some((row) => row.kind === 'assistant' && row.text.trim().length > 0),
				)
			if (!event.isError && inspectableWait && event.toolName === 'wait_for_task') {
				setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
				break
			}
			const representedSuccessfulAgent =
				!event.isError &&
				event.toolName.toLowerCase() === 'agent' &&
				subagentsRef.current.some(
					(agent) =>
						agent.toolUseId === event.toolUseId &&
						(event.turnId === undefined || agent.workflowId === event.turnId),
				)
			// The band above the rail already carries a narrated line, in the
			// parent's own words, from the moment it is written. Printing the
			// call that wrote it would show the same sentence twice, the
			// second time as protocol — the same duplicate-protocol case as
			// the represented Agent call just below, and refused the same
			// way. A REFUSED line keeps its row: nothing reached the screen,
			// and that row is the only thing that says so.
			if (!event.isError && event.toolName === NARRATION_TOOL_NAME) {
				setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
				break
			}
			if (representedSuccessfulAgent) {
				// The automatic panel already owned this successful child from
				// start through settlement. Re-emitting its internal Agent call as
				// a transcript tool row after the panel closes is duplicate protocol,
				// not useful history. Failures remain durable transcript rows.
				setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
				break
			}
			// A call to a tool that does not exist counted as a look when it started;
			// it did no work, so it leaves the line and shows its own error. A command
			// that went to the background leaves it too: it has not finished.
			// One auto mode refused leaves it too, to say why.
			if (
				event.unknownTool ||
				event.shell?.background === true ||
				autoRefusalOf(event) !== undefined
			)
				readSearchGroup.retract(`${event.turnId ?? ''}:${event.toolUseId}`)
			const built = toolEndRows(event, done, {
				...(done ? { elapsedMs: Date.now() - done.startedAt } : {}),
				hasPlan: tasksRef.current.length > 0,
				cwd: ctxRef.current.cwd,
				stoppedByPerson: stoppedAtPromptRef.current.delete(event.toolUseId),
				...(sizeGuidelineLabel(ctxRef.current.workflow?.sizeGuideline) !== undefined
					? {
							workflowSizeGuideline: ctxRef.current.workflow?.sizeGuideline as string,
						}
					: {}),
			})
			if (built.kind === 'task-block') {
				// The list lives under the working line and updates there; it is
				// printed once, when the turn ends.
			} else if (built.kind === 'rows') {
				const only = built.rows.length === 1 ? built.rows[0] : undefined
				// A look that succeeded, and a shell command that ended well, are kept
				// in the open counted line; anything else (a failure, a refusal, a
				// call whose line is already settled) is a row of its own, which
				// also ends the line.
				const memberKey = `${event.turnId ?? ''}:${event.toolUseId}`
				const command = only?.group?.commands[0]
				let kept = false
				if (only?.group !== undefined) {
					if (command !== undefined) {
						readSearchGroup.start(
							memberKey,
							{ kind: 'run', command, ...(only.group.cell ? { cell: only.group.cell } : {}) },
							only.detail ?? [],
						)
						kept = true
					} else {
						kept = readSearchGroup.finish(memberKey, only.detail ?? [], only.group.pictures)
					}
				}
				// A generated image is turn output: it lands after the answer text, not before it.
				if (!kept && event.toolName === GENERATE_IMAGE_TOOL && !event.isError)
					turnOutputRowsRef.current.push(...built.rows)
				else if (!kept)
					for (const row of built.rows)
						pushRow(countedMonitorRow(row, monitorEventRowsRef.current?.delivered))
				// A job can end before the row of its call is written.
				const jobId = event.shell?.background ? event.shell.jobId : undefined
				const ended = jobId
					? previousSessionRef.current?.jobs?.().find((job) => job.id === jobId)
					: undefined
				if (ended && ended.status !== 'running') {
					const events = monitorEventRowsRef.current?.delivered(ended.id)
					setMessages((rowsNow) =>
						rowsNow.map((message) => endedBackgroundRow(message, ended, events)),
					)
				}
			}
			setState(activeToolsRef.current.length > 0 ? 'tool' : 'thinking')
			break
		}
		case 'usage':
			// The model's response is over (the kernel reports its spend after the
			// last delta): commit what it wrote now. Left open until the turn
			// settles, the tail of a reply stays held back for as long as the turn
			// waits on background agents, and their notices print above it.
			closeAssistant()
			st.lastUsage = event
			// A subscription window this reply's vendor warns about is said before it refuses.
			void terminalLimits.warnings().then((lines) => {
				// For the person only: a command the model runs meanwhile never gets it.
				const capture = commandCaptureRef.current
				commandCaptureRef.current = null
				for (const line of lines) {
					pushMessage('system', line)
					raiseWarningRef.current('Usage limit', line)
				}
				commandCaptureRef.current = capture
			})
			// A window Namzu had to guess is said once, in plain words, with the setting that fixes it.
			if (
				event.windowSource === 'default' &&
				event.contextWindowTokens !== undefined &&
				!windowGuessNotedRef.current.has(replyModelRef.current ?? '')
			) {
				windowGuessNotedRef.current.add(replyModelRef.current ?? '')
				pushMessage('system', windowGuessLine(event.contextWindowTokens))
			}
			// What the cache and context look like after this call; the idle
			// compactor decides from it when the turn is over.
			idleCompaction.compactor.recordCall(event.cache)
			idleCompaction.contextTokens.current = event.contextTokens
			setUsage({
				totalTokens: event.totalTokens,
				...(event.budget ? { budget: event.budget } : {}),
				cost: event.cost,
				...(event.contextTokens !== undefined && event.contextWindowTokens !== undefined
					? {
							context: {
								tokens: event.contextTokens,
								measured: event.contextMeasuredBy === 'provider',
								windowTokens: event.contextWindowTokens,
								...(event.windowSource ? { windowSource: event.windowSource } : {}),
								...(event.providerCompactTokens !== undefined
									? { providerCompactTokens: event.providerCompactTokens }
									: {}),
							},
						}
					: {}),
			})
			break
		case 'stream-progress':
			// Arguments being written, or the message finished: thinking is over.
			setThinking(null)
			if (event.ended) {
				// The whole message is here: draw it, and start counting rows for the next.
				flushStream(st)
				st.endedWithText = st.assistantId !== null || (st.replyRows?.length ?? 0) > 0
				st.replyRows = []
				st.messageEnded = true
			}
			break
		case 'reasoning': {
			if (event.done) {
				setThinking(null)
				break
			}
			thinkingForNextRowRef.current += event.text
			setState('thinking')
			// The last line only, bounded: a screen-wide row that changes as
			// the model writes is a spinner with words, not a transcript.
			setThinking((prev) => {
				const joined = `${prev ?? ''}${event.text}`
				const lastLine = joined.slice(joined.lastIndexOf('\n') + 1)
				return lastLine.length > 160 ? `…${lastLine.slice(-159)}` : lastLine
			})
			break
		}
		case 'task': {
			// The live region owns the checklist while the turn runs; the
			// transcript gets it once, when the turn ends (task-activity.ts).
			const item: TaskListItem = {
				id: event.taskId,
				subject: event.subject,
				status: event.status,
				...(event.blockedBy
					? { blockedBy: event.blockedBy }
					: (() => {
							const known = tasksRef.current.find((task) => task.id === event.taskId)?.blockedBy
							return known ? { blockedBy: known } : {}
						})()),
				...(event.activeForm
					? { activeForm: event.activeForm }
					: (() => {
							const known = tasksRef.current.find((task) => task.id === event.taskId)?.activeForm
							return known ? { activeForm: known } : {}
						})()),
			}
			// A reply in progress ends here, as it does at a tool call, so
			// the block lands after the text that led to it.
			closeAssistant()
			let operation: TaskOperation | null
			if (event.removed) {
				// Removed from the plan: it leaves the checklist, and the block
				// says so, rather than drawing it as still open.
				const next = removeTask(tasksRef.current, item.id, item.subject)
				operation = next.operation
				tasksRef.current = next.tasks
			} else {
				const previous = tasksRef.current.find((task) => task.id === item.id)
				operation = taskOperationFor(previous, item)
				tasksRef.current = upsertTask(tasksRef.current, item)
			}
			const checklist = tasksRef.current
			setTasks(checklist)
			if (operation && !event.removed) setChecklistExpanded(true)
			// No block per update: the list is drawn under the working line while
			// the turn runs, and printed once, as it ended, when the turn ends.
			if (operation) st.planChanged = true
			break
		}
		case 'job':
			// The session listener normally painted this at exit time. A host
			// without that listener still gets the kernel event; never paint twice.
			if (wakeLedgerRef.current.markJobShown(event.jobId)) {
				const row = jobExitRow(event)
				pushMessage('system', row.text, false, '●', undefined, row.color, row.meta)
			}
			break
		case 'context':
			// Into the TRANSCRIPT, not a status line. A status indicator is
			// present while nothing is happening and gone afterwards, so
			// someone reading back could not tell whether the gap they are
			// looking at was compacted. The event is a fact about the
			// conversation and belongs in its record.
			// Tool-result clearing is tallied for /context and never drawn;
			// the summary that follows a clearing pass that was not enough
			// shows as a live "Compacting conversation…" line meanwhile.
			setSummarising(event.compacting === true)
			if (event.row === 'compacted') {
				setContextHidden(true)
				pushMessage(
					'system',
					event.text,
					false,
					CLOSING_GLYPH,
					event.detail,
					tokenColor('text.muted'),
					COMPACTED_HINT,
					'summary',
				)
			} else if (event.row !== 'hidden') {
				pushSystem(event.row === 'warning' ? 'warning' : 'notice', event.text)
				if (event.row === 'warning') raiseWarningRef.current('Conversation', event.text)
			}
			if (event.shed) {
				setCompactionTally((tally) => ({
					passes: tally.passes + 1,
					clearedResults: tally.clearedResults + (event.cleared ?? 0),
					stubbedNarrations: tally.stubbedNarrations + (event.stubbed ?? 0),
					summaries: tally.summaries + (event.summarised ? 1 : 0),
					reclaimedTokens: tally.reclaimedTokens + (event.reclaimedTokens ?? 0),
				}))
			}
			break
		case 'computer-backend-notice':
			pushSystem('notice', event.text)
			break
		case 'hook-notice':
			pushSystem(event.halted ? 'warning' : 'notice', event.text)
			if (event.halted) raiseWarningRef.current('Hooks', event.text)
			break
		case 'provider-fallback':
			// The transcript, for the reason compaction is in the transcript
			// and one stronger: a status line is gone the moment the next
			// thing happens, and someone reading back a session needs to know
			// which answers came from the provider they picked and which did
			// not. A swap is a permanent fact about this turn.
			pushSystem('warning', event.text)
			raiseWarningRef.current('Provider', event.text)
			break
		case 'model-refusal': {
			st.refusalRowShown = true
			const detail = refusalDetail(event)
			if (event.outcome === 'fallback' && event.fallbackModel) {
				refusalFallbackActiveRef.current = true
				// Said when the other model has answered, not before.
				st.pendingFallback = {
					row: describeModelRefusal({ ...event, auto: autoActiveRef.current }),
					detail,
					model: event.fallbackModel,
				}
				break
			}
			pushSystem('warning', describeModelRefusal(event), detail.length > 0 ? { detail } : undefined)
			raiseWarningRef.current('Model', describeModelRefusal(event))
			break
		}
		case 'transcript-writes':
			pushSystem(
				event.state === 'working' ? 'notice' : 'warning',
				describeTranscriptWrites(event.state),
			)
			if (event.state !== 'working')
				raiseWarningRef.current('Conversation', describeTranscriptWrites(event.state))
			break
		case 'memory-recalled': {
			const held = st.memoryRow?.memories ?? []
			const memories = mergeUsedMemories(held, event.memories)
			const row = memoryUsedRow(memories)
			if (!row || memories.length === held.length) break
			if (st.memoryRow) {
				const rowId = st.memoryRow.id
				setMessages((prev) =>
					prev.map((m) =>
						m.id === rowId ? { ...m, content: row.content, detail: row.detail } : m,
					),
				)
				st.memoryRow = { id: rowId, memories }
				break
			}
			const style = systemRowStyle('notice')
			const rowId = pushMessage(
				'system',
				row.content,
				false,
				style.glyph,
				row.detail,
				style.color,
				row.hint,
				'summary',
			)
			st.memoryRow = { id: rowId, memories }
			break
		}
		case 'capability-warning':
			raiseWarningRef.current('Model', event.text)
			pushSystem(
				'warning',
				withDebugDetail(
					describeCapabilityNotice({
						capability: event.capability,
						...(event.contentSource ? { contentSource: event.contentSource } : {}),
						providerId: event.providerId,
						...(event.model ? { model: event.model } : {}),
					}),
					event.text,
					debugRequested(),
				),
			)
			break
		case 'history-repair':
			pushSystem(
				'notice',
				withDebugDetail(
					describeHistoryRepairNotice({
						source: event.source,
						duplicateResults: event.duplicateResults,
						orphanedResults: event.orphanedResults,
						interruptedCalls: event.interruptedCalls,
						...(event.neverRanCalls !== undefined ? { neverRanCalls: event.neverRanCalls } : {}),
						...(event.rejectedImages !== undefined ? { rejectedImages: event.rejectedImages } : {}),
						...(scheduleLiveRef.current?.model?.provider
							? { providerId: scheduleLiveRef.current.model.provider }
							: {}),
					}),
					event.text,
					debugRequested(),
				),
			)
			break
		case 'done': {
			// A reply that came through ends the run of tries a pause was making.
			autoResumeAttemptRef.current = 0
			limitHitsRef.current = 0
			limitTriesRef.current = 0
			selfMendingPauseRowRef.current.forget()
			setSummarising(false)
			// Persistence and memory use the settled answer, not concatenated
			// commentary deltas. The transcript keeps each visible part above.
			if (event.text !== undefined) st.text = event.text
			st.turnRecord = event.outcome
			// `turn_completed` is not synonymous with success: budgets,
			// cancellation and output guardrails arrive through this event too.
			// Missing remains a normal end for older producers, matching the
			// headless command's compatibility rule.
			st.completed = event.stopReason === undefined || event.stopReason === 'end_turn'
			st.outcome =
				event.stopReason === 'cancelled' ? 'cancelled' : st.completed ? 'completed' : 'stopped'
			st.notification = {
				kind: 'turn-settled',
				outcome: st.completed ? 'completed' : 'stopped',
			}
			closeAssistant()
			if (turnOutputRowsRef.current.length > 0) {
				const held = turnOutputRowsRef.current
				turnOutputRowsRef.current = []
				for (const row of held) pushRow(row)
			}
			if (st.pendingFallback) {
				const pending = st.pendingFallback
				st.pendingFallback = undefined
				// Only a fallback that produced a reply gets the credit: a limit
				// stop right after the retry, before it answered, claims nothing.
				if (
					pending.answered === true &&
					event.stopReason !== 'refused' &&
					event.stopReason !== 'cancelled' &&
					event.stopReason !== 'error'
				) {
					pushSystem(
						'warning',
						pending.row,
						pending.detail.length > 0 ? { detail: pending.detail } : undefined,
					)
					raiseWarningRef.current('Model', pending.row)
					st.answeredFallbackModel = pending.model
				}
			}
			// A plain No stopped this turn: say so once, under the calls it left.
			const stoppedByReview = refusalEndedTurnRef.current || checkStoppedTurnRef.current
			if (refusalEndedTurnRef.current) {
				refusalEndedTurnRef.current = false
				if (event.stopReason === 'cancelled') {
					const row = interruptionRow({ callRunning: false })
					pushMessage('system', row.content, false, row.glyph, undefined, row.color)
				}
			}
			checkStoppedTurnRef.current = false
			// A turn stopped by a refusal or a missing verdict has no closing text
			// from the model: say what was done and what is left.
			if (stoppedByReview && event.stopReason === 'cancelled') {
				st.queuePauseOutcome = 'stopped'
				pushSystem(
					'notice',
					stoppedTurnLine({ outcome: event.outcome, notRun: callsNotRunRef.current }),
				)
			}
			// A refusal row already said it, with the model and the provider's
			// own words; saying it again as a stop line would double it.
			const stopNotice =
				event.stopReason === 'refused' && st.refusalRowShown
					? undefined
					: describeTurnStop(event.stopReason, event.budget)
			if (stopNotice) pushSystem('warning', stopNotice)
			// What the turn changed and what checked it, from the kernel's own
			// record of its calls: one quiet line, and none for a turn that
			// changed nothing.
			// A turn the record cannot judge, or that was not checked, says nothing.
			const outcomeText = outcomeNotice(event.outcome, ctxRef.current.cwd)
			if (outcomeText) pushSystem('notice', outcomeText)
			// Under it, once, when the answer said a check passed and the record
			// disagrees. Shown only; the model is not told and nothing blocks.
			const claimLine = claimMismatchLine(event.claimMismatch)
			if (claimLine) pushSystem('notice', claimLine)
			// The model handed the task back to a person: the kernel says so and why,
			// then the model's own sentences, labelled as the model's.
			const handed = handedBackLines(event.handedBack)
			if (handed) {
				pushSystem('warning', handed.line)
				for (const line of handed.model) pushSystem('notice', line)
			}
			// A goal confirmed by the record says which of the three ways it ended.
			const goalLine = goalEndingLine(event.goalEnding)
			if (goalLine)
				pushSystem(event.goalEnding?.ending === 'not-confirmed' ? 'warning' : 'notice', goalLine)
			if (st.startedAt !== undefined) {
				const since = st.startedAt
				const delegated = subagentsRef.current.filter(
					(agent) =>
						agent.replayed !== true && !isWorkflowRunAgent(agent) && agent.startedAt >= since,
				)
				// A turn that delegated always says what its agents came to; one
				// that did not closes with its time only when it finished, since
				// a stop or a cancellation has already said how it ended.
				const pausedMs = pauseClockRef.current.total(Date.now()) - (st.pausedAtStart ?? 0)
				// Background agents still running: the turn is over, its closing line
				// waits for them (`Waiting for N background agents to finish` until
				// they end), and counts the wait.
				if (
					pendingBackgroundAgents(delegated, isWorkflowRunAgent).length > 0 &&
					(st.completed || st.outcome === 'completed')
				) {
					const earlier = closingWaitRef.current
					closingWaitRef.current = {
						since: earlier?.since ?? since - (st.workedBeforeMs ?? 0),
						pausedMs: (earlier?.pausedMs ?? 0) + pausedMs,
						lastEndedAt: Date.now(),
					}
					setClosingWaitVersion((version) => version + 1)
				}
				const stillRunning = closingWaitRef.current === null ? runningBackgroundNow() : 0
				const closing =
					closingWaitRef.current === null && (delegated.length > 0 || st.completed)
						? settleLine(
								Date.now() - since - pausedMs + (st.workedBeforeMs ?? 0),
								delegated,
								new Date(),
								undefined,
								showTurnDurationRef.current,
								stillRunning,
							)
						: undefined
				// The workflows this turn ran are over: each says how it ended once.
				for (const agent of delegated) endedWorkflowTurnsRef.current.add(agent.workflowId)
				flushWorkflowNotices()
				// The plan as the turn left it, before the closing line, once.
				if (st.planChanged && tasksRef.current.length > 0) {
					writeTaskBlock(st, null, tasksRef.current)
					st.planChanged = undefined
				}
				if (closing)
					pushMessage('system', closing, false, CLOSING_GLYPH, undefined, tokenColor('text.muted'))
				// Auto mode decided something for the person this turn: say so once, quietly.
				const tally = session?.autoMode?.takeTally?.()
				const tallyLine = tally ? autoTallyLine(tally) : undefined
				if (tallyLine)
					pushMessage(
						'system',
						tallyLine,
						false,
						CLOSING_GLYPH,
						undefined,
						tokenColor('text.muted'),
					)
			}
			// A save the operator asked for in words takes the place of
			// the proposal to save it.
			if (!triggerFollowUpsRef.current?.(st, st.completed ? 'completed' : 'stopped'))
				offerSkillSuggestion(st)
			break
		}
		case 'paused':
			setSummarising(false)
			// Paused is a recoverable SDK verdict, not success and not failure.
			// Conversation evidence has no paused member, so it records the
			// truthful coarse outcome (`stopped`) while queue copy retains the
			// distinction the operator acts on.
			closeAssistant()
			st.outcome = 'stopped'
			st.queuePauseOutcome = 'paused'
			st.notification = { kind: 'turn-settled', outcome: 'stopped' }
			triggerFollowUpsRef.current?.(st, 'paused')
			if (event.handoff) {
				// Nothing failed and nothing needs approving: a tool needs the
				// operator to do something first. Continuing is one key.
				const browser = browserControlRef.current
				const browserStatus = browser?.status()
				const browserNotice = describeBrowserHandoff(event.handoff, browserStatus)
				// Without a window the sign-in happens in `namzu browser
				// login`, which needs the profile this session holds.
				if (browserNotice && browser && browserStatus?.headless) void browser.release()
				pushSystem('warning', browserNotice ?? describePlainInterruption(event, plainOptions()))
				pausedTurnMayBeWaitingRef.current = true
				setHandoffPark({
					turnId: event.turnId,
					reason: event.handoff.reason,
					...(browserNotice &&
					browserStatus &&
					!browserStatus.headless &&
					event.handoff.detail?.cause !== 'http-auth'
						? { browserSignIn: true }
						: {}),
				})
			} else {
				const risk = event.providerError?.replayRisk
				// Still owed when this try brought nothing either.
				const cutReply =
					st.droppedNotice || risk === 'shown_text' || (risk === 'hosted_tool' && st.endedWithText)
						? ({ cutReply: true } as const)
						: {}
				// Enter on an empty composer continues it, like a tool's pause;
				// typing a new message moves on and /resume stays available.
				// A connection that would not hold passes by itself, so the pause
				// tries again on a schedule until the person stops it. A usage limit
				// the service gave a time for is waited out the same way, a few times.
				const named = risk === 'hosted_tool' ? undefined : retryAfterMs(event)
				const limited = named !== undefined && classifyInterruption(event) === 'rate_limit'
				const attempt = autoResumeAttemptRef.current + 1
				// Switched off, a limit is not waited for and the pause says to press Enter.
				const waitsOut = limited && waitsOutLimits(ctxRef.current.tui)
				const gaveUp = waitsOut && limitHitsRef.current >= LIMIT_CONTINUE_CAP
				// A limit is waited until the time it names; a lost connection keeps its schedule.
				const at =
					Date.now() +
					(limited
						? Math.max(named, LIMIT_FLOOR_MS)
						: autoResumeDelayMs(attempt - limitTriesRef.current))
				if (st.ownPrompt) ownPausedRef.current = { turnId: event.turnId, prompt: st.ownPrompt }
				const goesOn = !gaveUp && (limited ? waitsOut : isSelfMending(event))
				const provider = savedPrefsRef.current
					? primaryProvider(savedPrefsRef.current).id
					: undefined
				const limitedAccount =
					sessionAccountRef.current?.id ?? (provider ? `${provider}:default` : undefined)
				const pauseText = describePlainInterruption(event, {
					...plainOptions(),
					...(goesOn && limited ? { continuesAt: moment(at, Date.now()) } : {}),
					...(gaveUp ? { stoppedContinuing: true } : {}),
				})
				// One row for the whole run of tries: a later pause rewrites it, also the one
				// that gives up, so no earlier time is left standing.
				const rowId =
					goesOn || gaveUp
						? selfMendingPauseRowRef.current.reusable(
								autoResumeAttemptRef.current,
								new Set(messagesLiveRef.current.map((row) => row.id)),
							)
						: null
				if (rowId !== null) {
					setMessages((rows) =>
						rows.map((row) => (row.id === rowId ? { ...row, content: pauseText } : row)),
					)
				}
				if (goesOn) {
					if (rowId === null) {
						selfMendingPauseRowRef.current.remember(pushSystem('warning', pauseText))
					}
					autoResumeAttemptRef.current = attempt
					if (limited) {
						limitHitsRef.current += 1
						limitTriesRef.current += 1
					}
					setHandoffPark({
						turnId: event.turnId,
						autoResume: {
							attempt,
							at,
							...(limited ? { named: true as const } : {}),
							...(limited && limitedAccount ? { account: limitedAccount } : {}),
						},
						...cutReply,
					})
				} else {
					selfMendingPauseRowRef.current.forget()
					if (rowId === null) pushSystem('warning', pauseText)
					setHandoffPark({ turnId: event.turnId, ...cutReply })
				}
			}
			break
		case 'error':
			setSummarising(false)
			closeAssistant()
			st.outcome = event.message === 'aborted' ? 'cancelled' : 'failed'
			triggerFollowUpsRef.current?.(st, st.outcome)
			if (event.message !== 'aborted') {
				st.notification = { kind: 'turn-settled', outcome: 'failed' }
				pushSystem('error', describePlainInterruption(event, plainOptions()))
				if (isSpentAllowance(event))
					accountActionsRef.current?.noteSpentAllowance(
						event,
						// A tool the service ran itself is not run again without the person.
						st.ownPrompt && event.providerError?.replayRisk !== 'hosted_tool'
							? st.recorded === false
								? st.ownPrompt
								: {
										...st.ownPrompt,
										...(st.ownPrompt.kind === 'human' ? { repeat: true as const } : {}),
									}
							: undefined,
					)
			} else st.notification = null
			break
	}
}

/** What App hands over, by the names it has there. */
type RunTurnScope = Pick<
	AppScope,
	| 'ctx'
	| 'ctxRef'
	| 'imageReadPolicy'
	| 'mentionAccess'
	| 'lastCompletedOutputRef'
	| 'modelHistoryRef'
	| 'setState'
	| 'session'
	| 'detected'
	| 'currentProvider'
	| 'savedPrefsRef'
	| 'onItsAccount'
	| 'autoActiveRef'
	| 'permissionModeRef'
	| 'bypassAvailableRef'
	| 'reasoningEffortRef'
	| 'turnLimitsOverrideRef'
	| 'reasoningEffortChangesRef'
	| 'hypermodeRef'
	| 'fastModeRef'
	| 'activeSkills'
	| 'mentionSourcesRef'
	| 'wakeLedgerRef'
	| 'snapshotMonitorNotices'
	| 'shellRecordsRef'
	| 'keepShellRecords'
	| 'takeShellRecords'
	| 'leaveShellRecordsWaiting'
	| 'setAsideShellRecordsGoneOn'
	| 'drainOperatorShell'
	| 'markOrphanNoticesDelivered'
	| 'wakeBudgetRef'
	| 'setTasks'
	| 'tasksRef'
	| 'roundQueueRef'
	| 'setQueueSettleVersion'
	| 'setPendingSteers'
	| 'setQueuePause'
	| 'replaceQueued'
	| 'compactingRef'
	| 'accountLists'
	| 'lastHumanTurnRef'
	| 'armedTriggersRef'
	| 'composerShellRef'
	| 'liveStreamRef'
	| 'handoffParkRef'
	| 'setHandoffPark'
	| 'ownPausedRef'
	| 'takeBackRef'
	| 'takenBackTurnRef'
	| 'turnEndRef'
	| 'readSearchGroup'
	| 'abortRef'
	| 'admissionRef'
	| 'activeTurnTokenRef'
	| 'pendingModelSwitchRef'
	| 'setModelSwitchVersion'
	| 'cancelPendingModelSwitch'
	| 'activeTurnInboxRef'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'deferredModelRef'
	| 'refusalFallbackActiveRef'
	| 'replyBeganRef'
	| 'liveModelPickRef'
	| 'permissionResolveRef'
	| 'perCallReviewRef'
	| 'turnOutputRowsRef'
	| 'refusalEndedTurnRef'
	| 'checkStoppedTurnRef'
	| 'callsNotRunRef'
	| 'permissionAsksRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'attachmentRowsFor'
	| 'scheduleRef'
	| 'aside'
	| 'secret'
	| 'conversationMaterializedRef'
	| 'boxContentRef'
	| 'setContextHidden'
	| 'goalActivation'
	| 'runningWorkHoldRef'
	| 'runningWorkHeldRef'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'peersRef'
	| 'unsettledTurnGenerationsRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'exportingRef'
	| 'thinkingForNextRowRef'
	| 'discardThinking'
	| 'pushMessage'
	| 'pushSystem'
	| 'raiseWarningRef'
	| 'triggerContextNow'
	| 'modeReader'
	| 'scheduledReader'
	| 'saveModeIfChanged'
	| 'saveAddedFolders'
	| 'handleAutoModeLimit'
	| 'sendTerminalNotification'
	| 'pauseClockRef'
	| 'flushStream'
	| 'replyCutOffRef'
	| 'movedAsideRef'
	| 'finalizeMessage'
	| 'clearReplyLive'
	| 'returnToBox'
	| 'materializeConversation'
	| 'hydrateSession'
	| 'takeToolServerSwitches'
	| 'showConversationAsItIs'
	| 'flushPullRequestLinks'
	| 'flushGeneratedTitle'
	| 'startGeneratedTitle'
	| 'onPermission'
	| 'turnPermission'
	| 'askQuestion'
	| 'askPlanApproval'
	| 'enterPlanFromTool'
	| 'writeTaskBlock'
	| 'applyEvent'
	| 'askModelSwitchHooks'
	| 'announceModelSwitch'
	| 'idleNotifierRef'
	| 'recapTurnRef'
	| 'awayRecapRef'
	| 'idleCompaction'
>

export async function runTurnIn(app: RunTurnScope, prompt: QueuedPrompt | ResumePrompt) {
	const { ctx, ctxRef, imageReadPolicy, mentionAccess, lastCompletedOutputRef } = app
	const { modelHistoryRef, setState, session, detected, currentProvider, savedPrefsRef } = app
	const { onItsAccount, autoActiveRef, permissionModeRef, bypassAvailableRef } = app
	const { reasoningEffortRef, turnLimitsOverrideRef, reasoningEffortChangesRef } = app
	const { hypermodeRef, fastModeRef, activeSkills, mentionSourcesRef, wakeLedgerRef } = app
	const { snapshotMonitorNotices, shellRecordsRef, keepShellRecords, takeShellRecords } = app
	const { leaveShellRecordsWaiting, setAsideShellRecordsGoneOn, drainOperatorShell } = app
	const { markOrphanNoticesDelivered, wakeBudgetRef, setTasks, tasksRef, roundQueueRef } = app
	const { setQueueSettleVersion, setPendingSteers, setQueuePause, replaceQueued } = app
	const { compactingRef, accountLists, lastHumanTurnRef, armedTriggersRef } = app
	const { composerShellRef, liveStreamRef, handoffParkRef, setHandoffPark, ownPausedRef } = app
	const { takeBackRef, takenBackTurnRef, turnEndRef, readSearchGroup, abortRef } = app
	const { admissionRef, activeTurnTokenRef, pendingModelSwitchRef, setModelSwitchVersion } = app
	const { cancelPendingModelSwitch, activeTurnInboxRef, appLifetime, previousSessionRef } = app
	const { deferredModelRef, refusalFallbackActiveRef, replyBeganRef, liveModelPickRef } = app
	const { permissionResolveRef, perCallReviewRef, turnOutputRowsRef, refusalEndedTurnRef } = app
	const { checkStoppedTurnRef, callsNotRunRef, permissionAsksRef, sessionsRef, scopeRef } = app
	const { attachmentRowsFor, scheduleRef, aside, secret, conversationMaterializedRef } = app
	const { boxContentRef, setContextHidden, goalActivation, runningWorkHoldRef } = app
	const { runningWorkHeldRef, wakeGoalDriver, persistenceTailRef, conversationGenRef } = app
	const { peersRef, unsettledTurnGenerationsRef, hasUnsettledTurn, conversationMutationRef } = app
	const { exportingRef, thinkingForNextRowRef, discardThinking, pushMessage, pushSystem } = app
	const { raiseWarningRef, triggerContextNow, modeReader, scheduledReader } = app
	const { saveModeIfChanged, saveAddedFolders, handleAutoModeLimit } = app
	const { sendTerminalNotification, pauseClockRef, flushStream, replyCutOffRef } = app
	const { movedAsideRef, finalizeMessage, clearReplyLive, returnToBox } = app
	const { materializeConversation, hydrateSession, takeToolServerSwitches } = app
	const { showConversationAsItIs, flushPullRequestLinks, flushGeneratedTitle } = app
	const { startGeneratedTitle, onPermission, turnPermission, askQuestion, askPlanApproval } = app
	const { enterPlanFromTool, writeTaskBlock, applyEvent, askModelSwitchHooks } = app
	const { announceModelSwitch, idleNotifierRef, recapTurnRef, awayRecapRef, idleCompaction } = app

	// A passive queue effect can still hold the previous render's session
	// while a replacement is being committed. Keep FIFO ownership until
	// the render and the resource-owning session agree.
	const pendingAtAdmission = pendingModelSwitchRef.current
	if (prompt.kind !== 'resume' && (pendingAtAdmission || previousSessionRef.current !== session)) {
		replaceQueued([prompt, ...roundQueueRef.current.items()])
		return
	}
	if (!session || !session.hasProvider) {
		pushMessage('system', session?.errorHint ?? 'Agent is not ready yet — give it a moment.')
		return
	}
	takeToolServerSwitches(session)
	if (prompt.kind === 'peer' && prompt.generation !== conversationGenRef.current) {
		pushMessage('system', 'Peer message was not delivered because the conversation changed.')
		return
	}
	if (prompt.kind === 'notice' && prompt.generation !== conversationGenRef.current) return
	// A reply going on from where another stopped, by its saved step or in a new turn.
	const goesOn =
		prompt.kind === 'resume'
			? prompt.turnId
			: prompt.kind === 'notice'
				? prompt.continuesCutReply
				: undefined
	// Rows held for a turn that never reached its done event belong to no turn now.
	turnOutputRowsRef.current = []
	setContextHidden(false)
	const { text: promptText } = prompt
	// A new turn of the person's own supersedes what waited for the limit.
	if (prompt.kind === 'human' && handoffParkRef.current?.spentAllowance) setHandoffPark(null)
	if (prompt.kind === 'human') {
		lastHumanTurnRef.current = prompt
		wakeBudgetRef.current.reset()
	}
	let text = promptText
	let attachments = prompt.kind === 'human' ? prompt.attachments : undefined
	const goalRound = prompt.kind === 'goal' ? prompt.goalRound : undefined
	if (
		prompt.kind === 'goal' &&
		(prompt.generation !== conversationGenRef.current ||
			scopeRef.current?.sessionId !== goalRound?.sessionId ||
			!goalRound ||
			!goalActivation.isArmed(goalRound.sessionId, goalRound))
	) {
		return
	}
	if (prompt.kind === 'goal') {
		// The round the wait released has started: the next round waits afresh.
		runningWorkHoldRef.current.reset()
		runningWorkHeldRef.current = false
	}
	// Reserve the turn synchronously before the first await below. Leaving
	// state idle while the admission read was pending let a second submit
	// start beside it and broke the queue's FIFO ownership.
	setState('thinking')
	// Both awaits below can span an interrupt, a `/clear` or a `/resume`,
	// and neither has an abort controller yet for them to cancel. The
	// token is what they take back instead.
	const admission = { prompt }
	admissionRef.current = admission
	let durableScope: SessionScope | undefined
	try {
		durableScope = await materializeConversation()
	} catch (error) {
		pushSystem(
			'error',
			explainFailure(
				error,
				'This conversation could not be saved. It will continue, but it cannot be resumed later.',
			),
		)
	}
	// A conversation can be closed outside this App after it was opened or
	// resumed. Re-check at the actual turn boundary, before expanding file
	// mentions, recording run evidence, or creating a provider iterator.
	// The persistence helpers repeat the same check at their own boundary;
	// neither read is claimed to serialize a concurrent archive (that needs
	// a store-level lease shared with ProjectManager).
	const destination = conversationMaterializedRef.current
		? (durableScope?.sessionId ?? scopeRef.current?.sessionId ?? null)
		: null
	const turnSessions = sessionsRef.current
	if (turnSessions && destination) {
		try {
			await requireWritableConversation(turnSessions, destination, 'start conversation turn')
			// Another app or terminal may have gone on with this conversation since a `!`
			// command's output began to wait here. Read only when some is waiting.
			if (
				prompt.kind === 'human' &&
				!prompt.automatic &&
				shellRecordsRef.current.some((record) => record.owner === destination)
			) {
				const gone = setAsideShellRecordsGoneOn(
					destination,
					await loadConversation(turnSessions, destination),
					turnSessions,
				)
				if (gone) pushSystem('notice', gone)
			}
		} catch (err) {
			// Taken back meanwhile: the slot is no longer this prompt's.
			if (admissionRef.current !== admission) return
			admissionRef.current = null
			if (prompt.kind === 'goal' && prompt.goalRound) {
				goalActivation.disarm(prompt.goalRound.sessionId, prompt.goalRound)
				wakeGoalDriver()
			}
			pushSystem('error', explainFailure(err, 'Your message was not sent.'))
			setState('idle')
			return
		}
	}
	// A cut reply is closed here, under the writer lease, and only the one that was offered.
	// (A saved step is not closed: it goes on.)
	let continued:
		| { readonly results: Message[]; readonly limits?: TurnGuards; readonly ranMs: number }
		| undefined
	if (prompt.kind === 'notice' && prompt.continuesCutReply) {
		try {
			const cut = await import('./unfinished-reply.js')
			if (turnSessions && destination) {
				continued = await cut.closeCutReply(turnSessions, destination, prompt.continuesCutReply)
				if (!continued && admissionRef.current === admission)
					await showConversationAsItIs(
						turnSessions,
						destination,
						() => admissionRef.current === admission,
					)
			}
		} catch (err) {
			pushSystem('error', explainFailure(err, 'Couldn’t continue this reply.'))
		}
		if (!continued) {
			if (admissionRef.current !== admission) return
			admissionRef.current = null
			// What waited behind this reply was not asked to go out without it.
			if (roundQueueRef.current.items().length > 0) setQueuePause({ outcome: 'stopped' })
			setState('idle')
			return
		}
	}
	// Interrupted, or the conversation changed, while this prompt waited at
	// the boundary. Whoever took the slot back already freed it and said
	// so, and a turn of the new conversation may hold it now; this prompt
	// is dropped rather than begun under that conversation.
	// Held until the message's files and server resources are read below, so that stays
	// something Esc can stop.
	if (admissionRef.current !== admission) return
	if (prompt.kind === 'peer' && !peersRef.current?.takeExact(prompt.generation, prompt.mail.id)) {
		admissionRef.current = null
		setState('idle')
		return
	}
	// What ended is taken now, at admission, so a turn that was already
	// running has had its chance to take it first and nothing is said twice.
	let noticeKind: RuntimeContextMessageKind = 'task-completion'
	// Which background jobs a wake turn's message speaks for, recorded beside its text.
	let noticeOrigins: RuntimeContextOrigin[] = []
	if (prompt.kind === 'notice' && prompt.continuesCutReply) {
		noticeKind = 'reminder'
	} else if (prompt.kind === 'notice') {
		const { ended, jobLines, workflowIds } = wakeLedgerRef.current.takeForWake(session)
		markOrphanNoticesDelivered(workflowIds)
		if (jobLines.length > 0) wakeBudgetRef.current.recordWake()
		// What monitors said is taken now, like the rest: an event the kernel
		// already put in front of the model during a turn was acknowledged
		// and is not here.
		const monitorNotice = session?.monitors?.take()
		if (ended.length === 0 && jobLines.length === 0 && !monitorNotice?.text) {
			admissionRef.current = null
			setState('idle')
			return
		}
		if (ended.length === 0) noticeKind = 'job-exit'
		noticeOrigins = [
			...(monitorNotice?.origins ?? []),
			...(jobLines.length > 0
				? [{ kind: 'job-exit' as const, jobIds: jobLines.map(([id]) => id) }]
				: []),
		]
		text = [
			...ended,
			...(monitorNotice?.text ? [monitorNotice.text] : []),
			...(jobLines.length > 0
				? [`Background jobs that ended:\n${jobList(jobLines.map(([, line]) => line))}`]
				: []),
		].join('\n\n')
	}
	// `@path` mentions: the visible human message keeps the readable token,
	// but the model receives the file contents inlined. An automatic goal
	// prompt is already host-authored context and is never reinterpreted as
	// a file-mention command.
	const named = prompt.kind === 'human' ? mentionSourcesRef.current : NO_MENTION_SOURCES
	// A `!` command's record is output, not words: an `@name` in it names nothing
	// to read.
	const planHandover = prompt.kind === 'human' && prompt.planHandover === true
	const shellRecord = prompt.kind === 'human' && prompt.shell === true
	const filesExpanded: ExpandedMessage =
		prompt.kind === 'human' && prompt.mcpContext !== undefined
			? { sendText: text, attached: [], inlined: prompt.mcpContext }
			: prompt.kind === 'human' && !shellRecord && !planHandover
				? expandMentionsAround(text, prompt.pasted, (clean) =>
						expandFileMentions(clean, ctx.cwd, undefined, named.known, mentionAccess(prompt)),
					)
				: { sendText: text, attached: [] as readonly string[] }
	// Resources a tool server publishes are read here, where waiting is
	// allowed; a message sent into a running turn leaves them as written.
	const mcpGeneration = conversationGenRef.current
	const expanded =
		session?.mcpResources && !shellRecord && !planHandover
			? await attachMentionedResources(
					filesExpanded,
					blankRanges(text, prompt.kind === 'human' ? prompt.pasted : undefined),
					// A message stopped while an earlier one was read asks for and reads no more.
					(server, uri) =>
						(admissionRef.current === admission
							? session.mcpResources?.read(server, uri, appLifetime.signal, (request) =>
									conversationGenRef.current === mcpGeneration
										? onPermission(request)
										: Promise.resolve({ kind: 'reject' as const }),
								)
							: undefined) ?? Promise.resolve(null),
				)
			: filesExpanded
	// Pictures and PDFs named with `@` go with the message itself. The prompt keeps
	// only what was in the box, so taking it back does not attach them twice.
	const mentioned = filesExpanded.media
		? await loadMentionedMedia(ctx.cwd, filesExpanded.media, imageReadPolicy)
		: undefined
	if (mentioned) {
		const held = new Set(attachments?.map((file) => ('data' in file ? file.data : '')))
		const added = mentioned.attachments.filter((file) => 'data' in file && !held.has(file.data))
		if (added.length > 0) attachments = [...(attachments ?? []), ...added]
	}
	// Stopped while they were read: nothing of it was sent.
	if (admissionRef.current !== admission) return
	admissionRef.current = null
	if (conversationGenRef.current !== mcpGeneration || appLifetime.signal.aborted) {
		setState('idle')
		return
	}
	const { sendText, attached, inlined } = expanded
	const historyBeforeTurn = modelHistoryRef.current
	// Sent again after a usage limit: the conversation holds the message already.
	const repeated =
		prompt.kind === 'human' &&
		prompt.repeat === true &&
		historyBeforeTurn.length > 0 &&
		historyBeforeTurn.at(-1)?.role !== 'assistant'
	// File contents are not the operator's words. They travel as their own
	// message, marked as host-supplied, so nothing that reads "what the
	// person said" (the auto-mode classifier above all) reads a file as
	// the person's instruction.
	const fileMessage =
		inlined !== undefined && !repeated
			? createUserMessage(
					inlined,
					undefined,
					prompt.kind === 'human' && prompt.mcpContext !== undefined
						? { type: 'runtime-context', kind: 'host-observation' }
						: fileAttachmentSource(attached.length),
				)
			: undefined
	const plainUserMessage = createUserMessage(
		fileMessage ? text : sendText,
		attachments,
		goalRound
			? {
					type: 'goal-round',
					goalId: goalRound.id,
					objective: goalRound.objective,
					goalRevision: goalRound.revision,
					round: goalRound.round,
					maxGoalRounds: goalRound.maxGoalRounds,
				}
			: shellRecord
				? OPERATOR_SHELL_SOURCE
				: prompt.kind === 'peer'
					? {
							type: 'runtime-context',
							kind: prompt.mail.from.kind === 'person' ? 'person-message' : 'peer-message',
						}
					: prompt.kind === 'notice'
						? {
								type: 'runtime-context',
								kind: noticeKind,
								...(noticeOrigins.length > 0 ? { origins: mergeOrigins(noticeOrigins) } : {}),
							}
						: undefined,
	)
	// The pasted stretches stay at the same offsets: what follows `text` in
	// `sendText` is only appended. They ride on the stored message, so every
	// request, and a resume, frames them the same way.
	const pastedMessage: Message =
		prompt.kind === 'human' && prompt.pasted?.length && plainUserMessage.content.startsWith(text)
			? { ...plainUserMessage, pasted: prompt.pasted }
			: plainUserMessage
	// When the person sent it, and how long after their last message: written once,
	// with the message. Only their own words carry it, never a peer, a notice or a goal round.
	const timeNote =
		prompt.kind === 'human' && !shellRecord
			? messageTimeNote({
					now: plainUserMessage.timestamp ?? Date.now(),
					previous: previousSentAt(historyBeforeTurn),
				})
			: undefined
	const userMessage: Message = timeNote ? { ...pastedMessage, timeNote } : pastedMessage
	// What `!` commands printed since the last message goes in ahead of this one.
	// The person's message only: a wake, a peer's mail or a goal round leaves them waiting.
	const carriedShellRecords =
		prompt.kind === 'human' && !prompt.automatic && !repeated ? takeShellRecords() : []
	if (prompt.kind === 'human' && prompt.automatic) leaveShellRecordsWaiting()
	const shellMessages = carriedShellRecords.map((record) =>
		createUserMessage(record.text, undefined, OPERATOR_SHELL_SOURCE),
	)
	const priorForSdk: Message[] = [
		...historyBeforeTurn,
		// What the cut reply's calls answered before it could write their messages.
		...(continued?.results ?? []),
		...shellMessages,
		...(repeated ? [] : [userMessage]),
		...(fileMessage ? [fileMessage] : []),
	]
	const closeStoppedReply = async (): Promise<void> => {
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		if (!sessions || !scope || !conversationMaterializedRef.current || !session?.abandonTurn) return
		const providerPause = await closableProviderPause(sessions, scope.sessionId)
		const unanswered = providerPause
			? undefined
			: (await scheduleRef.current?.isParked())
				? undefined
				: await unansweredReviewPark(sessions, scope.sessionId)
		const stopped = providerPause ?? unanswered
		if (!stopped) return
		// Its unknown usage stays on the ledger; the failed message stays in
		// what the provider is shown, as in the desktop app.
		await session.abandonTurn(
			stopped.turnId as TurnId,
			unanswered
				? 'The session ended while the questions about its tool calls were open; the operator went on with a new message.'
				: 'The operator went on with a new message instead of retrying.',
		)
		setHandoffPark(null)
	}
	// Reserved before the turn begins, so everything that refers to this
	// turn — its goal-round authority above all — names it from the start.
	const turnId = prompt.kind === 'resume' ? prompt.turnId : generateTurnId()
	let userEchoId: string | undefined
	let userEchoTagId: string | undefined
	// The composer triggers the operator armed for this message, checked
	// again now: the mode or the session may have changed while it waited
	// in the queue. None of them changes the operator's words.
	// A reply that goes on keeps what was armed for its message, while this program ran it.
	const armed = armedTriggersRef.current
	const requestedTriggers =
		prompt.kind === 'human'
			? (prompt.triggers ?? [])
			: goesOn !== undefined && armed?.turnId === goesOn
				? armed.triggers
				: []
	const triggerContext = triggerContextNow()
	const turnTriggers = requestedTriggers.filter(
		(id) => triggerUnavailable(id, triggerContext) === undefined,
	)
	const pinnedEffort = triggerEffort(turnTriggers, session.reasoningEffortLevels)
	armedTriggersRef.current = { turnId, triggers: requestedTriggers }

	if (prompt.kind === 'resume') {
		// What was said before it stopped is already in the conversation.
	} else if (prompt.kind === 'peer') {
		pushSystem('notice', peerMailLabel(prompt.mail))
	} else if (prompt.kind === 'notice') {
		// The closing line for what ended is already in the conversation; the
		// model's report is what follows it. Nothing is added here.
	} else if (prompt.kind === 'human' && prompt.shell) {
		// The operator's `!` row and its output are already on screen.
	} else if (goalRound) {
		pushSystem(
			'notice',
			goalRoundHeadline(goalRound.round, {
				...(goalRound.tokensUsed !== undefined ? { tokens: goalRound.tokensUsed } : {}),
				...(goalRound.costUsd !== undefined ? { costUsd: goalRound.costUsd } : {}),
			}),
			{ continuation: goalRound.objective },
		)
	} else if (repeated) {
		pushMessage('system', 'Trying your message again…')
	} else {
		userEchoId = pushMessage(
			'user',
			// What the operator typed: a command that composes the model's
			// message shows the command, not the rewrite.
			prompt.kind === 'human' ? (prompt.recallText ?? chipPastedRanges(text, prompt.pasted)) : text,
			false,
			undefined,
			undefined,
			undefined,
			humanPromptMeta(attached.length),
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			attachmentRowsFor(prompt.kind === 'human' ? (prompt.recallText ?? text) : text, attachments),
		)
		const tagLine = transcriptTagLine(turnTriggers, {
			effort: pinnedEffort,
			steered: false,
		})
		if (tagLine) userEchoTagId = pushSystem('notice', tagLine)
		for (const note of [...(filesExpanded.notes ?? []), ...(mentioned?.notes ?? [])]) {
			pushSystem('warning', note)
			raiseWarningRef.current('Attachments', note)
		}
		for (const id of requestedTriggers) {
			const reason = triggerUnavailable(id, triggerContext)
			if (reason) pushSystem('notice', notAppliedLine([triggerDefinition(id).label], reason))
		}
	}
	// A plan is scoped to the request it was made for. Cleared here, at
	// the start of the next one, rather than when the previous turn
	// ended: a finished list stays on screen until the operator moves on,
	// which is the moment it has told them everything it can. A reply that goes on is
	// the same request still.
	if (goesOn === undefined) {
		setTasks([])
		tasksRef.current = []
	}
	// The model interleaves text → tool → text across iterations; `applyEvent`
	// renders each one in order.
	clearReplyLive()
	discardThinking()
	const st: StreamState = {
		...(prompt.kind === 'human' && !prompt.automatic
			? { ownPrompt: prompt }
			: prompt.kind === 'resume' && ownPausedRef.current?.turnId === prompt.turnId
				? { ownPrompt: ownPausedRef.current.prompt }
				: {}),
		assistantId: null,
		startedAt: Date.now(),
		pausedAtStart: pauseClockRef.current.total(Date.now()),
		text: '',
		conversationMessages: undefined,
		pending: '',
		completed: false,
		outcome: null,
		sessionId: destination,
		notification: null,
		...(prompt.kind === 'resume' ? { droppedNotice: prompt.cutReply } : {}),
		...((prompt.kind === 'human' && !shellRecord) || goesOn !== undefined
			? {
					learning: createTurnActivity(),
					// What was asked: what was typed now, or what the reply going on answers.
					request:
						goesOn === undefined
							? prompt.text
							: (historyBeforeTurn.map(wordsOf).filter(Boolean).at(-1) ?? ''),
					...(prompt.kind === 'human' && prompt.skillFlow ? { skillFlow: true } : {}),
					startedInPlanMode: permissionModeRef.current === 'plan',
				}
			: {}),
		followUps: turnTriggers.filter((id) => triggerDefinition(id).scope === 'after-turn'),
		contextTexts: triggerContextTexts(turnTriggers),
	}
	liveStreamRef.current = st
	// What the reply going on answers: a token target set there holds for the rest of it.
	let answered: Message | undefined
	if (goesOn !== undefined && turnSessions && destination) {
		const read = await readConversationRecords(turnSessions, destination, 'tolerant').catch(
			() => undefined,
		)
		answered = read
			? await (await import('./unfinished-reply.js')).askedOf(
					turnSessions,
					destination,
					read.records,
					goesOn,
				)
			: undefined
		// A cut reply's time was read before it was closed: the closing record is written now.
		st.workedBeforeMs = continued?.ranMs ?? (read ? ranMs(read.records, goesOn) : 0)
	}
	// A skill activated with /skills <name> stays in the prompt of every
	// later conversation too; a turn run under one already used a skill.
	if (st.learning && activeSkills.length > 0) st.learning.skillUsed = true
	const ac = prompt.kind === 'resume' ? prompt.controller : new AbortController()
	const turnToken = prompt.kind === 'resume' ? prompt.token : {}
	let abnormalTerminal:
		| {
				token: object
				continuationEpoch: number
				outcome: QueuePauseOutcome
		  }
		| undefined
	const markNonGoalAbnormal = () => {
		const outcome = st.queuePauseOutcome ?? st.outcome
		if (
			prompt.kind === 'goal' ||
			abnormalTerminal !== undefined ||
			(outcome !== 'failed' && outcome !== 'stopped' && outcome !== 'paused')
		)
			return
		abnormalTerminal = {
			token: turnToken,
			continuationEpoch: roundQueueRef.current.epoch(),
			outcome,
		}
	}
	abortRef.current = ac
	replyCutOffRef.current = false
	movedAsideRef.current.clear()
	refusalEndedTurnRef.current = false
	checkStoppedTurnRef.current = false
	callsNotRunRef.current = 0
	activeTurnTokenRef.current = turnToken
	takeBackRef.current =
		userEchoId !== undefined && prompt.kind === 'human' && isRecallableHumanPrompt(prompt)
			? {
					token: turnToken,
					rowIds: userEchoTagId !== undefined ? [userEchoId, userEchoTagId] : [userEchoId],
					prompt,
					answered: false,
				}
			: null
	// Where this turn will be saved, and which transcript its rows belong
	// to. Both fixed HERE, at the one moment they are knowable.
	//
	// `/resume` can land between this line and the `finally` below, and
	// `abort()` returns long before the loop unwinds — so after a mid-turn
	// switch the finally ALWAYS runs on the far side of it. Reading
	// `scopeRef.current` down there wrote this turn into whichever
	// conversation happened to be open when it finished, and that record
	// outlives the process. A string captured now cannot be reassigned by
	// anyone.
	const turnGeneration = conversationGenRef.current
	unsettledTurnGenerationsRef.current.set(turnToken, turnGeneration)
	const stillHere = (): boolean => conversationGenRef.current === turnGeneration
	const requestModelSwitch = async (
		request: ModelSwitchRequest,
		requestSignal?: AbortSignal,
	): Promise<ModelSwitchOutcome> => {
		if (
			!currentProvider ||
			!stillHere() ||
			ac.signal.aborted ||
			requestSignal?.aborted ||
			appLifetime.signal.aborted ||
			activeTurnTokenRef.current !== turnToken ||
			previousSessionRef.current !== session
		) {
			return {
				kind: 'rejected',
				reason: 'The requesting turn is no longer active.',
			}
		}
		const accepted = pendingModelSwitchRef.current
		if (
			accepted?.turnToken === turnToken &&
			!accepted.signal.aborted &&
			accepted.selection?.model === request.model.trim() &&
			(!request.provider || accepted.selection.id === request.provider.trim())
		) {
			return { kind: 'pending', selection: accepted.selection }
		}
		// A later request supersedes an earlier lookup even if its model list
		// resolves first. Cancellation never changes the active provider.
		cancelPendingModelSwitch()
		const controller = new AbortController()
		const pending: PendingModelSwitch = {
			turnToken,
			generation: turnGeneration,
			sessionId: scopeRef.current?.sessionId,
			ownerSession: session,
			controller,
			// A tool's lifetime can end before the turn. Once accepted, the
			// switch belongs to the turn and host, not that completed tool call.
			signal: AbortSignal.any([ac.signal, appLifetime.signal, controller.signal]),
		}
		pendingModelSwitchRef.current = pending
		setModelSwitchVersion((version) => version + 1)
		try {
			const result = await resolveModelSwitch(request, {
				currentProvider,
				detected,
				describeModels: accountLists.describeModels,
				signal: requestSignal ? AbortSignal.any([pending.signal, requestSignal]) : pending.signal,
			})
			if (
				pendingModelSwitchRef.current !== pending ||
				pending.signal.aborted ||
				requestSignal?.aborted ||
				!stillHere() ||
				activeTurnTokenRef.current !== turnToken
			) {
				return {
					kind: 'rejected',
					reason: 'The model switch was cancelled or superseded.',
				}
			}
			if (result.kind === 'rejected') return result
			pending.selection = result.selection
			return { kind: 'pending', selection: result.selection }
		} catch (error) {
			return {
				kind: 'rejected',
				reason: pending.signal.aborted
					? 'The model switch was cancelled.'
					: explainFailure(error, 'Could not resolve the requested model.'),
			}
		} finally {
			if (!pending.selection && pendingModelSwitchRef.current === pending) {
				cancelPendingModelSwitch()
			}
		}
	}
	let inboxOpen = true
	const inboxEntries: LiveInput[] = []
	// The level chosen since the reply began, by the message that was sent with it; and the
	// one the last such message the model was given brought.
	const effortChangesAtStart = reasoningEffortChangesRef.current
	const inboxEffort = new WeakMap<LiveInput, ReasoningEffort | null>()
	let steeredEffort: ReasoningEffort | null | undefined
	// Records that went in during the reply, with the messages they went ahead of.
	const drainedShellRecords: ShellRecord[] = []
	// When each message sent during the reply was accepted, as a shell record id.
	const inboxSentAt = new WeakMap<LiveInput, string>()
	const inputWaiters = new Set<() => void>()
	const operatorWaiters = new Set<() => void>()
	const inbox: ActiveTurnInbox = {
		notify() {
			for (const wake of [...inputWaiters]) wake()
		},
		accept(input): boolean {
			if (
				!inboxOpen ||
				ac.signal.aborted ||
				!stillHere() ||
				activeTurnTokenRef.current !== turnToken ||
				activeTurnInboxRef.current !== inbox
			)
				return false
			inboxSentAt.set(input, newShellRecordId())
			if (!input.prompt.automatic && reasoningEffortChangesRef.current !== effortChangesAtStart)
				inboxEffort.set(input, reasoningEffortRef.current ?? null)
			inboxEntries.push(input)
			setPendingSteers([...inboxEntries])
			for (const wake of [...inputWaiters]) wake()
			// A loop's own prompt is not the operator writing: it ends no reply.
			if (!input.prompt.automatic) for (const wake of [...operatorWaiters]) wake()
			return true
		},
		waitForOperator(signal): Promise<void> {
			if (signal.aborted) return Promise.reject(signal.reason)
			if (inboxOpen && inboxEntries.some((entry) => !entry.prompt.automatic))
				return Promise.resolve()
			return new Promise((resolve, reject) => {
				const cleanup = () => {
					operatorWaiters.delete(wake)
					signal.removeEventListener('abort', abort)
				}
				const wake = () => {
					cleanup()
					resolve()
				}
				const abort = () => {
					cleanup()
					reject(signal.reason)
				}
				operatorWaiters.add(wake)
				signal.addEventListener('abort', abort, { once: true })
			})
		},
		waitForInbound(signal): Promise<void> {
			if (signal.aborted) return Promise.reject(signal.reason)
			if (
				!inboxOpen ||
				inboxEntries.length > 0 ||
				wakeLedgerRef.current.hasUnsnapshottedDirectChild(wakeSnapshot) ||
				(peersRef.current?.enabled && peersRef.current.pending > 0)
			)
				return Promise.resolve()
			return new Promise((resolve, reject) => {
				const cleanup = () => {
					inputWaiters.delete(wake)
					signal.removeEventListener('abort', abort)
				}
				const wake = () => {
					cleanup()
					resolve()
				}
				const abort = () => {
					cleanup()
					reject(signal.reason)
				}
				inputWaiters.add(wake)
				signal.addEventListener('abort', abort, { once: true })
			})
		},
		drain(): Message[] {
			if (
				!inboxOpen ||
				ac.signal.aborted ||
				activeTurnTokenRef.current !== turnToken ||
				activeTurnInboxRef.current !== inbox ||
				inboxEntries.length === 0
			)
				return []
			const delivered = inboxEntries.splice(0, inboxEntries.length)
			for (const input of delivered)
				if (inboxEffort.has(input)) steeredEffort = inboxEffort.get(input)
			// The turn now answers a later message: stopping it gives nothing back to the box.
			takeBackRef.current = null
			// What `!` commands printed goes in ahead of the message the person sent next
			// after each of them ended. Taken only here, so a message taken back or held
			// leaves the records waiting.
			const messages = delivered.flatMap((input) => [
				...(input.prompt.automatic
					? []
					: takeShellRecords(inboxSentAt.get(input)).map((record) => {
							drainedShellRecords.push(record)
							return createUserMessage(record.text, undefined, OPERATOR_SHELL_SOURCE)
						})),
				input.message,
			])
			if (delivered.some((input) => input.prompt.automatic)) leaveShellRecordsWaiting()
			// This callback runs at the kernel's provider-valid boundary: every
			// delta from the prior answer has already crossed the event stream.
			// Commit the user rows here, not at keypress time, so the transcript
			// cannot place a steer inside an assistant message that is still live.
			if (stillHere()) {
				flushStream(st)
				if (st.assistantId) {
					finalizeMessage(st.assistantId)
					st.assistantId = null
				}
				// Thinking no row took belongs to the reply the message ended, not to the next.
				thinkingForNextRowRef.current = ''
				for (const input of delivered) {
					pushMessage(
						'user',
						input.prompt.recallText ?? input.prompt.text,
						false,
						undefined,
						undefined,
						undefined,
						humanPromptMeta(input.attachedFiles),
						undefined,
						undefined,
						undefined,
						undefined,
						undefined,
						attachmentRowsFor(
							input.prompt.recallText ?? input.prompt.text,
							input.prompt.attachments,
						),
					)
				}
				setPendingSteers([])
			}
			return messages
		},
		withdraw(): readonly LiveInput[] {
			if (!inboxOpen || ac.signal.aborted || activeTurnInboxRef.current !== inbox) return []
			const taken = inboxEntries.filter((input) => isRecallableHumanPrompt(input.prompt))
			if (taken.length === 0) return []
			for (const input of taken) inboxEntries.splice(inboxEntries.indexOf(input), 1)
			setPendingSteers([...inboxEntries])
			return taken
		},
		close(): readonly LiveInput[] {
			inboxOpen = false
			for (const wake of [...inputWaiters]) wake()
			return inboxEntries.splice(0, inboxEntries.length)
		},
	}
	activeTurnInboxRef.current = inbox
	// Materialization mutates a ref without a render. Publish after its
	// admission barrier so discovery cannot retain the transient refusal.
	peersRef.current?.publish()
	const turnPermissionMode = permissionModeRef.current
	const workflowGeneration = conversationGenRef.current
	const workflowSessionId = scopeRef.current?.sessionId
	const workflowOwns = (): boolean =>
		!appLifetime.signal.aborted &&
		previousSessionRef.current === session &&
		conversationGenRef.current === workflowGeneration &&
		scopeRef.current?.sessionId === workflowSessionId
	const turnReasoningEffort = reasoningEffortRef.current
	const turnHypermode = hypermodeRef.current
	const turnFast = fastModeRef.current
	replyBeganRef.current = {
		fast: turnFast,
		effortChanges: effortChangesAtStart,
		effortPinned: pinnedEffort !== undefined,
	}
	// A continued reply keeps what is left of its own limits.
	const turnLimits =
		continued?.limits ?? resolveTurnGuards(ctxRef.current.limits, turnLimitsOverrideRef.current)
	// Always carry the guarded callback. `auto` and `strict` decide before
	// calling it in makeResumeHandler; retaining it is what lets a session
	// launched with --dangerously-skip-permissions later return to prompt mode truthfully.
	const askPermission = turnPermission(stillHere, ac.signal)
	// A goal round is a turn of a durable conversation: its round is recorded
	// on the turn (`origin.kind: 'goal-round'`), and a conversation that is
	// not in a log has nowhere to record it.
	const admitted = goalRound === undefined || Boolean(turnSessions && destination)
	if (!admitted && goalRound) {
		goalActivation.disarm(goalRound.sessionId, goalRound)
		wakeGoalDriver()
		pushMessage(
			'system',
			`Goal round ${goalRound.round} was not started because this conversation is not durable. Automatic continuation is disarmed; /goal resume retries explicitly.`,
		)
	}
	// Until the session has the messages, nothing can have recorded them.
	let handedToSession = false
	let wakeSnapshot: WakeSnapshot = EMPTY_WAKE_SNAPSHOT
	let monitorSnapshot: {
		readonly ids: readonly string[]
		readonly text?: string
	} = {
		ids: [],
	}
	try {
		// Setup above awaited. A conversation switch can happen meanwhile and
		// move the mutable SessionScope captured by `createAgentSession`. Re-admit
		// the turn here, immediately before the generator exists, or an
		// abandoned prompt can begin its reserved turn under the new
		// conversation.
		if (
			admitted &&
			!ac.signal.aborted &&
			stillHere() &&
			activeTurnTokenRef.current === turnToken &&
			(!goalRound ||
				(destination === goalRound.sessionId &&
					goalActivation.isArmed(goalRound.sessionId, goalRound)))
		) {
			// Keep these notices pending until a completed send commits them.
			// An early throw or abort never proves the model received context.
			// A scheduled run is handed none of this screen's news, so none is marked told.
			const jobs = prompt.kind === 'resume' && prompt.scheduled !== undefined
			if (!jobs) {
				wakeSnapshot = wakeLedgerRef.current.snapshot(session)
				monitorSnapshot = snapshotMonitorNotices()
			}
			const operatorShellSnapshot = jobs ? undefined : drainOperatorShell()
			// "Press Enter to try again, or type a new message": a reply that
			// stopped on a provider failure waits for no person, so the new
			// message closes it and runs on the model chosen now, whichever
			// model began it. A pause that waits for a decision or a handoff
			// is left alone and still refuses the message.
			// A continued reply's turn is already closed, and no other one is to be.
			if (!continued && prompt.kind !== 'resume') await closeStoppedReply()
			if (goesOn !== undefined && destination)
				recapTurnRef.current = { sessionId: destination, turnId }
			if (prompt.kind === 'human' && destination) {
				recapTurnRef.current = { sessionId: destination, turnId }
				// The name comes from what the person typed; a paste only names the
				// conversation when it is all there is. A `!` command's record names
				// nothing: its tags are not the person's words.
				if (!shellRecord && !planHandover) {
					const ownWords = blankRanges(promptText, prompt.pasted)
					startGeneratedTitle(
						session.sideModel,
						destination,
						turnId,
						ownWords.trim() ? ownWords : promptText,
					)
				}
			}
			// A reply that goes on keeps what was typed for it: a token target set there.
			const askedBefore =
				goesOn === undefined
					? undefined
					: (answered ??
						historyBeforeTurn
							.filter((message) => message.role === 'user' && message.source === undefined)
							.at(-1))
			const typedInput =
				askedBefore?.role === 'user'
					? typedInputOf({
							kind: 'human',
							text: typedTextOf(askedBefore.content).text,
							...(askedBefore.pasted ? { pasted: askedBefore.pasted } : {}),
						})
					: planHandover || prompt.kind === 'resume'
						? undefined
						: typedInputOf(prompt)
			// What the session is handed for a reply, new or going on from a saved step.
			const replyOptions = (): SendOptions => ({
				signal: ac.signal,
				onTurnRecord: (recorded) => {
					st.recorded = recorded
					if (recorded) settleShellRecords(carriedShellRecords)
				},
				// A conversation resumed after its prompt cache expired is
				// re-read at full price anyway: old results can go now.
				...(() => {
					const stale = session.clearStaleResultsAfterIdle
						? idleCompaction.compactor.staleResultsRequest()
						: undefined
					return stale ? { clearStaleToolResults: stale } : {}
				})(),
				// A redrawing screen can take back a reply a dropped connection cut short.
				restartableOutput: true,
				connectionWait: TERMINAL_CONNECTION_WAIT,
				permissionMode: turnPermissionMode,
				// Read at every decision: the operator may change the mode
				// while this turn runs, and the change governs what follows.
				currentPermissionMode: modeReader(),
				onAutoModeLimit: handleAutoModeLimit,
				// A trigger that pins the highest effort does so for this
				// turn only; the session's own setting is untouched.
				...((pinnedEffort ?? turnReasoningEffort) !== undefined
					? { effort: pinnedEffort ?? turnReasoningEffort }
					: {}),
				...(turnHypermode ? { hypermode: true } : {}),
				...(turnFast ? { speed: turnFast } : {}),
				// A model picked with /model while this turn runs: read before every
				// request, so the next request of the loop uses it.
				liveModel: () => {
					const pick = liveModelPickRef.current
					return pick && pick.session === previousSessionRef.current ? pick.model : undefined
				},
				// A level changed while this turn runs counts from the message sent after it.
				liveEffort: () => (pinnedEffort === undefined ? steeredEffort : undefined),
				// Fast mode switched off counts from the next request.
				liveSpeed: () => runningReplySpeed(turnFast, fastModeRef.current),
				...(ctxRef.current.refusalFallback
					? { refusalFallback: ctxRef.current.refusalFallback }
					: {}),
				...(turnTriggers.includes('workflow') ? { workflow: true } : {}),
				...(turnTriggers.includes('workflow') || turnTriggers.includes('hypermode')
					? { workflowGuidance: true }
					: {}),
				// Read at every iteration, so an after-turn trigger a steer
				// binds to this turn is said from the next one on.
				hostContext: () =>
					[
						...(st.contextTexts ?? []),
						// The role another machine or the person set: request-only context on every request,
						// so a resume or a compaction cannot lose it and the first request of a turn has it.
						peersRef.current?.roleContext(),
						// A retry the person approved with /approve, until the call is made.
						...(session.autoMode?.approvalNotes?.() ?? []),
						wakeSnapshot.idleJobs.text,
						monitorSnapshot.text,
						describePendingWorkflowNotices(wakeSnapshot.workflows),
						operatorShellSnapshot,
						...[...wakeSnapshot.directChild.values()].map((notice) => notice.context),
						...wakeSnapshot.childMessages.values(),
					].filter((part): part is string => Boolean(part)),
				// The mode above decides whether this callback is consulted.
				onPermission: askPermission,
				// The terminal asks about one call at a time while the batch runs.
				...(perCallReviewRef.current ? { perCallReview: perCallReviewRef.current.config } : {}),
				// A workflow this turn starts outlives it, so its agents cannot borrow
				// `askPermission`, which belongs to this turn. They ask through the
				// conversation instead, for as long as it is the one on screen.
				workflowReview: {
					onPermission: async (request) => {
						if (!workflowOwns()) {
							return {
								kind: 'reject',
								feedback: 'The owning conversation changed.',
							}
						}
						const decision = await onPermission(request)
						// An agent can ask while no turn runs; nothing else would put the
						// input back once the operator has answered.
						if (workflowOwns() && !abortRef.current && !permissionResolveRef.current) {
							setState('idle')
						}
						return decision
					},
					currentPermissionMode: modeReader(),
				},
				onQuestion: askQuestion,
				onAsyncQuestions: aside.ask,
				onSecret: secret.ask,
				onPlanExit: (request, signal) => askPlanApproval(turnId, request, signal),
				onPlanEnter: enterPlanFromTool,
				bypassAvailable: () => bypassAvailableRef.current,
				onModelSwitch: requestModelSwitch,
				inboundMessages: () => {
					const operatorMessages = inbox.drain()
					if (ac.signal.aborted || !stillHere()) return operatorMessages
					const mail = peersRef.current?.take(turnGeneration) ?? []
					const { childNotices, workflowEnds, childMessages } =
						wakeLedgerRef.current.takeInTurn(wakeSnapshot)
					markOrphanNoticesDelivered(workflowEnds.map(([id]) => id))
					if (childNotices.length) {
						flushStream(st)
						if (st.assistantId) {
							finalizeMessage(st.assistantId)
							st.assistantId = null
						}
						// What the person typed to an agent is in that agent's transcript, so
						// main prints nothing for it; the model still gets the note.
						wakeLedgerRef.current.dropDirectChild(childNotices.map(([id]) => id))
					}
					if (mail.length) {
						// An idle wake may already be queued behind operator admission.
						// Once this turn drains it, its queue row is no longer pending.
						const deliveredIds = new Set(mail.map((item) => item.id))
						replaceQueued(
							roundQueueRef.current
								.items()
								.filter((item) => item.kind !== 'peer' || !deliveredIds.has(item.mail.id)),
						)
						flushStream(st)
						if (st.assistantId) {
							finalizeMessage(st.assistantId)
							st.assistantId = null
						}
						for (const item of mail) pushSystem('notice', peerMailLabel(item))
					}
					return [
						...operatorMessages,
						...mail.map(peerMailMessage),
						...childNotices.map(([, notice]) =>
							createRuntimeContextMessage(notice.context, notice.kind),
						),
						...workflowEnds.map(([, text]) => createRuntimeContextMessage(text, 'task-completion')),
						...childMessages.map(([, text]) =>
							createRuntimeContextMessage(text, 'task-completion'),
						),
					]
				},
				waitForInbound: (signal) => inbox.waitForInbound(signal),
				waitForOperator: (signal) => inbox.waitForOperator(signal),
				onJobNoticeDelivered: (ids) => {
					wakeLedgerRef.current.jobNoticesDelivered(session, ids)
				},
				extraSystem: composeSkillsPrompt(activeSkills) || undefined,
				onConversationMessages: (messages) => {
					// State-only: opaque reasoning/signatures must reach the next
					// provider and durable store without becoming transcript text.
					st.conversationMessages = messages
				},
			})
			const sendOnce = (prior: readonly Message[]) => {
				handedToSession = true
				return session.send(prior, {
					...replyOptions(),
					turnId,
					origin: {
						protocol: 'cli',
						kind: goalRound ? 'goal-round' : 'prompt',
					},
					// Only the person's own words can set a token target.
					...(typedInput !== undefined ? { typedInput } : {}),
					limits: turnLimits,
					// The TUI never resumes a turn whose process is gone; the next
					// prompt closes it. A paused turn is never closed this way.
					// A continuation closed the one it goes on from, and closes no other.
					abandonInterrupted: !continued,
					...(goalRound ? { goalRound } : {}),
				})
			}
			const resumeOnce = (resumed: ResumePrompt) => {
				handedToSession = true
				const { signal, onTurnRecord, onConversationMessages, ...screen } = replyOptions()
				const { jobMode, ...job } = resumed.scheduled ?? { jobMode: undefined }
				const { restartableOutput, connectionWait } = screen
				const extraSystem = screen.extraSystem
				return session.resumePaused({
					// A scheduled run goes on under its job's rules, mode and model.
					...(resumed.scheduled
						? {
								restartableOutput,
								connectionWait,
								...(extraSystem ? { extraSystem } : {}),
								...job,
								// The operator's stricter mode holds it, read at every decision.
								currentPermissionMode: scheduledReader(jobMode as PermissionMode),
							}
						: screen),
					turnId: resumed.turnId,
					signal,
					...(typedInput !== undefined ? { typedInput } : {}),
					onTurnRecord,
					onConversationMessages,
					...(resumed.note
						? {
								systemNote: [resumed.scheduled?.systemNote, resumed.note]
									.filter(Boolean)
									.join('\n\n'),
							}
						: {}),
				})
			}
			for await (const event of prompt.kind === 'resume'
				? resumeOnce(prompt)
				: sendWithRebuiltHistory(sendOnce, {
						history: historyBeforeTurn,
						tail: priorForSdk.slice(historyBeforeTurn.length),
						rebuild: async () => {
							const sessions = sessionsRef.current
							const scope = scopeRef.current
							if (!sessions || !scope || !conversationMaterializedRef.current) return undefined
							const fresh = await loadConversation(sessions, scope.sessionId)
							modelHistoryRef.current = fresh
							return fresh
						},
					})) {
				if (prompt.kind === 'resume') prompt.onEvent(event)
				// A turn the operator has left is consumed but not rendered: no row
				// from it lands in a transcript it has nothing to do with, and its
				// text keeps accumulating so that what gets saved does not depend
				// on exactly when the switch happened.
				//
				// How much arrives after the switch is a property of the SESSION,
				// not of this loop. The built-in one checks the signal at the top of
				// each iteration and returns after a single `error: aborted`, so in
				// practice very little does. The accumulation is here so a session
				// that notices later — a different implementation, a generator
				// parked in a tool call — still saves a whole reply rather than one
				// truncated at the moment the operator happened to leave.
				// The conversation already had a reply: nothing was begun.
				if (event.kind === 'error' && event.turnInProgress) st.refused = true
				if (stillHere()) {
					applyEvent(event, st)
					markNonGoalAbnormal()
					// The model that declined is replaced for the conversation, not
					// only for this turn, once the model that took over has answered:
					// the switch is published when the turn settles, like one the
					// model asked for, and `/model` undoes it.
					if (event.kind === 'done' && st.answeredFallbackModel && currentProvider) {
						const model = st.answeredFallbackModel
						st.answeredFallbackModel = undefined
						const held = deferredModelRef.current
						// Under Auto every message is routed again, so nothing is pinned. A
						// pick made after the refusal wins over the automatic switch, so
						// the switch is not applied first.
						const pin = !autoActiveRef.current && !(held && held.beforeRefusal !== true)
						if (pin) {
							if (held?.quiet === true && held.model) {
								// Picked before the refusal and used live: that model is the
								// one that just declined. Keep the one that answered.
								deferredModelRef.current = null
								liveModelPickRef.current = null
								pushMessage(
									'system',
									`${held.model} declined this message, so ${model} stays selected.`,
								)
							}
							const switched = await requestModelSwitch({ model, provider: currentProvider })
							if (switched.kind === 'rejected') {
								pushMessage(
									'system',
									`${model} answered this message but could not be kept as the selected model.`,
								)
							}
						}
					}
				} else if (event.kind === 'delta') {
					if (event.messageId && event.messageId !== st.sourceMessageId) {
						st.paragraphDue = true
						st.sourceMessageId = event.messageId
					}
					if (st.paragraphDue && event.text.trim()) {
						st.text = joinText(st.text, event.text)
						st.paragraphDue = false
					} else st.text += event.text
				} else if (event.kind === 'done' && event.text !== undefined) st.text = event.text
			}
		} else {
			st.outcome = 'cancelled'
		}
	} catch (err) {
		// Reported only where it means something. In the conversation the
		// operator has moved on from, this row would be the same misplacement
		// the generation exists to stop — and it would be the more confusing
		// half of it, because an abort reads as an error.
		if (stillHere()) {
			if (!ac.signal.aborted) {
				st.outcome = 'failed'
				st.notification = { kind: 'turn-settled', outcome: 'failed' }
				markNonGoalAbnormal()
			}
			// Flushed first: this path does not go through `applyEvent`, so
			// without it the partial answer the model had produced before
			// the failure would be discarded along with the turn.
			flushStream(st)
			if (st.assistantId) finalizeMessage(st.assistantId)
			pushSystem(
				'error',
				explainFailure(
					err,
					prompt.kind === 'resume' ? 'Couldn’t continue this reply.' : 'That reply failed.',
				),
			)
		}
	} finally {
		refusalFallbackActiveRef.current = false
		// The turn is over: a run of reads and searches in progress settles.
		readSearchGroup.close()
		if (st.completed && stillHere()) markOrphanNoticesDelivered([...wakeSnapshot.workflows.keys()])
		if (st.completed && monitorSnapshot.ids.length > 0) {
			// Carried by this turn: never offered again.
			session?.monitors?.acknowledge(monitorSnapshot.ids)
		}
		// What this turn carried is told now, and only now.
		if (st.completed) wakeLedgerRef.current.commit(wakeSnapshot, session, stillHere())
		const undeliveredLiveInput = inbox.close()
		const ownsInbox = activeTurnInboxRef.current === inbox
		if (ownsInbox) {
			activeTurnInboxRef.current = null
			setPendingSteers([])
		}
		// Prefer the kernel's settled conversation projection: it retains opaque
		// reasoning, citations and complete tool turns that the visible delta
		// stream cannot reconstruct. A fake/legacy session that does not publish
		// one keeps the old text-only shape. The durable record is the session
		// log, which the kernel appended to as the turn ran; this is only the
		// in-memory context the next send starts from.
		const began = admitted && st.refused !== true && st.recorded !== false
		const takenBack = takenBackTurnRef.current === turnToken
		// Records that went nowhere wait for the message after this one. A turn taken
		// back after it was recorded keeps them in the conversation, so they are not
		// held a second time. A failure before the send leaves them unsent too.
		const nothingKept = !began || (takenBack && st.recorded !== true)
		const shellUnsent = nothingKept || !handedToSession
		// A saved step brought no message of its own.
		const fallbackTurn: Message[] =
			began && prompt.kind !== 'resume' && !repeated
				? [
						...(shellUnsent ? [] : shellMessages),
						userMessage,
						...(fileMessage ? [fileMessage] : []),
					]
				: []
		settleShellRecords(drainedShellRecords)
		if (!shellUnsent) settleShellRecords(carriedShellRecords)
		else {
			keepShellRecords(
				[
					...carriedShellRecords,
					...(nothingKept && prompt.kind === 'human' && prompt.shell
						? [
								{
									id: newShellRecordId(),
									owner: destination ?? undefined,
									generation: turnGeneration,
									text: prompt.text,
								},
							]
						: []),
				],
				true,
			)
		}
		if (st.text.trim().length > 0) fallbackTurn.push(createAssistantMessage(st.text))
		const conversationMessages = began ? st.conversationMessages : undefined
		const nextModelHistory =
			takenBack || !began
				? historyBeforeTurn
				: (conversationMessages ?? [...historyBeforeTurn, ...fallbackTurn])
		if (stillHere()) {
			saveModeIfChanged()
			saveAddedFolders()
		}
		if (goalRound) {
			// What the turn spent and whether it moved the work, written before
			// the driver looks at the goal again: the stop rules read these.
			const stopped = await recordGoalRound({
				goals: turnSessions?.goals,
				tenantId: turnSessions?.tenantId,
				round: goalRound,
				record: st.turnRecord,
				tokens: st.lastUsage?.totalTokens,
				costUsd: st.lastUsage?.cost.totalCost,
			})
			if (stopped) pushSystem('warning', stopped)
		}
		if (goalRound && (ac.signal.aborted || st.outcome !== 'completed')) {
			goalActivation.disarm(goalRound.sessionId, goalRound)
			wakeGoalDriver()
		}
		// The screen belongs to the conversation on it, which after a
		// `/resume` is no longer this turn's. `interruptTurn` already did this
		// cleanup at the moment it decided to stop; repeating it here would
		// clear the state of whatever has started since.
		if (stillHere()) {
			const ownsTurn = activeTurnTokenRef.current === turnToken
			if (ownsInbox && undeliveredLiveInput.length > 0) {
				replaceQueued(
					mergeUndeliveredLiveInput(roundQueueRef.current.items(), undeliveredLiveInput),
				)
			}
			const shouldPauseQueued =
				ownsTurn &&
				abnormalTerminal?.token === turnToken &&
				abnormalTerminal.continuationEpoch === roundQueueRef.current.epoch()
			if (shouldPauseQueued && abnormalTerminal) {
				setQueuePause({ outcome: abnormalTerminal.outcome })
			}
			modelHistoryRef.current = nextModelHistory
			// A message that was refused, or failed before it was recorded, is the person's to
			// send again, never sent for them. A stop has its own way of handing it back.
			const unsent = st.refused || (st.recorded === false && !ac.signal.aborted)
			if (unsent && prompt.kind !== 'resume' && isRecallableHumanPrompt(prompt)) {
				const box = boxContentRef.current.text
				if (!composerShellRef.current && !box.startsWith('!') && parseSlash(box) === null) {
					returnToBox(prompt)
					pushSystem('notice', 'Your message was not sent. It is back in the box.')
				} else pushSystem('notice', 'Your message was not sent. Up brings it back.')
			}
			if (st.completed && st.text.trim().length > 0) {
				lastCompletedOutputRef.current = {
					text: st.text,
					provenance: 'normal-completion',
				}
			}
			// Unguarded, and it can be: a second turn cannot start in the
			// conversation this one is running in — the composer queues instead
			// — so within one generation this handle is still ours. An
			// `=== ac` comparison here read as prudence and was a check that
			// could not fail, which teaches the next reader that the checks
			// around it are decoration too.
			abortRef.current = null
			if (ownsTurn) activeTurnTokenRef.current = null
			permissionAsksRef.current?.closeOwn({
				kind: 'reject',
				feedback: 'The owning turn ended.',
			})
			// The plan as the turn left it, printed once; a turn that did not touch it prints nothing.
			if (st.planChanged && tasksRef.current.length > 0) {
				writeTaskBlock(st, null, tasksRef.current)
				st.planChanged = undefined
			}
			clearReplyLive()
			// For the terminal's status: a turn the person stopped, or one with more queued
			// behind it, is not said to be done, and neither is one that broke off or paused.
			if (ownsTurn)
				turnEndRef.current =
					ac.signal.aborted ||
					st.outcome === 'cancelled' ||
					(roundQueueRef.current.items().length > 0 && !shouldPauseQueued)
						? undefined
						: {
								state:
									st.outcome === 'failed' || st.queuePauseOutcome === 'paused' ? 'error' : 'done',
							}
			setState('idle')
			// The turn is over whether or not it is announced: from here a minute of
			// quiet is what the idle notice measures.
			if (ownsTurn) {
				idleNotifierRef.current?.turnSettled()
				awayRecapRef.current?.turnSettled()
				idleCompaction.compactor.turnSettled()
			}
			if (
				ownsTurn &&
				!ac.signal.aborted &&
				!goalRound &&
				st.notification &&
				(roundQueueRef.current.items().length === 0 || shouldPauseQueued)
			) {
				sendTerminalNotification(
					st.notification,
					st.startedAt !== undefined ? Date.now() - st.startedAt : undefined,
					st.text,
				)
			}
		}
		// The kernel recorded the turn in the session log as it ran; nothing is
		// left to publish once the loop has unwound.
		unsettledTurnGenerationsRef.current.delete(turnToken)
		if (prompt.kind === 'resume') prompt.onSettled(st)
		// Not while a queued message is about to start the next turn: both
		// would claim the log, and the turn does not wait for the lease.
		if (roundQueueRef.current.items().length === 0) {
			void flushGeneratedTitle()
			void flushPullRequestLinks()
		}
		if (roundQueueRef.current.items().length > 0) setQueueSettleVersion((version) => version + 1)
		const pending = pendingModelSwitchRef.current
		if (pending?.turnToken === turnToken && pending.selection) {
			const selection = pending.selection
			const ownsSwitch = () =>
				pendingModelSwitchRef.current === pending &&
				conversationGenRef.current === pending.generation &&
				scopeRef.current?.sessionId === pending.sessionId &&
				previousSessionRef.current === pending.ownerSession &&
				!pending.signal.aborted
			const beforePublish = () => {
				if (
					!ownsSwitch() ||
					conversationMutationRef.current ||
					hasUnsettledTurn(pending.generation) ||
					abortRef.current ||
					compactingRef.current ||
					exportingRef.current
				) {
					throw new Error('The active conversation changed before the model switch could complete.')
				}
				if (
					pending.ownerSession.subagents
						?.getSnapshot()
						.some(
							(agent) =>
								agent.status === 'starting' ||
								agent.status === 'queued' ||
								agent.status === 'working',
						)
				) {
					throw new Error(
						'Delegated agents are still active. Wait for them to finish before switching models.',
					)
				}
				if (pending.ownerSession.jobs?.().some((job) => job.status === 'running')) {
					throw new Error(
						'Background tasks are still running. Wait for them to finish before switching models.',
					)
				}
			}
			try {
				await persistenceTailRef.current
				beforePublish()
				const allowed = await askModelSwitchHooks(
					pending.ownerSession,
					selection,
					'tool',
					null,
					pending.signal,
				)
				if (allowed) {
					const left = {
						provider: pending.ownerSession.providerId,
						model: pending.ownerSession.modelSummary,
					}
					await hydrateSession(
						selectPrimaryProvider(savedPrefsRef.current, onItsAccount(selection)),
						detected,
						{
							signal: pending.signal,
							persistSelection: false,
							beforePublish,
							keepEffortChangedSince: effortChangesAtStart,
						},
					)
					if (
						pendingModelSwitchRef.current === pending &&
						!pending.signal.aborted &&
						previousSessionRef.current !== pending.ownerSession
					) {
						announceModelSwitch(left, selection, 'tool', null)
						pushMessage(
							'system',
							`Set model to ${selection.model} for this conversation`,
							false,
							'⎿',
						)
					}
				}
			} catch (error) {
				if (ownsSwitch()) {
					pushMessage(
						'system',
						`${explainFailure(error, 'Could not switch the model.')} The current model is unchanged.`,
					)
				}
			} finally {
				if (pendingModelSwitchRef.current === pending) {
					pendingModelSwitchRef.current = null
					setModelSwitchVersion((version) => version + 1)
					wakeGoalDriver()
				}
			}
		}
	}
}
