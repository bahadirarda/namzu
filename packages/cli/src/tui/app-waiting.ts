/** Messages that wait: kept when the conversation is left, brought back with it, taken into the message box, and the one a launch came with. */

import type { SessionId } from '@namzu/sdk'

import { newShellRecordId } from '../integrations/sessions/pending-shell.js'
import type { CliSessions } from '../integrations/sessions/store.js'
import { isWaitingShellLine, mergeUndeliveredLiveInput, takenBackIntoBox } from '../rounds/types.js'
import { ORPHAN_NOTICE_PREFIX } from '../rounds/wake-ledger.js'
import type { ComposerDraft } from './Composer.js'
import type { AppScope } from './app-scope.js'
import type { QueuedPrompt } from './app-state.js'
import { leftWaitingLine, notRunLine, readPendingInput } from './pending-input.js'
import type { TriggerId } from './triggers/registry.js'

/** What App hands over, by the names it has there. */
type AnnounceUnfinishedRunsScope = Pick<
	AppScope,
	| 'session'
	| 'wakeLedgerRef'
	| 'recoveringRef'
	| 'appLifetime'
	| 'previousSessionRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'conversationGenRef'
	| 'pushMessage'
>

export function announceUnfinishedRunsIn(app: AnnounceUnfinishedRunsScope): void {
	const { session, wakeLedgerRef, recoveringRef, appLifetime, previousSessionRef } = app
	const { sessionsRef, scopeRef, conversationGenRef, pushMessage } = app

	const source = session?.workflows
	if (!source) return
	// The conversation itself, not its id: a switch clears the notices before the id moves.
	const asked = conversationGenRef.current
	recoveringRef.current = source
		.recoverUnfinished()
		.then(async (notices) => {
			// Where the reply is offered too, going on with it tells the model of the agents,
			// so their line names no other way. Asked of the log: the offer may not be up yet.
			const sessions = sessionsRef.current
			const sessionId = scopeRef.current?.sessionId
			const besideReply =
				sessions &&
				sessionId &&
				notices.some((notice) => notice.lineBesideReply !== undefined) &&
				(await import('./unfinished-reply.js')
					.then((m) => m.unfinishedReply(sessions, sessionId))
					.then((found) => found?.turnId !== undefined)
					.catch(() => false))
			if (previousSessionRef.current !== session || appLifetime.signal.aborted) return
			// Looked up for a conversation that has been left: it is asked again on return.
			if (conversationGenRef.current !== asked) return
			for (const notice of notices) {
				const key = `${ORPHAN_NOTICE_PREFIX}${notice.runIds.join(',')}`
				// Already waiting for the model: not named to the person twice.
				if (wakeLedgerRef.current.workflowIds().includes(key)) continue
				wakeLedgerRef.current.noteWorkflowEnd(key, notice.text)
				pushMessage('system', (besideReply && notice.lineBesideReply) || notice.line)
			}
		})
		.catch(() => undefined)
}

/** What App hands over, by the names it has there. */
type LeaveWaitingMessagesScope = Pick<
	AppScope,
	| 'keepShellRecords'
	| 'roundQueueRef'
	| 'replaceQueued'
	| 'scopeRef'
	| 'pendingInputStoreRef'
	| 'saidRef'
	| 'pendingInputFile'
	| 'waitingMessages'
	| 'currentHeld'
	| 'draftToKeep'
	| 'conversationGenRef'
>

/**
 * The conversation is about to be left: what waits stays in its folder for when
 * it is resumed. On a quit the box's restored text stays with it; on a switch to
 * another conversation the box goes with the person, so it is not left behind.
 * `along` goes to the next conversation too. Answers what to say of the rest.
 */
export function leaveWaitingMessagesIn(
	app: LeaveWaitingMessagesScope,
	withBox: boolean,
	along: readonly QueuedPrompt[] = [],
): string | undefined {
	const { keepShellRecords, roundQueueRef, replaceQueued, scopeRef, pendingInputStoreRef } = app
	const { saidRef, pendingInputFile, waitingMessages, currentHeld, draftToKeep } = app
	const { conversationGenRef } = app

	// A command's record that waits for a turn of its own stays with this conversation.
	const waiting = roundQueueRef.current.items()
	const records = waiting.flatMap((item) =>
		item.kind === 'human' && item.shell
			? [
					{
						id: newShellRecordId(),
						owner: scopeRef.current?.sessionId,
						generation: conversationGenRef.current,
						text: item.text,
					},
				]
			: [],
	)
	if (records.length > 0) {
		keepShellRecords(records)
		replaceQueued(waiting.filter((item) => !(item.kind === 'human' && item.shell)))
	}
	const file = pendingInputFile()
	const left = waitingMessages().filter((item) => !along.includes(item))
	pendingInputStoreRef.current.leave(
		file,
		left,
		withBox ? (currentHeld() ?? draftToKeep()) : undefined,
	)
	// Said to this conversation, so it does not go on to the next one.
	if (file) saidRef.current = []
	return leftWaitingLine(left)
}

/** What App hands over, by the names it has there. */
type RestoreWaitingMessagesScope = Pick<
	AppScope,
	| 'setComposerDraft'
	| 'composerDraftTokenRef'
	| 'pendingInputStoreRef'
	| 'pendingInputFile'
	| 'heldInputRef'
	| 'boxContentRef'
	| 'currentHeld'
>

/**
 * A resumed conversation's unsent messages go back to the box, in the order
 * they were sent, after whatever is already typed there. They are not sent:
 * the person decides. Returns the row to show, and whether anything went to the
 * box, or undefined when nothing was waiting.
 */
export function restoreWaitingMessagesIn(
	app: RestoreWaitingMessagesScope,
	sessionId: SessionId,
	from?: CliSessions,
): { readonly line: string; readonly toBox: boolean } | undefined {
	const { setComposerDraft, composerDraftTokenRef, pendingInputStoreRef, pendingInputFile } = app
	const { heldInputRef, boxContentRef, currentHeld } = app

	const file = pendingInputFile(sessionId, from)
	const restored = file ? readPendingInput(file) : null
	if (!restored || !file) {
		// Text carried over from a conversation just left is the box's only copy now.
		if (heldInputRef.current) {
			pendingInputStoreRef.current.sync(file, [], currentHeld())
		}
		return undefined
	}
	const notRun = restored.notRun ? notRunLine(restored.notRun) : ''
	if (restored.count === 0) {
		pendingInputStoreRef.current.given(file, currentHeld())
		return { line: notRun, toBox: false }
	}
	const typed = boxContentRef.current
	const hadTyped = typed.text.trim().length > 0 || typed.attachments.length > 0
	const text = hadTyped ? `${typed.text.replace(/\n+$/, '')}\n${restored.text}` : restored.text
	const attachments = [...(hadTyped ? typed.attachments : []), ...restored.attachments]
	const triggers = restored.triggers
	heldInputRef.current = { phase: 'pending', text, attachments, triggers }
	pendingInputStoreRef.current.given(file, currentHeld())
	composerDraftTokenRef.current += 1
	setComposerDraft({
		token: composerDraftTokenRef.current,
		text,
		...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
		...(triggers.length > 0 ? { triggers: triggers as TriggerId[] } : {}),
	})
	const n = restored.count
	return {
		line: `${n} message${n === 1 ? '' : 's'} you had waiting ${n === 1 ? 'is' : 'are'} back in the box${hadTyped ? ', after what you had typed' : ''}. Press Enter to send.${notRun && ` ${notRun}`}`,
		toBox: true,
	}
}

/** What App hands over, by the names it has there. */
type TakeAllPendingScope = Pick<
	AppScope,
	'roundQueueRef' | 'setQueuePause' | 'replaceQueued' | 'activeTurnInboxRef'
>

/**
 * Up on an empty box, and Esc: every message waiting, the ones the reply has
 * not read yet and the ones queued for after it, moves into the box in the
 * order they were sent, one per line. Nothing is sent. A waiting item that is
 * not a typed message (a notice) stays where it is, and with `messagesOnly`
 * so does a typed command: a stop never joins text onto a command line. The last
 * `!` line comes back only when nothing but those waits, and puts the box in shell mode.
 */
export function takeAllPendingIn(
	app: TakeAllPendingScope,
	messagesOnly?: boolean,
): Omit<ComposerDraft, 'token'> | null {
	const { roundQueueRef, setQueuePause, replaceQueued, activeTurnInboxRef } = app

	const steers = activeTurnInboxRef.current?.withdraw() ?? []
	const waiting = mergeUndeliveredLiveInput(roundQueueRef.current.items(), steers)
	const taken = takenBackIntoBox(waiting, messagesOnly)
	if (taken.length === 0) return null
	const leaving = new Set<QueuedPrompt>(taken)
	const remaining = waiting.filter((prompt) => !leaving.has(prompt))
	replaceQueued(remaining)
	if (remaining.length === 0) setQueuePause(null)
	if (isWaitingShellLine(taken[0])) return { text: taken[0]?.text.slice(1) ?? '', shell: true }
	const attachments = taken.flatMap((prompt) => prompt.attachments ?? [])
	const triggers = [...new Set(taken.flatMap((prompt) => prompt.triggers ?? []))]
	const texts = taken.map((prompt) => prompt.recallText ?? prompt.text)
	// Each message's pasted stretches, moved to where its text now begins.
	let at = 0
	const pasted = taken.flatMap((prompt, index) => {
		const from = at
		at += (texts[index]?.length ?? 0) + 1
		return (prompt.pasted ?? []).map(({ start, end }) => ({
			start: start + from,
			end: end + from,
		}))
	})
	return {
		text: texts.join('\n'),
		...(attachments.length > 0 ? { attachments } : {}),
		...(triggers.length > 0 ? { triggers } : {}),
		...(pasted.length > 0 ? { pasted } : {}),
		...(taken[0]?.words ? { words: true } : {}),
	}
}

/** What App hands over, by the names it has there. */
type SendLaunchMessageScope = Pick<
	AppScope,
	| 'initialCtx'
	| 'state'
	| 'phase'
	| 'session'
	| 'permission'
	| 'choicePicker'
	| 'resumeOpeningRef'
	| 'resumeSwitchingRef'
	| 'launchAwaitsChoiceRef'
	| 'textPrompt'
	| 'setComposerDraft'
	| 'composerDraftTokenRef'
	| 'leavingRef'
	| 'pushMessage'
	| 'handleSubmit'
	| 'launchResumePickerRef'
	| 'launchMessageRef'
>

export function sendLaunchMessageIn(app: SendLaunchMessageScope) {
	const { initialCtx, state, phase, session, permission, choicePicker, resumeOpeningRef } = app
	const { resumeSwitchingRef, launchAwaitsChoiceRef, textPrompt, setComposerDraft } = app
	const { composerDraftTokenRef, leavingRef, pushMessage, handleSubmit } = app
	const { launchResumePickerRef, launchMessageRef } = app

	const message = launchMessageRef.current
	if (message === undefined && !launchAwaitsChoiceRef.current) return
	if (
		phase !== 'ready' ||
		state !== 'idle' ||
		!session?.hasProvider ||
		permission !== null ||
		textPrompt !== null ||
		choicePicker !== null ||
		launchResumePickerRef.current !== undefined ||
		resumeOpeningRef.current ||
		resumeSwitchingRef.current ||
		leavingRef.current
	)
		return
	if (message === undefined) {
		// The list was left: a message handed over from now on is for the conversation here.
		launchAwaitsChoiceRef.current = false
		return
	}
	launchMessageRef.current = undefined
	// The picker was left without a conversation, or the piped input the message is about
	// never arrived: the message, which may be all there is of it, waits in the box.
	const late = initialCtx.launchSettings?.pipedLate === true
	if (launchAwaitsChoiceRef.current || late) {
		launchAwaitsChoiceRef.current = false
		composerDraftTokenRef.current += 1
		setComposerDraft({
			token: composerDraftTokenRef.current,
			ahead: true,
			words: true,
			text: message.text,
			...(message.pasted ? { pasted: message.pasted } : {}),
		})
		pushMessage(
			'system',
			late
				? 'The piped input did not arrive in time, so your launch message is in the box, not sent. Press Enter to send it without the input, or run the command again.'
				: 'No conversation was chosen, so your launch message is in the box, not sent. Press Enter to send it here.',
		)
		return
	}
	handleSubmit(message.text, undefined, 'submit', {
		source: 'launch-message',
		...(message.pasted ? { pasted: message.pasted } : {}),
	})
}
