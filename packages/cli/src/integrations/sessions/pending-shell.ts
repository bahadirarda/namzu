/**
 * The records of `!` commands the model has not been given yet, kept in the conversation's own
 * folder so leaving the conversation or quitting does not lose a command's output.
 *
 * Each record is a file of its own: two terminals open on one conversation add and remove their
 * own records and never write over each other's, and the one that removes a record is the one
 * that sends it. An older Namzu does not read them.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import { writeJsonAtomic } from '../../schedule/store/atomic.js'

const DIRECTORY = 'pending-shell'
/** A file larger than this is not read: it is not one this program wrote. */
const MAX_BYTES = 1024 * 1024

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

/** Takes a kept record to send it. `false` when another terminal has already taken it. */
export function claimShellRecord(conversationDir: string, id: string): boolean {
	try {
		unlinkSync(recordFile(conversationDir, id))
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== 'ENOENT'
	}
}
