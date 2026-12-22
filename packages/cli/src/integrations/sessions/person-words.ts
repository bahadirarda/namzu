/**
 * What a person typed in a conversation, for their own search. The engine's evidence index is built
 * for the model (what it may no longer hold: tool output, replies, shed messages) and leaves the
 * person's messages out, so their search reads them from the log itself. Nothing is stored: the log
 * stays the only record, and a rebuilt or older index needs no change.
 */
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

import { type Message, readSteeringNote } from '@namzu/sdk'

import { personMessageWords } from '../../context/runtime-message.js'
import { typedTextOf } from './display-title.js'

export interface PersonWords {
	/** One entry per message they typed or steered with, oldest first. */
	readonly words: readonly string[]
	/** The first message they typed: what a conversation without a name goes by. */
	readonly first?: Message
}

/** The longest part of one message a search looks in. */
const MESSAGE_CHARS = 20_000
/** Conversations remembered between searches; one is read again only when its log has moved on. */
const REMEMBERED = 5_000
const remembered = new Map<string, { head: string; said: PersonWords }>()

/** The wrapper the desktop adds for a document it saved to disk: its path is not the person's words. */
const SAVED_DOCUMENT = /(?:^|\n\n)Attached file: "/u

function wordsOf(message: Message | undefined): string | undefined {
	if (message?.role !== 'user' || typeof message.content !== 'string') return undefined
	const source = message.source
	if (source === undefined) {
		const text = typedTextOf(message.content).text
		const saved = SAVED_DOCUMENT.exec(text)
		return saved ? text.slice(0, saved.index) : text
	}
	if (source.type === 'goal-round') return source.objective
	if (source.type !== 'runtime-context') return undefined
	if (source.kind === 'steering') return readSteeringNote(message.content)
	if (source.kind === 'person-message') return personMessageWords(message.content)
	return undefined
}

/** The messages one log line holds, without parsing the lines that cannot hold the person's words. */
function messagesIn(line: string): readonly Message[] {
	const message = line.includes('"type":"message"') && line.includes('"role":"user"')
	const fork = line.includes('"type":"compaction"') && line.includes('"strategy":"fork"')
	if (!message && !fork) return []
	try {
		const record = JSON.parse(line) as {
			type?: string
			strategy?: string
			content?: Message
			summary?: unknown
		}
		if (record.type === 'message' && record.content) return [record.content]
		// A fork holds what was said before it as its opening summary.
		if (record.type === 'compaction' && record.strategy === 'fork')
			return Array.isArray(record.summary) ? (record.summary as Message[]) : []
		return []
	} catch {
		// A line still being written.
		return []
	}
}

/** `head` names the log's last record, so an unchanged conversation is not read twice. */
export async function readPersonWords(logPath: string, head: string): Promise<PersonWords> {
	const known = remembered.get(logPath)
	if (known?.head === head) return known.said
	const words: string[] = []
	let first: Message | undefined
	const input = createReadStream(logPath, { encoding: 'utf8' })
	try {
		for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
			for (const message of messagesIn(line)) {
				const said = wordsOf(message)?.slice(0, MESSAGE_CHARS)
				if (!said?.trim()) continue
				words.push(said)
				if (message.role === 'user' && message.source === undefined) first ??= message
			}
		}
	} catch {
		// A log that cannot be read has no words to find; it is not remembered.
		return { words: [] }
	} finally {
		input.destroy()
	}
	const said = { words, ...(first ? { first } : {}) }
	remembered.delete(logPath)
	remembered.set(logPath, { head, said })
	if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value as string)
	return said
}
