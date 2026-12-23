/**
 * What a person typed in a conversation, for their own search. The engine's evidence index is built
 * for the model (what it may no longer hold: tool output, replies, shed messages) and leaves the
 * person's messages out, so their search reads them from the log itself. Nothing is stored: the log
 * stays the only record, and a rebuilt or older index needs no change.
 */
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

import {
	EDIT_COMPACTION_STRATEGY,
	MESSAGES_WITHDRAWN_DETAIL,
	type Message,
	type SessionRecord,
	readSteeringNote,
	turnsReplacedByEdits,
} from '@namzu/sdk'

import { personMessageWords } from '../../context/runtime-message.js'
import { typedTextOf } from './display-title.js'

export interface PersonWords {
	/** One entry per message they typed or steered with, oldest first. */
	readonly words: readonly string[]
	/** The first message they typed: what a conversation without a name goes by. */
	readonly first?: Message
	/** Those of `words` the conversation does not draw as a message: a goal round's objective. */
	readonly undrawn?: ReadonlySet<string>
	/** Turns the conversation no longer shows, withdrawn or replaced: nothing of them is found. */
	readonly gone?: ReadonlySet<string>
}

/** Conversations remembered between searches; one is read again only when its log has moved on. */
const REMEMBERED = 5_000
const remembered = new Map<string, { head: string; said: PersonWords }>()

/**
 * The words a person put into a message, whichever way they arrived: typed, sent while a reply ran,
 * sent from another terminal, or set as a goal. Undefined for a message that is not theirs.
 */
export function wordsOf(message: Message | undefined): string | undefined {
	if (message?.role !== 'user' || typeof message.content !== 'string') return undefined
	const source = message.source
	if (source === undefined) return typedTextOf(message.content).text
	if (source.type === 'goal-round') return source.objective
	if (source.type !== 'runtime-context') return undefined
	if (source.kind === 'steering') return readSteeringNote(message.content)
	if (source.kind === 'person-message') return personMessageWords(message.content)
	return undefined
}

interface LogLine {
	readonly messages: readonly Message[]
	readonly turnId?: string
	readonly messageId?: string
	/** The turn whose messages this line takes back out of the conversation. */
	readonly withdraws?: string
	/** A shortening: what was said before it stays said, whatever is edited later. */
	readonly shortens?: true
	/** An edit of the last message: of what was said since the last shortening, only these stay. */
	readonly keeps?: ReadonlySet<string>
	/** The record itself, where it says which turns an edit replaced, words or no words. */
	readonly record?: SessionRecord
}

/** What one log line holds, without parsing the lines that cannot hold the person's words. */
function readLine(line: string): LogLine | undefined {
	const message = line.includes('"type":"message"') && line.includes('"role":"user"')
	const compaction = line.includes('"type":"compaction"')
	const failed =
		line.includes('"type":"turn_failed"') && line.includes(`"${MESSAGES_WITHDRAWN_DETAIL}":true`)
	const started = line.includes('"type":"turn_started"')
	if (!message && !compaction && !failed && !started) return undefined
	try {
		const record = JSON.parse(line) as {
			type?: string
			strategy?: string
			turnId?: string
			messageId?: string
			content?: Message
			summary?: unknown
			keptMessageIds?: string[]
			failure?: { code?: string; details?: Record<string, unknown> }
		}
		const whole = record as unknown as SessionRecord
		if (record.type === 'turn_started') return { messages: [], record: whole }
		if (record.type === 'message' && record.content)
			return {
				messages: [record.content],
				turnId: record.turnId,
				messageId: record.messageId,
				record: whole,
			}
		// The same rule the conversation itself is folded by.
		if (
			record.type === 'turn_failed' &&
			record.failure?.code === 'abandoned' &&
			record.failure.details?.[MESSAGES_WITHDRAWN_DETAIL] === true
		)
			return { messages: [], withdraws: record.turnId }
		if (record.type !== 'compaction') return undefined
		// A fork holds what was said before it as its opening summary.
		if (record.strategy === 'fork')
			return { messages: Array.isArray(record.summary) ? (record.summary as Message[]) : [] }
		return record.strategy === EDIT_COMPACTION_STRATEGY
			? { messages: [], keeps: new Set(record.keptMessageIds), record: whole }
			: { messages: [], shortens: true, record: whole }
	} catch {
		// A line still being written.
		return undefined
	}
}

/** `head` names the log's last record, so an unchanged conversation is not read twice. */
export async function readPersonWords(logPath: string, head: string): Promise<PersonWords> {
	const known = remembered.get(logPath)
	if (known?.head === head) return known.said
	let heard: { turnId?: string; messageId?: string; words: string; message: Message }[] = []
	const withdrawn = new Set<string>()
	const records: SessionRecord[] = []
	// How many of `heard` were said before the last shortening.
	let settled = 0
	const input = createReadStream(logPath, { encoding: 'utf8' })
	try {
		for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
			const read = readLine(line)
			if (read?.record) records.push(read.record)
			if (read?.withdraws) withdrawn.add(read.withdraws)
			if (read?.shortens) settled = heard.length
			const keeps = read?.keeps
			if (keeps)
				heard = heard.filter(
					(entry, index) => index < settled || !entry.messageId || keeps.has(entry.messageId),
				)
			for (const message of read?.messages ?? []) {
				const words = wordsOf(message)
				if (!words?.trim()) continue
				heard.push({
					...(read?.turnId ? { turnId: read.turnId } : {}),
					...(read?.messageId ? { messageId: read.messageId } : {}),
					words,
					message,
				})
			}
		}
	} catch {
		// A log that cannot be read has no words to find; it is not remembered.
		return { words: [] }
	} finally {
		input.destroy()
	}
	const kept = heard.filter((entry) => !entry.turnId || !withdrawn.has(entry.turnId))
	const first = kept.find(
		(entry) => entry.message.role === 'user' && entry.message.source === undefined,
	)?.message
	const undrawn = new Set(
		kept
			.filter(
				(entry) => entry.message.role === 'user' && entry.message.source?.type === 'goal-round',
			)
			.map((entry) => entry.words),
	)
	const gone = new Set<string>([...withdrawn, ...turnsReplacedByEdits(records)])
	const said = {
		words: kept.map((entry) => entry.words),
		...(first ? { first } : {}),
		...(undrawn.size > 0 ? { undrawn } : {}),
		...(gone.size > 0 ? { gone } : {}),
	}
	remembered.delete(logPath)
	remembered.set(logPath, { head, said })
	if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value as string)
	return said
}
