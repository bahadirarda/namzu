/** Calling a person who is not looking: the notification of an ended reply and of a question that waits. */

import { useCallback, useEffect, useRef } from 'react'

import { maybeCreateDecisionModel } from '../integrations/decision/model.js'
import { notifyWorthyQuestion } from '../integrations/decision/notify.js'
import {
	type DecisionPoints,
	createDecisionPoints,
	verdictOf,
} from '../integrations/decision/points.js'
import { ApprovalNotifier } from '../integrations/notifications/approval.js'
import { playMoment, soundFor } from '../integrations/notifications/sound.js'
import {
	type TerminalAsk,
	type TerminalNotification,
	agentNotificationEnabled,
	desktopNotice,
	permissionAsk,
	terminalNotificationEnabled,
	writeAgentTerminalNotification,
	writeTerminalNotification,
} from '../integrations/notifications/terminal.js'
import { keptProgram } from '../keep/program.js'
import type { AppScope } from './app-scope.js'
import { osRunNotifier } from './computer-run-signal.js'
import { PauseClock } from './pause-clock.js'
import { heldWhileLooking } from './terminal-focus.js'

/** A keypress this recent means the person is at the keyboard, so the model's notice is not sent. */
const AGENT_NOTIFICATION_PRESENCE_MS = 60_000

/** What App hands over, by the names it has there. */
type TerminalNoticesScope = Pick<
	AppScope,
	| 'ctx'
	| 'ctxRef'
	| 'stdout'
	| 'writeStdout'
	| 'session'
	| 'questionRef'
	| 'choicePickerRef'
	| 'decisionSessionId'
	| 'cardGate'
	| 'notificationFailureShownRef'
	| 'lastKeyAtRef'
	| 'permissionResolveRef'
	| 'permissionShownRef'
	| 'permissionAsksRef'
	| 'conversationNamesRef'
	| 'saveSkillPromptRef'
	| 'planPromptRef'
	| 'planCardRef'
	| 'scheduleReviewPromptRef'
	| 'questionDialogRef'
	| 'agentNotifyRef'
	| 'pushMessage'
>

export function useTerminalNotices(app: TerminalNoticesScope) {
	const { ctx, ctxRef, stdout, writeStdout, session, questionRef, choicePickerRef } = app
	const { decisionSessionId, cardGate, notificationFailureShownRef, lastKeyAtRef } = app
	const { permissionResolveRef, permissionShownRef, permissionAsksRef } = app
	const { conversationNamesRef, saveSkillPromptRef, planPromptRef, planCardRef } = app
	const { scheduleReviewPromptRef, questionDialogRef, agentNotifyRef, pushMessage } = app

	// The decision points the operator turned on; every point is off unless `decision.points`
	// names it, and with no `decision` block there is no model to ask.
	const decisionPointsRef = useRef<DecisionPoints | null>(null)
	if (decisionPointsRef.current === null) {
		decisionPointsRef.current = createDecisionPoints({
			model: maybeCreateDecisionModel(ctx.decision, process.env, { sessionId: decisionSessionId }),
			...(ctx.decision ? { provider: ctx.decision.provider } : {}),
			modes: ctx.decision?.points,
		})
	}
	const sendTerminalNotification = useCallback(
		(notification: TerminalNotification, turnMs?: number, reply?: string) => {
			// The hooks hear about every moment the operator's attention is wanted,
			// whether or not a terminal notification is configured: a script may be
			// the only thing that reaches them.
			if (notification.kind === 'approval-required') {
				session?.notifyHooks?.({
					type: 'approval_required',
					message: 'A tool call is waiting for approval.',
				})
			} else if (notification.kind === 'idle-prompt') {
				session?.notifyHooks?.({
					type: 'idle_prompt',
					message: 'Namzu is waiting for your input.',
				})
			} else {
				session?.notifyHooks?.({
					type: 'turn_settled',
					message:
						notification.outcome === 'completed'
							? 'The turn completed.'
							: notification.outcome === 'stopped'
								? 'The turn stopped and needs attention.'
								: 'The turn failed.',
				})
			}
			// The chime is its own setting: it neither needs nor implies a terminal notification.
			const sound = { enabled: ctx.tui?.sound !== false, isTTY: stdout.isTTY }
			const points = decisionPointsRef.current
			if (
				reply !== undefined &&
				sound.enabled &&
				notification.kind === 'turn-settled' &&
				notification.outcome === 'completed' &&
				points?.mode('notify') !== 'off'
			) {
				// Beside the length rule: the model reads the end of the reply and says whether it
				// needs the person. In `shadow` only the log hears; in `on` a confident answer
				// overrides the rule. No answer in time leaves the rule alone.
				void points
					?.ask(
						notifyWorthyQuestion({
							reply,
							turnMs: turnMs ?? 0,
							rule: soundFor(notification, turnMs) !== undefined,
						}),
					)
					.then((p) => playMoment(notification, turnMs, { ...sound, verdict: verdictOf(p) }))
			} else playMoment(notification, turnMs, sound)
			// Read now: a change made while a reply runs holds for its own notice.
			const tui = ctxRef.current.tui
			if (!terminalNotificationEnabled(tui?.notifications, notification)) return
			const conversation =
				conversationNamesRef.current.named ?? conversationNamesRef.current.generated
			// Left running with nobody looking: there is no terminal, so the system says it.
			if (keptProgram()?.watched() === false) {
				const notice = desktopNotice(
					conversation ? { ...notification, conversation } : notification,
				)
				osRunNotifier()(notice.title, notice.body)
				return
			}
			if (heldWhileLooking(tui?.notifyWhen)) return
			const result = writeTerminalNotification(
				conversation ? { ...notification, conversation } : notification,
				tui?.notificationMethod ?? 'auto',
				{ isTTY: stdout.isTTY, write: writeStdout },
			)
			// Unset is the default, not a request: a stream that cannot show a notice is no news.
			if (
				result.kind === 'request-sent' ||
				notificationFailureShownRef.current ||
				tui?.notifications === undefined
			)
				return

			notificationFailureShownRef.current = true
			pushMessage(
				'system',
				result.kind === 'unavailable'
					? `Terminal notifications are configured but unavailable — ${result.detail}. No further notification failures will be shown.`
					: `Could not send a terminal notification request: ${result.detail}. No further notification failures will be shown.`,
			)
		},
		[
			ctx.tui,
			pushMessage,
			session,
			stdout.isTTY,
			writeStdout,
			conversationNamesRef,
			ctxRef,
			notificationFailureShownRef,
		],
	)

	// The model's own notification (`push_notification`): sent only when the setting names
	// `agent-message`, and not while the person is at the keyboard, where the reply reaches them.
	agentNotifyRef.current = (message) => {
		const tui = ctxRef.current.tui
		if (!agentNotificationEnabled(tui?.notifications)) return { status: 'disabled' }
		if (
			Date.now() - lastKeyAtRef.current < AGENT_NOTIFICATION_PRESENCE_MS ||
			heldWhileLooking(tui?.notifyWhen)
		)
			return { status: 'user-present' }
		const result = writeAgentTerminalNotification(message, tui?.notificationMethod ?? 'auto', {
			isTTY: stdout.isTTY,
			write: writeStdout,
		})
		return result.kind === 'request-sent'
			? { status: 'sent' }
			: { status: 'unavailable', detail: `the terminal cannot show one (${result.detail}).` }
	}

	// The approval notice (terminal and hooks) is held back: it goes out only
	// when a dialog has been open for 6 s with no keypress, and not at all if
	// it was answered first. `ApprovalNotifier` owns the rule.
	const pauseClockRef = useRef(new PauseClock())
	const approvalSendRef = useRef(sendTerminalNotification)
	approvalSendRef.current = sendTerminalNotification
	const approvalNotifierRef = useRef<ApprovalNotifier | null>(null)
	// What the notice says is wanted: read from the card that is up, or else the one waiting to be
	// drawn. Only refs, so the one notifier can hold on to it.
	const askOnScreen = (): TerminalAsk | undefined => {
		if (questionDialogRef.current) return 'question'
		if (planPromptRef.current || cardGate.waits(planCardRef.current)) return 'plan'
		const calls = (permissionShownRef.current ?? permissionAsksRef.current?.shown)?.toolCalls
		if (calls) return permissionAsk(calls.map((call) => call.name))
		return questionRef.current ? 'question' : undefined
	}
	if (approvalNotifierRef.current === null) {
		approvalNotifierRef.current = new ApprovalNotifier({
			now: Date.now,
			setTimer: (run, ms) => {
				const handle = setTimeout(run, ms)
				handle.unref?.()
				return handle
			},
			clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
			lastInteractionAt: () => lastKeyAtRef.current,
			isDialogOpen: () =>
				permissionResolveRef.current !== null ||
				questionDialogRef.current !== null ||
				choicePickerRef.current !== null ||
				planPromptRef.current !== null ||
				scheduleReviewPromptRef.current !== null ||
				saveSkillPromptRef.current !== null ||
				cardGate.holding,
			send: () => {
				const ask = askOnScreen()
				approvalSendRef.current({ kind: 'approval-required', ...(ask ? { ask } : {}) })
			},
		})
	}
	const announceApproval = useCallback(() => approvalNotifierRef.current?.dialogOpened(), [])
	useEffect(() => () => approvalNotifierRef.current?.dispose(), [])

	return {
		decisionPointsRef,
		sendTerminalNotification,
		pauseClockRef,
		approvalNotifierRef,
		askOnScreen,
		announceApproval,
	}
}
