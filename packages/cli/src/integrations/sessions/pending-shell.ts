/**
 * The records of `!` commands the model has not been given yet, kept in the conversation's own
 * folder so leaving the conversation or quitting does not lose a command's output.
 *
 * Each record is a file of its own: two terminals open on one conversation add and remove their
 * own records and never write over each other's, and the one that removes a record is the one
 * that sends it. An older Namzu does not read them.
 *
 * A record's file time says since when it has waited. A conversation that was continued after that
 * by a build that does not send the record has gone on without it: it is set aside, not given to a
 * much later message.
 */

import { randomUUID } from 'node:crypto'
import {
	existsSync,
	readFileSync,
	readdirSync,
	renameSync,
	statSync,
	unlinkSync,
	utimesSync,
} from 'node:fs'
import { join } from 'node:path'

import type { Message } from '@namzu/sdk'

import { writeJsonAtomic } from '../../schedule/store/atomic.js'

const DIRECTORY = 'pending-shell'
/** A file larger than this is not read: it is not one this program wrote. */
const MAX_BYTES = 1024 * 1024
/** A file time can trail the clock that stamps a message by a little. */
const TIME_SLACK_MS = 2_000

export interface StoredShellRecord {
	readonly id: string
	readonly text: string
}

let made = 0

/** An id that sorts by when the record was made. */
export function newShellRecordId(): string {
	made += 1
	return `${String(Date.now()).padStart(15, '0')}-${String(made).padStart(6, '0')}-${randomUUID()}`
}

function recordFile(conversationDir: string, id: string): string {
	return join(conversationDir, DIRECTORY, `${id}.json`)
}

/** What waits in a conversation's folder, oldest first. */
export function readShellRecords(conversationDir: string): readonly StoredShellRecord[] {
	let names: string[]
	try {
		names = readdirSync(join(conversationDir, DIRECTORY))
	} catch {
		return []
	}
	return names
		.filter((name) => name.endsWith('.json') && !name.startsWith('.'))
		.sort()
		.flatMap((name) => {
			const id = name.slice(0, -'.json'.length)
			try {
				const raw = readFileSync(recordFile(conversationDir, id))
				if (raw.length > MAX_BYTES) return []
				const parsed = JSON.parse(raw.toString('utf8')) as { kind?: unknown; text?: unknown }
				if (parsed?.kind !== 'pending-shell' || typeof parsed.text !== 'string') return []
				return [{ id, text: parsed.text }]
			} catch {
				return []
			}
		})
}

/** Keeps one record. `false` when it could not be written and lives in memory only. */
export function writeShellRecord(conversationDir: string, record: StoredShellRecord): boolean {
	try {
		writeJsonAtomic(recordFile(conversationDir, record.id), {
			v: 1,
			kind: 'pending-shell',
			text: record.text,
		})
		return true
	} catch {
		return false
	}
}

/**
 * Takes a kept record to send it. `false` when it was not taken: another terminal has it, or its
 * file could not be removed just now, and then it goes on waiting (see {@link shellRecordWaits}).
 */
export function claimShellRecord(conversationDir: string, id: string): boolean {
	try {
		unlinkSync(recordFile(conversationDir, id))
		return true
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
			keepShellRecordWaiting(conversationDir, id)
		return false
	}
}

/** Whether a record's file is still there to be taken. */
export function shellRecordWaits(conversationDir: string, id: string): boolean {
	return existsSync(recordFile(conversationDir, id))
}

/** A record this build leaves waiting while the conversation goes on still belongs to what comes. */
export function keepShellRecordWaiting(conversationDir: string, id: string): void {
	try {
		const now = new Date()
		utimesSync(recordFile(conversationDir, id), now, now)
	} catch {
		// Taken meanwhile, or held; it keeps the time it had.
	}
}

/**
 * Sets aside the records the conversation has gone on without: the person has sent `history` a
 * message since one began to wait. The file stays in its folder under another name. Answers how
 * many were set aside now.
 */
export function setAsidePassedShellRecords(
	conversationDir: string,
	history: readonly Message[],
): number {
	let sent = 0
	for (const message of history)
		if (message.role === 'user' && !message.source) sent = Math.max(sent, message.timestamp ?? 0)
	let passed = 0
	for (const { id } of readShellRecords(conversationDir)) {
		const file = recordFile(conversationDir, id)
		try {
			if (statSync(file).mtimeMs + TIME_SLACK_MS >= sent) continue
			renameSync(file, `${file}.passed`)
			passed += 1
		} catch {
			// Taken meanwhile, or held: looked at again the next time the conversation is opened.
		}
	}
	return passed
}

/** What a person is told about records that were set aside. */
export function passedShellRecordsNote(conversationDir: string, passed: number): string {
	return `The conversation went on after ${passed === 1 ? 'a ! command' : `${passed} ! commands`} whose output had not been sent, so it is not sent with a later message. It is kept in ${join(conversationDir, DIRECTORY)}.`
}
