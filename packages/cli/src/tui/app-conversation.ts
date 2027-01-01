/** What is done with the conversation on screen: its title, archiving it, a word about a reply. */

import {
	DiskMessageFeedbackStore,
	type MessageId,
	type SessionId,
	type TurnId,
	generateTurnId,
} from '@namzu/sdk'

import { generateTitle } from '../integrations/sessions/ai-title.js'
import { ownWordsOfConversation } from '../integrations/sessions/display-title.js'
import {
	ConversationIndexRefreshError,
	archiveConversation,
	loadConversation,
	setTitle,
	titleOf,
	titlesOf,
} from '../integrations/sessions/store.js'
import type { SideModel } from '../integrations/small-model/side-model.js'
import type { AppScope } from './app-scope.js'
import { explainFailure } from './plain-failure.js'

/** What App hands over, by the names it has there. */
type RecordFeedbackScope = Pick<AppScope, 'sessionsRef' | 'pushMessage' | 'pushSystem'>

export function recordFeedbackIn(
	app: RecordFeedbackScope,
	sessionId: SessionId,
	messageIdValue: string,
	rating: 'good' | 'bad',
	note?: string,
) {
	const { sessionsRef, pushMessage, pushSystem } = app

	const sessions = sessionsRef.current
	if (!sessions) {
		pushSystem('error', 'Could not record feedback: this conversation is not being saved.')
		return
	}
	// Feedback lives beside the conversation's log (`<session-id>/feedback/`)
	// and is checked against it: a rating names a message that log holds.
	// Bound to the exact conversation captured with the streamed message;
	// `/resume` may change the active scope before a delayed click.
	const store = new DiskMessageFeedbackStore({ paths: sessions.paths })
	const messageId = messageIdValue as MessageId
	void (async () => {
		try {
			// A later rating replaces the first. Read-then-write preserves the
			// store's owner-version collision check instead of blind overwrite.
			const current = (await store.listMessageFeedback({ sessionId })).find(
				(record) => record.messageId === messageId,
			)
			const record = await store.putMessageFeedback({
				sessionId,
				messageId,
				rating,
				...(note ? { note } : {}),
				expectedVersion: current?.ownerVersion ?? 0,
			})
			pushMessage('system', `Recorded ${record.rating} for ${record.messageId}.`)
		} catch (error) {
			pushSystem('error', explainFailure(error, 'Could not record feedback.'))
		}
	})()
}

/** What App hands over, by the names it has there. */
type ArchiveCurrentConversationScope = Pick<
	AppScope,
	| 'onExitSummary'
	| 'state'
	| 'roundQueueRef'
	| 'compactingRef'
	| 'abortRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'conversationMaterializedRef'
	| 'closeAndExit'
	| 'goalActivation'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'setConversationMutation'
	| 'exportingRef'
	| 'pushMessage'
>

export function archiveCurrentConversationIn(app: ArchiveCurrentConversationScope): void {
	const { onExitSummary, state, roundQueueRef, compactingRef, abortRef, sessionsRef } = app
	const { scopeRef, conversationMaterializedRef, closeAndExit, goalActivation } = app
	const { persistenceTailRef, conversationGenRef, hasUnsettledTurn } = app
	const { conversationMutationRef, setConversationMutation, exportingRef, pushMessage } = app

	if (conversationMutationRef.current) return
	const sessions = sessionsRef.current
	const sessionId = scopeRef.current?.sessionId
	if (!sessions || !sessionId || !conversationMaterializedRef.current) {
		pushMessage(
			'system',
			!conversationMaterializedRef.current
				? 'There is no conversation to archive yet — send a message first.'
				: 'Cannot archive this conversation because it is not being saved.',
		)
		return
	}
	if (
		state !== 'idle' ||
		abortRef.current !== null ||
		hasUnsettledTurn() ||
		roundQueueRef.current.items().length > 0 ||
		compactingRef.current ||
		exportingRef.current
	) {
		pushMessage(
			'system',
			'A reply, queued message, summary or export is still running. Wait for it to finish, then archive.',
		)
		return
	}

	const generation = conversationGenRef.current
	conversationMutationRef.current = 'archive'
	setConversationMutation('archive')
	void (async () => {
		let archived = false
		try {
			await persistenceTailRef.current
			if (
				conversationGenRef.current !== generation ||
				scopeRef.current?.sessionId !== sessionId ||
				hasUnsettledTurn(generation) ||
				roundQueueRef.current.items().length > 0
			) {
				throw new Error('the active conversation changed before archive publication')
			}
			await archiveConversation(sessions, sessionId)
			archived = true
			goalActivation.clear()
			onExitSummary?.({})
			closeAndExit()
		} catch (error) {
			pushMessage(
				'system',
				error instanceof ConversationIndexRefreshError
					? error.message
					: explainFailure(error, 'Could not archive this conversation.'),
			)
		} finally {
			if (!archived && conversationMutationRef.current === 'archive') {
				conversationMutationRef.current = null
				setConversationMutation(null)
			}
		}
	})()
}

/** What App hands over, by the names it has there. */
type StartGeneratedTitleScope = Pick<
	AppScope,
	| 'roundQueueRef'
	| 'activeTurnTokenRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'setConversationNames'
	| 'generatedTitleAttemptsRef'
	| 'pendingGeneratedTitleRef'
	| 'flushGeneratedTitle'
>

/**
 * Ask the small model for a name on a human message, for as long as the
 * conversation has none (the desktop host follows the same rule).
 *
 * A side job: it runs beside the turn, never delays or fails it, one request
 * at a time, and a conversation that already has a name or a title is left alone. The title
 * shows at once in the terminal title and is saved for `/resume` when the log
 * is free.
 */
export function startGeneratedTitleIn(
	app: StartGeneratedTitleScope,
	sideModel: SideModel | undefined,
	sessionId: SessionId,
	turnId: TurnId,
	message: string,
) {
	const { roundQueueRef, activeTurnTokenRef, sessionsRef, scopeRef, setConversationNames } = app
	const { generatedTitleAttemptsRef, pendingGeneratedTitleRef, flushGeneratedTitle } = app

	const sessions = sessionsRef.current
	if (!sideModel || !sessions || !generatedTitleAttemptsRef.current.begin(sessionId)) return
	void (async () => {
		try {
			const existing = await titlesOf(sessions, sessionId)
			if (existing.named !== undefined || existing.generated !== undefined) {
				generatedTitleAttemptsRef.current.settle(sessionId)
				return
			}
			const title = await generateTitle({
				sideModel,
				sessionId,
				turnId,
				message,
				signal: AbortSignal.timeout(30_000),
			})
			if (title === undefined) {
				generatedTitleAttemptsRef.current.fail(sessionId)
				return
			}
			generatedTitleAttemptsRef.current.settle(sessionId)
			pendingGeneratedTitleRef.current = { sessionId, title }
			if (scopeRef.current?.sessionId === sessionId) {
				setConversationNames((names) => (names.named !== undefined ? names : { generated: title }))
			}
			// Saved at the end of a turn (or now, if none is running), never
			// while one starts: the turn's claim on the log does not wait.
			if (activeTurnTokenRef.current === null && roundQueueRef.current.items().length === 0) {
				await flushGeneratedTitle()
			}
		} catch {
			generatedTitleAttemptsRef.current.fail(sessionId)
		}
	})()
}

/** What App hands over, by the names it has there. */
type DoTitleScope = Pick<
	AppScope,
	| 'textPromptTokenRef'
	| 'setTextPrompt'
	| 'sessionsRef'
	| 'setConversationNames'
	| 'pushMessage'
	| 'pushSystem'
	| 'materializeConversation'
	| 'idleStateRef'
>

/**
 * `/rename` (and the older `/title` alias): edit or set the name this
 * conversation appears under.
 *
 * A bare command opens a prefilled host prompt rather than printing usage or
 * clearing. The result never goes through the model composer, queue, or prompt
 * history; it is a session-store operation with the session id captured here.
 */
export async function doTitleIn(app: DoTitleScope, title: string, clear: boolean) {
	const { textPromptTokenRef, setTextPrompt, sessionsRef, setConversationNames } = app
	const { pushMessage, pushSystem, materializeConversation, idleStateRef } = app

	const scope = await materializeConversation()
	const sessions = sessionsRef.current
	if (!sessions || !scope) {
		pushMessage('system', 'Conversation history is unavailable in this folder.')
		return
	}
	try {
		if (!clear && title === '') {
			// No name given: the small model names the conversation from what was said so
			// far. With no small model, or nothing to name yet, the editor opens instead.
			const sideModel = idleStateRef.current.session?.sideModel
			if (sideModel) {
				pushMessage('system', 'Naming this conversation...')
				let generated: string | undefined
				try {
					generated = await generateTitle({
						sideModel,
						sessionId: scope.sessionId,
						turnId: generateTurnId(),
						message: ownWordsOfConversation(await loadConversation(sessions, scope.sessionId)),
						signal: AbortSignal.timeout(30_000),
					})
				} catch {
					// Any failure falls through to the editor below.
					generated = undefined
				}
				if (generated !== undefined) {
					await setTitle(sessions, scope.sessionId, generated)
					setConversationNames({ named: generated })
					pushMessage('system', `Named "${generated}".`)
					return
				}
				pushMessage('system', "Couldn't generate a name from this conversation yet.")
			}
			const current = await titleOf(sessions, scope.sessionId)
			textPromptTokenRef.current += 1
			setTextPrompt({
				token: textPromptTokenRef.current,
				kind: 'conversation-title',
				title: current === undefined ? 'Name conversation' : 'Rename conversation',
				placeholder: 'Type a name and press Enter',
				emptyNotice: 'A conversation name cannot be empty. Press Esc to cancel.',
				initialValue: current ?? '',
				sessionId: scope.sessionId,
			})
			return
		}
		await setTitle(sessions, scope.sessionId, clear ? '' : title)
		setConversationNames(clear || title.trim() === '' ? {} : { named: title.trim() })
		pushMessage(
			'system',
			clear
				? 'Name removed. /resume will list this conversation by its opening message again.'
				: `Named "${title}".`,
		)
	} catch (err) {
		pushSystem('error', explainFailure(err, 'Could not save the name.'))
	}
}
