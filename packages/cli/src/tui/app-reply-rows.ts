/** The rows of the reply being written: text added as it arrives, a reply cut off or closed, one brought back to the box. */

import type { SessionId } from '@namzu/sdk'
import { useCallback, useRef } from 'react'

import type { conversationFactsOf } from '../integrations/sessions/conversation-facts.js'
import type { CliSessions } from '../integrations/sessions/store.js'
import type { AppScope } from './app-scope.js'
import type { QueuedPrompt, StreamState } from './app-state.js'
import { type FlowContext, appendReply, endTableAtWholeRow } from './stream-flow.js'

/** What App hands over, by the names it has there. */
type ReplyRowsScope = Pick<
	AppScope,
	| 'stdout'
	| 'terminal'
	| 'fullscreenOn'
	| 'setMessages'
	| 'rawOutput'
	| 'setThinking'
	| 'setProviderWaitNotice'
	| 'providerWaitNoticeRef'
	| 'setReviewing'
	| 'setTurnTokens'
	| 'turnTokensShownAt'
	| 'turnTokensTimer'
	| 'setSummarising'
	| 'setComposerDraft'
	| 'liveStreamRef'
	| 'setHandoffPark'
	| 'composerDraftTokenRef'
	| 'readSearchGroup'
	| 'clearActiveTools'
	| 'boxContentRef'
	| 'conversationGenRef'
	| 'pushMessage'
	| 'pushSystem'
>

export function useReplyRows(app: ReplyRowsScope) {
	const { stdout, terminal, fullscreenOn, setMessages, rawOutput, setThinking } = app
	const { setProviderWaitNotice, providerWaitNoticeRef, setReviewing, setTurnTokens } = app
	const { turnTokensShownAt, turnTokensTimer, setSummarising, setComposerDraft } = app
	const { liveStreamRef, setHandoffPark, composerDraftTokenRef, readSearchGroup } = app
	const { clearActiveTools, boxContentRef, conversationGenRef, pushMessage, pushSystem } = app

	// What the reply being written needs to know of the screen: how wide its text
	// is, how tall the window, and whether finished parts are printed as it goes.
	// The context is worked out in render (below, once the live furniture is known) and handed to this
	// ref when the render is committed, before any reply event can read it.
	const flowRef = useRef<FlowContext | undefined>(undefined)
	const flowFreeze =
		!fullscreenOn && !rawOutput && stdout.isTTY === true && terminal.rows !== undefined
	const appendToMessage = useCallback(
		(id: string, delta: string) => {
			const flow = flowRef.current
			setMessages((prev) => {
				// Parts are printed only for the first message still being written: rows
				// ahead of one that is not finished cannot be printed past.
				const first = prev.findIndex((m) => m.pending)
				return prev.map((m, i) =>
					m.id === id ? appendReply(m, delta, i === first ? flow : undefined) : m,
				)
			})
		},
		[setMessages],
	)

	/**
	 * Put everything still buffered on screen, creating the bubble if needed.
	 *
	 * A `useCallback` beside the other transcript writers rather than a closure
	 * inside `applyEvent`, because the error path in `runTurn` finalises the
	 * bubble WITHOUT going through `applyEvent` — and a flush it could not
	 * reach is text the operator never sees. Holding output back is only safe
	 * if every exit releases it; this is the function every exit calls.
	 */
	const flushStream = useCallback(
		(st: StreamState) => {
			if (st.releaseTimer) {
				clearTimeout(st.releaseTimer)
				st.releaseTimer = undefined
			}
			if (!st.pending || st.pending.length === 0) return
			let id = st.assistantId
			if (!id) {
				// A row starts at its first line, whatever parted this text from the row before.
				st.pending = st.pending.replace(/^\s*\n/, '')
				if (!st.pending) return
				id = pushMessage('assistant', '', true)
				st.replyRows = [...(st.replyRows ?? []), id]
			}
			st.assistantId = id
			appendToMessage(id, st.pending)
			st.pending = ''
			st.releasedAt = Date.now()
		},
		[appendToMessage, pushMessage],
	)

	/** The running reply was cut off by the person (Esc, Ctrl+C): what it had written is not a finished text. */
	const replyCutOffRef = useRef(false)
	/** Jobs this reply moved aside so a typed message could reach the model; stopping the reply stops them. */
	const movedAsideRef = useRef(new Set<string>())
	const finalizeMessage = useCallback(
		(id: string, finalContent?: string) => {
			const cutOff = replyCutOffRef.current
			setMessages((prev) =>
				prev.map((m) =>
					m.id === id
						? {
								...m,
								content: finalContent ?? (cutOff ? endTableAtWholeRow(m.content) : m.content),
								pending: false,
							}
						: m,
				),
			)
		},
		[setMessages],
	)

	/**
	 * Close the reply the running turn streamed before a tool took over, as a
	 * tool's start does. For a tool that shows the operator something of its
	 * own while it runs: the reply is complete by then (tools run after the
	 * model's response ends), and left pending it holds every later row out
	 * of scrollback. Text that arrives later starts a new reply.
	 */
	const closeLiveReply = useCallback(() => {
		const st = liveStreamRef.current
		if (!st) return
		flushStream(st)
		if (st.assistantId) {
			finalizeMessage(st.assistantId)
			st.assistantId = null
		}
	}, [finalizeMessage, flushStream, liveStreamRef])

	/**
	 * Takes off the screen what a reply shows only while it runs: the text still streaming, the open
	 * counted line, the running calls, the token count, the wait notice, the reasoning line and the
	 * compaction label. None of it outlives its reply, so a new reply and a continued one both come
	 * through here when they begin, when they end and when they are stopped.
	 */
	const clearReplyLive = useCallback(() => {
		closeLiveReply()
		readSearchGroup.close()
		clearActiveTools()
		if (turnTokensTimer.current) clearTimeout(turnTokensTimer.current)
		turnTokensTimer.current = undefined
		turnTokensShownAt.current = 0
		setTurnTokens(0)
		providerWaitNoticeRef.current = null
		setProviderWaitNotice(null)
		setReviewing(new Map())
		setThinking(null)
		setSummarising(false)
	}, [
		clearActiveTools,
		closeLiveReply,
		readSearchGroup,
		providerWaitNoticeRef,
		setReviewing,
		turnTokensShownAt,
		turnTokensTimer,
		setTurnTokens,
		setThinking,
		setProviderWaitNotice,
		setSummarising,
	])

	/** A message that did not go out, back in the box as it was typed. */
	const returnToBox = useCallback(
		(prompt: Extract<QueuedPrompt, { kind: 'human' }>) => {
			composerDraftTokenRef.current += 1
			setComposerDraft({
				token: composerDraftTokenRef.current,
				ahead: true,
				text: prompt.recallText ?? prompt.text,
				...(prompt.attachments ? { attachments: [...prompt.attachments] } : {}),
				...(prompt.triggers ? { triggers: prompt.triggers } : {}),
				...(prompt.pasted ? { pasted: prompt.pasted } : {}),
				...(prompt.words ? { words: true } : {}),
			})
		},
		[composerDraftTokenRef, setComposerDraft],
	)

	/** Say that the opened conversation's last reply did not finish, and offer Enter for it. */
	const offerUnfinishedReply = useCallback(
		async (
			sessions: CliSessions,
			sessionId: SessionId,
			records?: Parameters<typeof conversationFactsOf>[1],
			restoredToBox?: boolean,
		) => {
			const generation = conversationGenRef.current
			const box = boxContentRef.current
			// Enter is the box's while it holds anything: the line then says the other way.
			const holdsDraft = restoredToBox || box.text.trim() !== '' || box.attachments.length > 0
			const found = await import('./unfinished-reply.js')
				.then((m) => m.unfinishedReply(sessions, sessionId, records, holdsDraft))
				.catch(() => undefined)
			if (!found || conversationGenRef.current !== generation) return
			pushSystem('warning', found.line)
			if (found.turnId) setHandoffPark({ turnId: found.turnId, reopened: true })
		},
		[pushSystem, setHandoffPark, boxContentRef, conversationGenRef],
	)

	return {
		flowRef,
		flowFreeze,
		appendToMessage,
		flushStream,
		replyCutOffRef,
		movedAsideRef,
		finalizeMessage,
		closeLiveReply,
		clearReplyLive,
		returnToBox,
		offerUnfinishedReply,
	}
}
