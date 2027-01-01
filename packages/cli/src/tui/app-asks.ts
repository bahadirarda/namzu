/** What the running reply asks the person: a permission for calls, a question, the approval of a plan, a schedule to confirm. */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { type TurnId, resolveWorkflowLimits } from '@namzu/sdk'
import { useCallback, useRef } from 'react'

import { hasAcknowledgedBypass } from '../permissions/consent.js'
import { unaskedUnderFullAccess } from '../permissions/full-access.js'
import { permissionModeLabel } from '../permissions/mode.js'
import type { PlanApprovalAnswer, PlanApprovalRequest } from '../plan/approval.js'
import { readPlan } from '../plan/plan-file.js'
import type { ScheduleReviewAnswer, ScheduleReviewRequest } from './ScheduleReviewOverlay.js'
import type {
	PermissionDecision,
	QuestionAnswer,
	QuestionFn,
	ScreenPermissionRequest,
	UserQuestion,
} from './agent.js'
import type { AppScope } from './app-scope.js'
import type { PendingPermission, RunningTool } from './app-state.js'
import { PLAN_GONE_NOTICE, reviewSource } from './app-words.js'
import { browserSiteNotes } from './browser-notices.js'
import { browserWindowQuestionApp, screenQuestionApp } from './computer-use-screen-approval.js'
import { isSessionPlanPath } from './display-path.js'
import { CLOSED_QUESTION } from './permission-asks.js'
import {
	buildPermissionReview,
	buildPermissionSummary,
	permissionReviewRefusal,
	readReviewedFile,
} from './permission-review.js'
import { explainFailure } from './plain-failure.js'
import { queuedToolRow, withQueuedRow, withStartedRow, withoutQueuedRow } from './queued-calls.js'

/** What App hands over, by the names it has there. */
type ResolvePermissionScope = Pick<
	AppScope,
	| 'setState'
	| 'permissionShownRef'
	| 'refusalEndedTurnRef'
	| 'permissionAsksRef'
	| 'stopMovedAsideCommands'
>

// Resolve a pending permission prompt with the user's decision and tear
// down the overlay. No-op if nothing is pending.
export function resolvePermissionIn(app: ResolvePermissionScope, requested: PermissionDecision) {
	const { setState, permissionShownRef, refusalEndedTurnRef, permissionAsksRef } = app
	const { stopMovedAsideCommands } = app

	const shown = permissionShownRef.current
	if (!shown) return
	// The screen may show a bounded view, but a yes only binds the input
	// that was shown: the hash is the binding. It is taken again over the
	// request the SDK holds and will run, and must equal what the person
	// saw. A call that was never shown (a rule or the mode approved it while
	// it waited) is not checked here; the kernel records it as approved
	// without being shown.
	let decision = requested
	if (requested.kind === 'approve') {
		const again = buildPermissionReview(shown.source.toolCalls)
		if (!again.ok || again.envelopeHash !== shown.envelopeHash)
			decision = {
				kind: 'reject',
				feedback: 'Refused: the tool input changed after it was shown for approval.',
			}
	}
	// The provider resumes asynchronously after the decision. Leaving the
	// old state in place during that hand-off painted an empty `…` row and
	// the now-invalid approval footer, so a four-agent batch looked frozen
	// precisely while its children were starting. The turn is working from
	// the instant consent resolves; the next tool event will refine this to
	// `tool`, and the ordinary turn finalizer owns the transition to idle.
	setState('thinking')
	// A plain No that ends the turn leaves one interruption row when the turn closes.
	if (decision.kind === 'reject' && decision.endTurn === true) {
		refusalEndedTurnRef.current = true
		// The reply ends here: a command it moved aside for a typed message ends with it.
		stopMovedAsideCommands()
	}
	permissionAsksRef.current?.answer(decision)
}

/** What App hands over, by the names it has there. */
type OnPermissionScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'permissionModeRef'
	| 'setActiveTools'
	| 'browserControlRef'
	| 'reviewSessionRef'
	| 'activeToolsRef'
	| 'perCallReviewRef'
	| 'permissionAsksRef'
	| 'scopeRef'
	| 'announceApproval'
>

// Bridge passed into session.send(): the agent calls this before a
// non-read-only tool batch (or, asking one call at a time, before each
// call); it parks until the person answers.
export function onPermissionIn(app: OnPermissionScope, req: ScreenPermissionRequest) {
	const { ctxRef, permissionModeRef, setActiveTools, browserControlRef, reviewSessionRef } = app
	const { activeToolsRef, perCallReviewRef, permissionAsksRef, scopeRef, announceApproval } = app

	const unasked = unaskedUnderFullAccess(permissionModeRef.current, req.toolCalls)
	if (unasked) return Promise.resolve<PermissionDecision>(unasked)
	const review = buildPermissionReview(req.toolCalls)
	if (!review.ok) {
		return Promise.resolve<PermissionDecision>({
			kind: 'reject',
			feedback: permissionReviewRefusal(review.reason),
		})
	}
	const summary = buildPermissionSummary(review.text, {
		cwd: ctxRef.current.cwd,
		describeUiRef: (ref) => reviewSessionRef.current?.describeComputerUseRef?.(ref),
		fileExists: (path) => existsSync(resolve(ctxRef.current.cwd, path)),
		readText: (path) => readReviewedFile(resolve(ctxRef.current.cwd, path)),
		workflowLimits: resolveWorkflowLimits(ctxRef.current.workflow),
		readWorkflowScript: (path) => reviewSessionRef.current?.workflows?.readScript(path),
		describeWorkflowResume: (runId, script) =>
			reviewSessionRef.current?.workflows?.describeResume(runId, script),
		withheld: review.withheld,
	})
	const siteNotes = browserSiteNotes(req.toolCalls, browserControlRef.current?.status())
	const pending: PendingPermission = {
		...req,
		review: review.text,
		summary,
		siteNotes,
		withheld: review.withheld,
		source: req,
		envelopeHash: review.envelopeHash,
	}
	const asks = permissionAsksRef.current
	const perCallReview = perCallReviewRef.current
	if (!asks || !perCallReview) {
		return Promise.resolve<PermissionDecision>({
			kind: 'reject',
			feedback: 'The approval screen closed.',
		})
	}
	if (req.perCall) {
		// A call is shown as waiting from the moment it is asked about, and a
		// re-check never lets through a call whose input was not shown in full.
		const presenter = reviewSessionRef.current?.presenter
		for (const [index, call] of req.toolCalls.entries()) {
			perCallReview.hold(
				call.id,
				review.withheld.some((held) => held.index === index),
			)
			const row = presenter
				? queuedToolRow(call, req.turnId, presenter, ctxRef.current.cwd, Date.now())
				: undefined
			if (row) {
				activeToolsRef.current = withQueuedRow(activeToolsRef.current, row as RunningTool)
				setActiveTools(activeToolsRef.current)
			}
		}
	}
	// Another agent's request waits behind every question of the person's
	// own conversation; it never takes the screen from the one already up.
	const background = reviewSource(req, scopeRef.current?.sessionId) !== undefined
	// Only a teammate's question outlives the lead's turn; a sub-agent's is taken back with it.
	const outlivesTurn = background && reviewSessionRef.current?.teammateAsking?.(req) !== undefined
	const answered = asks.enqueue(pending, {
		background,
		...(outlivesTurn ? { outlivesTurn } : {}),
		...(req.signal ? { signal: req.signal } : {}),
	})
	if (asks.shown === pending) announceApproval()
	return answered.then((decision) => {
		if (req.perCall) {
			for (const call of req.toolCalls) {
				perCallReview.release(call.id)
				// A question closed from outside (a rule now covers it, the turn
				// stopped) leaves the row as it is: the kernel's start event takes
				// it over, and the turn's end clears what never started.
				if (decision === CLOSED_QUESTION) continue
				activeToolsRef.current =
					decision.kind === 'approve'
						? (withStartedRow(
								activeToolsRef.current,
								call.id,
								Date.now(),
							) as readonly RunningTool[])
						: (withoutQueuedRow(activeToolsRef.current, call.id) as readonly RunningTool[])
			}
			setActiveTools(activeToolsRef.current)
		}
		return decision
	})
}

/** What App hands over, by the names it has there. */
type QuestionScope = Pick<
	AppScope,
	| 'questionRef'
	| 'resolveQuestion'
	| 'permissionModeRef'
	| 'cardGate'
	| 'questionDialogRef'
	| 'questionDialogTokenRef'
	| 'setQuestionDialog'
	| 'announceApproval'
	| 'closeLiveReply'
>

export function useQuestion(app: QuestionScope) {
	const { questionRef, resolveQuestion, permissionModeRef, cardGate, questionDialogRef } = app
	const { questionDialogTokenRef, setQuestionDialog, announceApproval, closeLiveReply } = app

	/**
	 * `ask_user_question`, on screen, as the question card: the model's options,
	 * then "Other" when it allowed free text, and "Chat about this" for a single
	 * choice. The tool's promise waits on the card's answer. One question
	 * at a time: the tool is not concurrency-safe, so a second cannot arrive
	 * while the first is up.
	 *
	 * `signal`, when the caller has one (the `schedule` tool's confirmation,
	 * which waits on a person and so is given the tool's own abort signal),
	 * is honoured the way `save_skill`'s screen honours the same signal: an
	 * abort — the tool's own deadline elapsing, or the turn stopping —
	 * answers as `abort` and takes the picker off screen, rather than
	 * leaving it live after the tool has already given up on the answer.
	 */
	/** Settles when the question open now has its answer. */
	const questionClosedRef = useRef<Promise<void>>(Promise.resolve())
	const askQuestion = useCallback<QuestionFn>(
		function ask(question, signal, behindAnother = false): Promise<QuestionAnswer> {
			if (signal?.aborted) return Promise.resolve({ kind: 'abort' })
			// Full access never asks: what a computer question would ask is answered yes, for
			// this once, so nothing of it stays after the mode is left.
			if (permissionModeRef.current === 'bypass') {
				const browser = browserWindowQuestionApp(question) !== undefined
				if (browser || screenQuestionApp(question) !== undefined) {
					return Promise.resolve({
						kind: 'answer',
						selectedOptionIds: [browser ? 'allow-once' : 'allow'],
					})
				}
			}
			// A command typed while a question waits behind the box can ask one of its own: it is
			// asked once the first has its answer, so neither is lost.
			if (questionRef.current) {
				return new Promise<QuestionAnswer>((resolve) => {
					const gone = () => resolve({ kind: 'abort' })
					signal?.addEventListener('abort', gone, { once: true })
					void questionClosedRef.current.then(() => {
						signal?.removeEventListener('abort', gone)
						if (!signal?.aborted) void ask(question, signal, true).then(resolve)
					})
				})
			}
			return new Promise<QuestionAnswer>((resolve) => {
				closeLiveReply()
				let closed = (): void => {}
				questionClosedRef.current = new Promise<void>((done) => {
					closed = done
				})
				const pending: {
					readonly question: UserQuestion
					resolve: ((answer: QuestionAnswer) => void) | null
				} = { question, resolve }
				questionRef.current = pending
				questionDialogTokenRef.current += 1
				const entry = { token: questionDialogTokenRef.current, question }
				// Whatever way this question ends, its abort listener goes with it, so a
				// signal that fires later cannot reach the next question.
				const settled = (answer: QuestionAnswer): void => {
					signal?.removeEventListener('abort', onAbort)
					cardGate.withdraw(entry)
					resolve(answer)
					closed()
				}
				pending.resolve = settled
				// The abort is for THIS question only: once it has been answered or
				// skipped the ref holds another one (or none), which an old signal must
				// not close.
				const onAbort = (): void => {
					if (questionRef.current !== pending) return
					if (questionDialogRef.current === entry) setQuestionDialog(null)
					resolveQuestion({ kind: 'abort' })
				}
				signal?.addEventListener('abort', onAbort, { once: true })
				// Drawn late, it comes up under the key that emptied the box, or under the one that
				// answered the question before it.
				let waited = behindAnother
				cardGate.offer(entry, () =>
					setQuestionDialog(waited ? Object.assign(entry, { released: true }) : entry),
				)
				waited = true
				announceApproval()
			})
		},
		[
			closeLiveReply,
			announceApproval,
			setQuestionDialog,
			resolveQuestion,
			cardGate,
			permissionModeRef,
			questionDialogTokenRef,
			questionRef,
			questionDialogRef,
		],
	)

	return { askQuestion }
}

/** What App hands over, by the names it has there. */
type AskPlanApprovalScope = Pick<
	AppScope,
	| 'session'
	| 'cardGate'
	| 'sessionsRef'
	| 'planTokenRef'
	| 'planPromptRef'
	| 'planCardRef'
	| 'setPlanPrompt'
	| 'conversationMaterializedRef'
	| 'externalEditorRequestRef'
	| 'openExternalEditorNow'
	| 'pushMessage'
	| 'pushSystem'
	| 'permissionAvailability'
	| 'applyPermissionMode'
	| 'announceApproval'
	| 'closeLiveReply'
	| 'startFreshConversation'
>

/**
 * `exit_plan_mode`, on screen. The box shows the plan from the file; the
 * answer is applied here, before the tool's promise resolves, so the next
 * decision of the turn is made under the mode the person picked — through
 * the same `applyPermissionMode` Shift+Tab uses. Approving also writes the
 * plan into the transcript; "keep planning" with words leaves those words.
 *
 * The person may edit the plan file first. What is approved is always the
 * text on screen, and only while the file still holds it: the answer, the
 * row here, the model's result and the file then say the same thing.
 */
export function askPlanApprovalIn(
	app: AskPlanApprovalScope,
	turnId: TurnId,
	request: PlanApprovalRequest,
	signal?: AbortSignal,
) {
	const { session, cardGate, sessionsRef, planTokenRef, planPromptRef, planCardRef } = app
	const { setPlanPrompt, conversationMaterializedRef, externalEditorRequestRef } = app
	const { openExternalEditorNow, pushMessage, pushSystem, permissionAvailability } = app
	const { applyPermissionMode, announceApproval, closeLiveReply, startFreshConversation } = app

	return new Promise<PlanApprovalAnswer>((resolve) => {
		if (signal?.aborted) {
			resolve({ kind: 'keep-planning', undecided: true })
			return
		}
		closeLiveReply()
		let answered = false
		let checking = false
		let text = request.plan
		let revision = 0
		const token = ++planTokenRef.current
		/** This ask at the card gate. */
		const card = {}
		const settle = (answer: PlanApprovalAnswer) => {
			if (answered) return
			answered = true
			signal?.removeEventListener('abort', onAbort)
			cardGate.withdraw(card)
			// The box answers from its own key handler, which Ink calls before
			// App's; clearing the ref now would hand the same Esc to App as an
			// interrupt of the turn this answer is for.
			queueMicrotask(() => {
				if (planPromptRef.current?.token === token) setPlanPrompt(null)
			})
			const decided = text === request.plan ? answer : { ...answer, plan: text }
			if (decided.kind === 'new-session') {
				void startFreshConversation(true, {
					request: { ...request, plan: text },
					mode: decided.mode,
					turnId,
					signal,
				}).then((started) =>
					resolve(started ? decided : { kind: 'keep-planning', undecided: true }),
				)
				return
			}
			if (decided.kind === 'approve') {
				applyPermissionMode(decided.mode, false)
				pushMessage('system', `Plan approved · ${permissionModeLabel(decided.mode)}`, false, '✓', [
					isSessionPlanPath(request.planPath)
						? 'Saved as the plan'
						: `Saved to ${request.planPath}`,
					'',
					...text.trimEnd().split(/\r?\n/),
				])
			} else if (decided.feedback) {
				// The tool's own row already says the plan was not approved.
				pushMessage('system', `Changes asked for · ${decided.feedback}`)
			}
			resolve(decided)
		}
		const finish = (answer: PlanApprovalAnswer) => {
			// Refusing never waits.
			if (answer.kind === 'keep-planning') {
				settle(answer)
				return
			}
			if (answered || checking) return
			checking = true
			void readPlan(request.planPath).then((latest) => {
				checking = false
				if (latest === text) settle(answer)
				else if (latest === undefined) show(text, PLAN_GONE_NOTICE)
				else show(latest, 'The plan file changed. Read it again before approving.')
			})
		}
		const edit = (pressed: string) => {
			if (answered || checking || externalEditorRequestRef.current) return
			const before = text
			void openExternalEditorNow('', pressed, request.planPath)
				.catch((error: unknown) => {
					const reason =
						error instanceof Error && error.name === 'ExternalEditorError'
							? `Cannot open your editor: ${error.message}.`
							: explainFailure(error, 'Cannot open your editor.')
					pushSystem(
						'error',
						`${reason} You can edit ${request.planPath} in any program, then approve.`,
					)
				})
				.then(() => readPlan(request.planPath))
				.then((latest) => {
					if (answered) {
						if (latest !== before)
							pushMessage(
								'system',
								`The plan was closed while you were editing. Your text is in ${request.planPath}.`,
							)
						return
					}
					if (latest === undefined) show(before, PLAN_GONE_NOTICE)
					else if (latest !== before) show(latest, 'Edited. Approving uses the text shown here.')
				})
		}
		// Auto mode is a row only where this session can enter it right now.
		const offered: PlanApprovalRequest = {
			...request,
			newSessionAvailable: Boolean(sessionsRef.current && conversationMaterializedRef.current),
			newSessionBypassAvailable: request.bypassAvailable && hasAcknowledgedBypass(),
			autoAvailable: session?.hasProvider === true && permissionAvailability().auto,
		}
		const show = (plan: string, notice?: string) => {
			if (answered) return
			text = plan
			revision += 1
			const next = {
				token,
				request: { ...offered, plan },
				resolve: finish,
				edit,
				revision,
				...(notice ? { notice } : {}),
			}
			// Shown again after an edit, the box is already up.
			if (planPromptRef.current?.token === token) setPlanPrompt(next)
			else {
				planCardRef.current = card
				cardGate.offer(card, () => setPlanPrompt(next))
			}
		}
		const onAbort = () => settle({ kind: 'keep-planning', undecided: true })
		signal?.addEventListener('abort', onAbort, { once: true })
		show(text)
		announceApproval()
	})
}

/** What App hands over, by the names it has there. */
type ScheduleReviewScope = Pick<
	AppScope,
	| 'cardGate'
	| 'scheduleReviewTokenRef'
	| 'scheduleReviewPromptRef'
	| 'scheduleReviewAskedRef'
	| 'setScheduleReviewPrompt'
	| 'announceApproval'
	| 'closeLiveReply'
>

export function useScheduleReview(app: ScheduleReviewScope) {
	const { cardGate, scheduleReviewTokenRef, scheduleReviewPromptRef } = app
	const { scheduleReviewAskedRef, setScheduleReviewPrompt, announceApproval } = app
	const { closeLiveReply } = app

	const reviewSchedule = useCallback(
		function review(
			request: ScheduleReviewRequest,
			signal?: AbortSignal,
		): Promise<ScheduleReviewAnswer> {
			if (signal?.aborted) return Promise.resolve('cancel')
			// A review without its decision is never replaced, whether it is on screen, behind
			// another card or waiting for the message box: the new one is reviewed after it.
			const open = scheduleReviewAskedRef.current
			if (open) {
				return new Promise<ScheduleReviewAnswer>((resolve) => {
					const gone = () => resolve('cancel')
					signal?.addEventListener('abort', gone, { once: true })
					void open.closed.then(() => {
						signal?.removeEventListener('abort', gone)
						if (!signal?.aborted) void review(request, signal).then(resolve)
					})
				})
			}
			return new Promise<ScheduleReviewAnswer>((resolve) => {
				closeLiveReply()
				let settled = false
				let close = (): void => {}
				const closed = new Promise<void>((done) => {
					close = done
				})
				const entry = {
					token: ++scheduleReviewTokenRef.current,
					request,
					closed,
					resolve: (answer: ScheduleReviewAnswer) => {
						if (settled) return
						settled = true
						signal?.removeEventListener('abort', onAbort)
						cardGate.withdraw(entry)
						// Let the overlay's key dispatch finish before App regains its
						// keyboard handler, so Esc cannot interrupt this same turn.
						queueMicrotask(() => {
							if (scheduleReviewPromptRef.current === entry) setScheduleReviewPrompt(null)
							if (scheduleReviewAskedRef.current === entry) scheduleReviewAskedRef.current = null
							close()
						})
						resolve(answer)
					},
				}
				const onAbort = () => entry.resolve('cancel')
				signal?.addEventListener('abort', onAbort, { once: true })
				scheduleReviewAskedRef.current = entry
				cardGate.offer(entry, () => setScheduleReviewPrompt(entry))
				announceApproval()
			})
		},
		[
			closeLiveReply,
			announceApproval,
			setScheduleReviewPrompt,
			cardGate,
			scheduleReviewAskedRef,
			scheduleReviewPromptRef,
			scheduleReviewTokenRef,
		],
	)

	return { reviewSchedule }
}
