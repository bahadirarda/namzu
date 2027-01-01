/** A saved conversation as rows of the transcript, and what is read back out of its messages. */

import { type Message, isCompactionMessage } from '@namzu/sdk'

import { visibleProjectInstructionPath } from '../context/project-path.js'
import {
	fileAttachmentCount,
	isModelOnlyContext,
	isOperatorShellMessage,
	isWorkingFolderNote,
	runtimeContextRowLabel,
} from '../context/runtime-message.js'
import { chipTypedPastes, typedTextOf } from '../integrations/sessions/display-title.js'
import { humanPromptMeta } from '../rounds/types.js'
import { builtinToolPresenter } from './agent.js'
import { attachmentRows } from './attachment-rows.js'
import { COMPACTED_HINT, compactionSummaryLines } from './compaction-rows.js'
import { assistantTranscriptTexts } from './conversation-history.js'
import { mergeGroupRows } from './group-rows.js'
import { noticeDisplay } from './notice-display.js'
import { chipPastedRanges, highestAttachmentNumber } from './paste-chips.js'
import { type RestoreOptions, createRestoredTurnWriter, numberDetailRows } from './restored-rows.js'
import { describeShellEscape, parseShellRecord, proseHistoryLine } from './shell-escape.js'
import {
	CLOSING_GLYPH,
	CONTINUATION_GLYPH,
	SYSTEM_ROW_GLYPH,
	goalRoundHeadline,
	systemRowStyle,
} from './system-rows.js'
import { tokenColor } from './theme.js'
import type { TranscriptMessage } from './types.js'

/** Last non-empty assistant text in a durable conversation, newest first. */
export function latestAssistantOutput(messages: readonly Message[]): string | null {
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i]
		if (
			message?.role === 'assistant' &&
			typeof message.content === 'string' &&
			message.content.trim().length > 0
		) {
			return message.content
		}
	}
	return null
}

/** The first thing a person typed in a conversation, short enough for a title; `undefined` when none. */
export function firstTypedPrompt(messages: readonly Message[]): string | undefined {
	for (const message of messages) {
		if (message.role !== 'user' || message.source) continue
		const text = typedTextOf(chipTypedPastes(message.content, message.pasted))
			.text.replace(/\s+/g, ' ')
			.trim()
		if (text.length > 0) return text.length > 60 ? `${text.slice(0, 59)}…` : text
	}
	return undefined
}

/** Exact operator-authored prompts that belong in terminal input history. */
export function promptHistoryFromConversation(messages: readonly Message[]): readonly string[] {
	return messages.flatMap((message) => {
		if (message.role !== 'user') return []
		// A `!` command comes back as it was typed, never as its tagged record.
		if (isOperatorShellMessage(message)) {
			const record = parseShellRecord(message.content)
			return record ? [`!${record.command}`] : []
		}
		return !message.source && message.content.trim().length > 0
			? [proseHistoryLine(message.content)]
			: []
	})
}

/**
 * Build the transcript projection of exact model-visible history.
 *
 * Tool calls come back as the rows the live run drew for them, a turn closes
 * with its "Worked for" line, and a turn the operator interrupted says so.
 * `restore.trail` (the journal of the conversation, see `trailFromRecords`)
 * supplies the typed facts, timings and turn boundaries; without it the rows
 * are drawn from the saved messages alone.
 */
export function projectConversation(
	messages: readonly Message[],
	nextId: () => string,
	readableUserTexts: readonly string[] = [],
	restore?: Partial<RestoreOptions>,
): readonly TranscriptMessage[] {
	let userOrdinal = 0
	// The highest image or document number named so far, for a message from before markers were kept.
	let attachmentFloor = 0
	const writer = createRestoredTurnWriter(messages, nextId, {
		presenter: restore?.presenter ?? builtinToolPresenter(),
		...(restore?.trail ? { trail: restore.trail } : {}),
		...(restore?.cwd ? { cwd: restore.cwd } : {}),
		...(restore?.showTurnDuration !== undefined
			? { showTurnDuration: restore.showTurnDuration }
			: {}),
	})
	const out: TranscriptMessage[] = []
	for (const [index, message] of messages.entries()) {
		// The move to another folder has its own line; the note is the model's.
		if (isWorkingFolderNote(message)) continue
		out.push(...writer.enter(message))
		if (message.role === 'assistant') out.push(...writer.memoryRows(message))
		const rows = projectMessage(message, messages[index + 1])
		out.push(...rows)
		if (message.role === 'assistant') {
			const tools = writer.toolRows(message)
			out.push(...tools.rows)
			const last = out.at(-1)
			if (tools.launchedIn && last) out[out.length - 1] = { ...last, agentTurnId: tools.launchedIn }
		}
	}
	out.push(...writer.finish())
	return numberDetailRows(mergeGroupRows(out))

	function projectMessage(
		message: Message,
		following: Message | undefined,
	): readonly TranscriptMessage[] {
		if (message.role === 'user') {
			if (message.source?.type === 'project-instructions') {
				return [
					{
						id: nextId(),
						role: 'system',
						content: 'Project instructions',
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
						detail: message.source.files.map(
							(file) => `In force: ${visibleProjectInstructionPath(file)}`,
						),
					},
				]
			}
			if (message.source?.type === 'goal-round') {
				return [
					{
						id: nextId(),
						role: 'system',
						content: goalRoundHeadline(message.source.round),
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
					},
					{
						id: nextId(),
						role: 'system',
						content: message.source.objective,
						glyph: CONTINUATION_GLYPH,
						glyphColor: tokenColor('text.muted'),
					},
				]
			}
			// A hidden reminder, and the context a turn recorded for the model, are for
			// the model; the live transcript never showed them.
			if (isModelOnlyContext(message)) {
				return []
			}
			// A `!` command comes back as the operator's own rows: the line they typed,
			// then the command's row with its output, as they were drawn live.
			if (isOperatorShellMessage(message)) {
				const record = parseShellRecord(message.content)
				if (record) {
					const ok = record.result.exitCode === 0 && !record.result.timedOut
					const detail =
						record.result.output.length > 0
							? record.result.output.replace(/\n$/u, '').split('\n')
							: undefined
					return [
						{ id: nextId(), role: 'user', kind: 'shell', content: `!${record.command}` },
						{
							id: nextId(),
							role: 'tool',
							content: describeShellEscape(record.command, record.result),
							glyph: SYSTEM_ROW_GLYPH,
							glyphColor: ok ? tokenColor('status.ok') : tokenColor('status.error'),
							...(detail ? { detail } : {}),
						},
					]
				}
			}
			if (message.source?.type === 'runtime-context') {
				// A notice the runtime wrote for the model reads as one plain line.
				const shown =
					typeof message.content === 'string' &&
					(message.source.kind === 'task-completion' || message.source.kind === 'job-exit')
						? noticeDisplay(message.content)
						: undefined
				return [
					{
						id: nextId(),
						role: 'system',
						content: shown?.label ?? runtimeContextRowLabel(message),
						glyph: SYSTEM_ROW_GLYPH,
						glyphColor: systemRowStyle('notice').color,
						...(shown
							? shown.detail.length > 0
								? { detail: [...shown.detail] }
								: {}
							: { detail: [message.content] }),
					},
				]
			}
			// Inline mention context is recorded immediately after its prompt.
			const meta =
				!message.source && following
					? humanPromptMeta(fileAttachmentCount(following) ?? 0)
					: undefined
			const readable = readableUserTexts[userOrdinal]
			userOrdinal += 1
			const attachments = message.attachments?.length
				? attachmentRows(
						message.content,
						message.attachments,
						attachmentFloor,
						restore?.attachmentDir,
					)
				: undefined
			for (const row of attachments ?? [])
				attachmentFloor = Math.max(attachmentFloor, highestAttachmentNumber(row.marker))
			return [
				{
					id: nextId(),
					role: 'user',
					content: readable ?? chipPastedRanges(message.content, message.pasted),
					...(meta ? { meta } : {}),
					...(attachments ? { attachments } : {}),
				},
			]
		}
		if (message.role === 'assistant') {
			return assistantTranscriptTexts(message).map<TranscriptMessage>((content) => ({
				id: nextId(),
				role: 'assistant',
				content,
			}))
		}
		if (message.role === 'system' && isCompactionMessage(message.content)) {
			return [
				{
					id: nextId(),
					role: 'system',
					content: 'Conversation compacted',
					glyph: CLOSING_GLYPH,
					glyphColor: tokenColor('text.muted'),
					meta: COMPACTED_HINT,
					activity: 'summary',
					detail: summaryDetail(message),
				},
			]
		}
		return []
	}
}

/**
 * The summary text, as collapsible detail under the compaction row.
 *
 * Collapsed rather than printed: a structured summary is long by design, and a
 * transcript that dumps it in full turns "I freed up context" into a wall taller
 * than the thing it replaced. Kept ON the row rather than dropped, because the
 * summary IS what the model will read from here on — an operator who wants to
 * check what survived has to be able to.
 */
export function summaryDetail(summary: Message): readonly string[] {
	return compactionSummaryLines(typeof summary.content === 'string' ? summary.content : '')
}
