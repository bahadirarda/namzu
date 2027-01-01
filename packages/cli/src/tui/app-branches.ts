/** Leaving the line of a conversation: a fork, an earlier prompt edited, a rewind. */

import { type SessionId, turnsLeftByRewinds, turnsReplacedByEdits } from '@namzu/sdk'

import { renderRestore, renderRestoreNote } from '../checkpoints/store.js'
import { displayConversationTitle } from '../integrations/sessions/display-title.js'
import { journalOf } from '../integrations/sessions/journal-trail.js'
import {
	forkConversation,
	forkConversationBeforeUser,
	readConversationRecords,
	setTitle,
} from '../integrations/sessions/store.js'
import type { AppScope } from './app-scope.js'
import { attachmentDirOf } from './attachment-rows.js'
import { type EditablePrompt, editablePrompts } from './edit-prompts.js'
import { countedMonitorRow } from './monitor-event-rows.js'
import { plural } from './person-terms.js'
import { explainFailure } from './plain-failure.js'
import { latestAssistantOutput, projectConversation } from './project-conversation.js'
import { trailFromRecords } from './restored-rows.js'
import {
	REWIND_COUNT_BUDGET_MS,
	type RewindOption,
	buildRewindRows,
	countRewindRows,
	openRewind,
} from './rewind.js'

/** What App hands over, by the names it has there. */
type DoForkScope = Pick<
	AppScope,
	| 'setMessages'
	| 'modelHistoryRef'
	| 'palDefinitionRef'
	| 'session'
	| 'roundQueueRef'
	| 'endLimitWait'
	| 'hydrateSavedChildren'
	| 'abortRef'
	| 'resetConversationActivity'
	| 'sessionsRef'
	| 'sourceDeliveryPollRef'
	| 'goalActivation'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'setConversationMutation'
	| 'resetTranscript'
	| 'pushMessage'
	| 'pushSystem'
	| 'moveAddedFolders'
	| 'materializeConversation'
>

/**
 * `/fork`: continue in a copy, leaving this conversation where it is.
 *
 * Refused while a turn is running or still unwinding, rather than interrupted
 * like `/resume` does. The two look similar and are not: `/resume` LEAVES a
 * conversation, so an interrupted reply landing in the one being left is
 * where it belongs. A fork stays here — the reply would land in the original,
 * the screen would go on showing it, and the copy would be missing the last
 * thing the operator watched arrive.
 */
export async function doForkIn(app: DoForkScope, title?: string) {
	const { setMessages, modelHistoryRef, palDefinitionRef, session, roundQueueRef } = app
	const { endLimitWait, hydrateSavedChildren, abortRef, resetConversationActivity } = app
	const { sessionsRef, sourceDeliveryPollRef, goalActivation, wakeGoalDriver } = app
	const { persistenceTailRef, conversationGenRef, hasUnsettledTurn } = app
	const { conversationMutationRef, setConversationMutation, resetTranscript, pushMessage } = app
	const { pushSystem, moveAddedFolders, materializeConversation } = app

	if (palDefinitionRef.current) {
		pushMessage(
			'system',
			'Forking Pal conversations is not available yet. Use /new for a separately claimed conversation.',
		)
		return
	}
	if (conversationMutationRef.current) return
	if (abortRef.current) {
		pushMessage(
			'system',
			'A reply is still running. Forking now would copy a conversation whose last reply is not in it yet — press esc to stop it, then fork.',
		)
		return
	}
	if (hasUnsettledTurn()) {
		pushMessage(
			'system',
			'A reply was stopped and is still being saved. Wait for it to finish before forking.',
		)
		return
	}
	if (roundQueueRef.current.items().length > 0) {
		pushMessage(
			'system',
			'Queued prompts have not run yet. Wait for them to finish before forking.',
		)
		return
	}

	conversationMutationRef.current = 'fork'
	setConversationMutation('fork')
	try {
		const scope = await materializeConversation()
		const sessions = sessionsRef.current
		if (!sessions || !scope) {
			pushMessage('system', 'Conversation history is unavailable in this folder.')
			return
		}
		// The settlement guard above establishes that no current-generation
		// turn can attach another write after this read. The remaining tail may
		// still be writing, so the fork waits for that exact durable snapshot.
		await persistenceTailRef.current
		const original = scope.sessionId
		const forked = await forkConversation(sessions, original)
		if (title) {
			await setTitle(sessions, forked.id, title)
			forked.title = title
		}
		// The fork owns the displayed history, except for host-only results
		// delivered to the original conversation's sidecar inbox.
		// What began in the original stays its own: a finished `!` command waiting for a
		// message, and one still running.
		conversationGenRef.current += 1
		scope.sessionId = forked.id
		moveAddedFolders(original as SessionId, forked.id)
		// What waited for a limit belongs to the conversation left behind.
		endLimitWait()
		void session?.changeConversation?.({
			from: original as SessionId,
			reason: 'replaced',
			starting: 'fork',
		})
		// The copy's own history: the original's messages name ids the copy's
		// log never gave out, and the next send would be refused.
		modelHistoryRef.current = forked.messages
		resetTranscript({ closeSidePane: true })
		setMessages((previous) => previous.filter((message) => !message.sourceDelivery))
		sourceDeliveryPollRef.current()
		resetConversationActivity()
		void hydrateSavedChildren()
		session?.resetTaskStore?.()
		goalActivation.clear()
		wakeGoalDriver()
		pushMessage(
			'system',
			`Forked into "${displayConversationTitle(forked.title)}" — ${plural(forked.copied, 'message')} copied. This screen continues in the copy; ${original} is unchanged and still in /resume.`,
		)
	} catch (err) {
		pushSystem('error', explainFailure(err, 'Could not fork.'))
	} finally {
		conversationMutationRef.current = null
		setConversationMutation(null)
	}
}

/** What App hands over, by the names it has there. */
type OpenPromptEditorScope = Pick<
	AppScope,
	| 'messages'
	| 'modelHistoryRef'
	| 'palDefinitionRef'
	| 'state'
	| 'setPhase'
	| 'session'
	| 'roundQueueRef'
	| 'compactingRef'
	| 'setEditList'
	| 'rewindRef'
	| 'rewindGenRef'
	| 'setRewindView'
	| 'editCommittedRef'
	| 'abortRef'
	| 'sessionsRef'
	| 'scopeRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'pushMessage'
>

/** Open the rewind picker after the composer's second empty Esc, or `/rewind`. */
export function openPromptEditorIn(app: OpenPromptEditorScope) {
	const { messages, modelHistoryRef, palDefinitionRef, state, setPhase, session } = app
	const { roundQueueRef, compactingRef, setEditList, rewindRef, rewindGenRef } = app
	const { setRewindView, editCommittedRef, abortRef, sessionsRef, scopeRef } = app
	const { hasUnsettledTurn, conversationMutationRef, pushMessage } = app

	if (palDefinitionRef.current) {
		pushMessage('system', 'Rewinding is not available in a Pal conversation yet.')
		return
	}
	if (conversationMutationRef.current || compactingRef.current) return
	if (abortRef.current || state !== 'idle' || hasUnsettledTurn()) {
		pushMessage(
			'system',
			'A reply is still running or being saved. Wait for it to finish before rewinding.',
		)
		return
	}
	if (roundQueueRef.current.items().length > 0) {
		pushMessage('system', 'Queued prompts must finish before the conversation can be rewound.')
		return
	}
	const history = modelHistoryRef.current
	if (history.length === 0 && messages.length === 0) return
	const candidates = editablePrompts(history, messages)
	const store = session?.checkpoints
	void (async () => {
		if (store) await store.open().catch(() => undefined)
		// Turns whose message was edited since are placed by the log; a log that cannot be read
		// leaves them unplaced, and their files are then not offered.
		const sessions = sessionsRef.current
		const scope = scopeRef.current
		const records =
			sessions && scope
				? (await readConversationRecords(sessions, scope.sessionId, 'tolerant').catch(() => null))
						?.records
				: undefined
		const left: ReadonlySet<string> = turnsLeftByRewinds(records ?? [])
		const rows = buildRewindRows(
			candidates,
			// A turn a rewind took out stands at no prompt.
			store
				?.list({ includeSkipped: true })
				.filter((turn) => !left.has(turn.turnId)),
			history,
			turnsReplacedByEdits(records ?? []),
		)
		const generation = rewindGenRef.current + 1
		rewindGenRef.current = generation
		setEditList(candidates)
		editCommittedRef.current = false
		setRewindView({
			rows,
			state: openRewind(rows.length),
			openedAt: Date.now(),
		})
		setPhase('edit')
		if (!store) return
		// Newest first and under one budget; the dialog is usable meanwhile.
		void countRewindRows(rows, (from, expired) => store.rewindSummary(from, expired), {
			now: Date.now,
			budgetMs: REWIND_COUNT_BUDGET_MS,
			onRow: (index, summary) => {
				const current = rewindRef.current
				if (!current || rewindGenRef.current !== generation) return
				setRewindView({
					...current,
					rows: current.rows.map((row, at) =>
						at === index && row.files.kind === 'changes'
							? { ...row, files: { ...row.files, summary } }
							: row,
					),
				})
			},
		})
	})()
}

/** What App hands over, by the names it has there. */
type ForkBeforePromptScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'lastAssistantMessage'
	| 'lastCompletedOutputRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'setPhase'
	| 'session'
	| 'monitorEventRowsRef'
	| 'setUsage'
	| 'settleAllRef'
	| 'roundQueueRef'
	| 'editList'
	| 'setEditList'
	| 'setRewindView'
	| 'editCommittedRef'
	| 'setComposerDraft'
	| 'setHandoffPark'
	| 'endLimitWait'
	| 'limitHitsRef'
	| 'autoResumeAttemptRef'
	| 'limitTriesRef'
	| 'selfMendingPauseRowRef'
	| 'composerDraftTokenRef'
	| 'nextId'
	| 'hydrateSavedChildren'
	| 'activeTurnTokenRef'
	| 'cancelPendingModelSwitch'
	| 'resetConversationActivity'
	| 'sessionsRef'
	| 'scopeRef'
	| 'sourceDeliveryPollRef'
	| 'conversationMaterializedRef'
	| 'goalActivation'
	| 'wakeGoalDriver'
	| 'persistenceTailRef'
	| 'conversationGenRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'setConversationMutation'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'showTurnDurationRef'
	| 'moveAddedFolders'
	| 'ensureSessions'
>

/**
 * Continue the conversation from before the selected prompt: write a fork
 * holding everything ahead of it, switch to it, and put the prompt back in
 * the composer. The original stays unchanged and in /resume. Throws a plain
 * sentence when it cannot.
 */
export async function forkBeforePromptIn(app: ForkBeforePromptScope, target: EditablePrompt) {
	const { ctxRef, lastAssistantMessage, lastCompletedOutputRef, setMessages } = app
	const { modelHistoryRef, setPhase, session, monitorEventRowsRef, setUsage, settleAllRef } = app
	const { roundQueueRef, editList, setEditList, setRewindView, editCommittedRef } = app
	const { setComposerDraft, setHandoffPark, endLimitWait, limitHitsRef } = app
	const { autoResumeAttemptRef, limitTriesRef, selfMendingPauseRowRef } = app
	const { composerDraftTokenRef, nextId, hydrateSavedChildren, activeTurnTokenRef } = app
	const { cancelPendingModelSwitch, resetConversationActivity, sessionsRef, scopeRef } = app
	const { sourceDeliveryPollRef, conversationMaterializedRef, goalActivation } = app
	const { wakeGoalDriver, persistenceTailRef, conversationGenRef, hasUnsettledTurn } = app
	const { conversationMutationRef, setConversationMutation, resetTranscript } = app
	const { printLiveRowsBeforeClear, pushMessage, showTurnDurationRef, moveAddedFolders } = app
	const { ensureSessions } = app

	if (editCommittedRef.current || conversationMutationRef.current) return
	if (hasUnsettledTurn() || roundQueueRef.current.items().length > 0) {
		throw new Error(
			'The conversation changed while the rewind dialog was open. Nothing was changed; open it again.',
		)
	}

	editCommittedRef.current = true
	conversationMutationRef.current = 'edit'
	setConversationMutation('edit')
	const generation = conversationGenRef.current
	try {
		const sessions = sessionsRef.current ?? (await ensureSessions().then(() => sessionsRef.current))
		const scope = scopeRef.current
		if (!sessions || !scope) {
			throw new Error('Conversation history is unavailable in this folder.')
		}
		const source = scope.sessionId
		await persistenceTailRef.current
		if (
			conversationGenRef.current !== generation ||
			scope.sessionId !== source ||
			hasUnsettledTurn(generation)
		) {
			throw new Error('the active conversation changed before the branch could be created')
		}

		const forked = await forkConversationBeforeUser(
			sessions,
			source,
			target.userOrdinal,
			target.message,
		)
		// A branch restored from before a compaction has messages the list
		// does not, so its rows are read from the messages themselves.
		const readablePrefix = forked.restored
			? []
			: editList.slice(0, target.userOrdinal).map((prompt) => prompt.displayText)

		cancelPendingModelSwitch()
		conversationGenRef.current += 1
		setUsage(null)
		// A pause belongs to the conversation it paused; another one does not inherit it.
		setHandoffPark(null)
		autoResumeAttemptRef.current = 0
		limitHitsRef.current = 0
		limitTriesRef.current = 0
		selfMendingPauseRowRef.current.forget()
		resetConversationActivity()
		session?.resetTaskStore?.()
		activeTurnTokenRef.current = null
		goalActivation.clear()
		wakeGoalDriver()
		scope.sessionId = forked.id
		moveAddedFolders(source as SessionId, forked.id)
		endLimitWait()
		void session?.changeConversation?.({ from: source as SessionId, reason: 'replaced' })
		conversationMaterializedRef.current = true
		sourceDeliveryPollRef.current()
		void hydrateSavedChildren()
		modelHistoryRef.current = forked.messages
		lastAssistantMessage.current = null
		const persistedOutput = latestAssistantOutput(forked.messages)
		lastCompletedOutputRef.current = persistedOutput
			? { text: persistedOutput, provenance: 'persisted' }
			: null

		await printLiveRowsBeforeClear()
		settleAllRef.current = false
		resetTranscript({ closeSidePane: true })
		setMessages(
			projectConversation(forked.messages, nextId, readablePrefix, {
				trail: trailFromRecords(journalOf(forked.messages)),
				cwd: ctxRef.current.cwd,
				showTurnDuration: showTurnDurationRef.current,
				attachmentDir: attachmentDirOf(sessions, forked.id),
			}).map((row) => countedMonitorRow(row, monitorEventRowsRef.current?.delivered)),
		)
		composerDraftTokenRef.current += 1
		setComposerDraft({
			token: composerDraftTokenRef.current,
			// The message as it was, where the list held a shortened one.
			text:
				forked.selected.content === target.message.content
					? (target.draftText ?? target.displayText)
					: forked.selected.content,
			...(forked.selected.attachments && forked.selected.attachments.length > 0
				? { attachments: [...forked.selected.attachments] }
				: {}),
		})
		setEditList([])
		setRewindView(null)
		setPhase('ready')
		pushMessage(
			'system',
			`Forked into "${displayConversationTitle(forked.title)}" before the selected prompt. Edit it below; the original is unchanged and remains in /resume.`,
		)
	} finally {
		editCommittedRef.current = false
		conversationMutationRef.current = null
		setConversationMutation(null)
	}
}

/** What App hands over, by the names it has there. */
type RewindSummarizeScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'setMessages'
	| 'modelHistoryRef'
	| 'setPhase'
	| 'session'
	| 'setCompactionTally'
	| 'settleAllRef'
	| 'compactingRef'
	| 'editList'
	| 'setEditList'
	| 'setRewindView'
	| 'setComposerDraft'
	| 'composerDraftTokenRef'
	| 'nextId'
	| 'sessionsRef'
	| 'scopeRef'
	| 'setContextHidden'
	| 'idleCompactionRef'
	| 'resetTranscript'
	| 'printLiveRowsBeforeClear'
	| 'pushMessage'
	| 'showTurnDurationRef'
>

/** Summarise the conversation before or from the chosen prompt, in place. */
export async function rewindSummarizeIn(
	app: RewindSummarizeScope,
	target: EditablePrompt,
	option: 'summarize' | 'summarize_up_to',
	context?: string,
) {
	const { ctxRef, setMessages, modelHistoryRef, setPhase, session, setCompactionTally } = app
	const { settleAllRef, compactingRef, editList, setEditList, setRewindView } = app
	const { setComposerDraft, composerDraftTokenRef, nextId, sessionsRef, scopeRef } = app
	const { setContextHidden, idleCompactionRef, resetTranscript, printLiveRowsBeforeClear } = app
	const { pushMessage, showTurnDurationRef } = app

	const compactRange = session?.compactRange
	if (!compactRange) throw new Error('This conversation cannot be summarized.')
	const history = modelHistoryRef.current
	if (!history.includes(target.message)) {
		throw new Error(
			'That message is no longer in the active context. Choose a more recent message.',
		)
	}
	if (compactingRef.current) return
	compactingRef.current = true
	try {
		const result = await compactRange({
			messages: history,
			...(option === 'summarize' ? { from: target.message } : { until: target.message }),
			...(context ? { instructions: context } : {}),
		})
		if (!result) throw new Error('There is nothing to summarize in that part of the conversation.')
		modelHistoryRef.current = [...result.messages]
		// The history is shorter: the meter and the idle compactor wait for the next reply's size.
		setContextHidden(true)
		if (idleCompactionRef.current) {
			idleCompactionRef.current.contextTokens.current = undefined
			idleCompactionRef.current.compactor.contextChanged()
		}
		const at = editList.indexOf(target)
		const readable =
			option === 'summarize'
				? editList.slice(0, Math.max(0, at)).map((prompt) => prompt.displayText)
				: editList.slice(Math.max(0, at)).map((prompt) => prompt.displayText)
		await printLiveRowsBeforeClear()
		settleAllRef.current = false
		resetTranscript()
		setMessages(
			projectConversation(result.messages, nextId, readable, {
				cwd: ctxRef.current.cwd,
				showTurnDuration: showTurnDurationRef.current,
				...(sessionsRef.current && scopeRef.current
					? { attachmentDir: attachmentDirOf(sessionsRef.current, scopeRef.current.sessionId) }
					: {}),
			}),
		)
		if (option === 'summarize') {
			composerDraftTokenRef.current += 1
			setComposerDraft({
				token: composerDraftTokenRef.current,
				text: target.draftText ?? target.displayText,
				...(target.message.attachments && target.message.attachments.length > 0
					? { attachments: [...target.message.attachments] }
					: {}),
			})
		}
		setCompactionTally((tally) => ({
			...tally,
			passes: tally.passes + 1,
			summaries: tally.summaries + 1,
		}))
		setEditList([])
		setRewindView(null)
		setPhase('ready')
		pushMessage('system', 'Conversation summarized.')
	} finally {
		compactingRef.current = false
	}
}

/** What App hands over, by the names it has there. */
type RunRewindChoiceScope = Pick<
	AppScope,
	| 'ctxRef'
	| 'setPhase'
	| 'operatorShellRef'
	| 'roundQueueRef'
	| 'setEditList'
	| 'rewindRef'
	| 'setRewindView'
	| 'editCommittedRef'
	| 'hasUnsettledTurn'
	| 'conversationMutationRef'
	| 'pushMessage'
	| 'forkBeforePrompt'
	| 'rewindCode'
	| 'rewindSummarize'
>

/** Carry out a choice made in the rewind dialog. Errors stay inside the dialog. */
export async function runRewindChoiceIn(
	app: RunRewindChoiceScope,
	rowIndex: number,
	option: Exclude<RewindOption, 'nevermind'>,
	context: string | undefined,
) {
	const { ctxRef, setPhase, operatorShellRef, roundQueueRef, setEditList, rewindRef } = app
	const { setRewindView, editCommittedRef, hasUnsettledTurn, conversationMutationRef } = app
	const { pushMessage, forkBeforePrompt, rewindCode, rewindSummarize } = app

	const view = rewindRef.current
	const row = view?.rows[rowIndex]
	const prompt = row?.prompt
	if (!view || !row || !prompt) return
	if (editCommittedRef.current || conversationMutationRef.current) return
	const settle = (error?: string) => {
		const latest = rewindRef.current ?? view
		setRewindView({
			...latest,
			state: {
				...latest.state,
				busy: undefined,
				...(error ? { error } : {}),
			},
		})
	}
	if (hasUnsettledTurn() || roundQueueRef.current.items().length > 0) {
		settle('The conversation changed while this dialog was open. Nothing was changed.')
		return
	}
	setRewindView({
		...view,
		state: { ...view.state, busy: option, error: undefined },
	})
	const plain = (err: unknown) => explainFailure(err, 'Something went wrong.')
	try {
		if (option === 'summarize' || option === 'summarize_up_to') {
			try {
				await rewindSummarize(prompt, option, context)
			} catch (err) {
				settle(`Failed to summarize:\n${plain(err)}`)
			}
			return
		}
		let report: Awaited<ReturnType<typeof rewindCode>> | undefined
		if (option === 'code' || option === 'both') {
			try {
				report = await rewindCode(row)
			} catch (err) {
				settle(`Failed to restore the code:\n${plain(err)}`)
				return
			}
		}
		const announce = () => {
			if (!report) return
			pushMessage('system', renderRestore(report, ctxRef.current.cwd, { before: 'prompt' }))
			// The model's picture of those files is now wrong; it reads
			// this before its next turn.
			operatorShellRef.current.push(renderRestoreNote(report, ctxRef.current.cwd))
		}
		if (option === 'conversation' || option === 'both') {
			try {
				await forkBeforePrompt(prompt)
			} catch (err) {
				announce()
				settle(
					`Failed to restore the ${option === 'both' ? 'conversation and code' : 'conversation'}:\n${plain(err)}`,
				)
				return
			}
			announce()
			return
		}
		setEditList([])
		setRewindView(null)
		setPhase('ready')
		announce()
	} catch (err) {
		settle(plain(err))
	}
}
