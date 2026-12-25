/**
 * The records of `!` commands the model has not been given yet, kept in the conversation's own
 * folder so leaving the conversation or quitting does not lose a command's output.
 *
 * Each record is a file of its own: two terminals open on one conversation add and remove their
 * own records and never write over each other's. The one that takes a record is the one that
 * sends it: it renames the file to `<id>.sending.<pid>` and removes it once a turn holds the
 * text, so a run that fails or ends in between leaves a file to take up again. An older Namzu
 * does not read them.
 *
 * A record has waited since the time its id names, or since this build last left it waiting. A
 * conversation that was sent a message after that has gone on without it: it is set aside, not
 * given to a much later message.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Message } from '@namzu/sdk'

import { writeJsonAtomic } from '../../schedule/store/atomic.js'

const DIRECTORY = 'pending-shell'
/** A file larger than this is not read: it is not one this program wrote. */
const MAX_BYTES = 1024 * 1024
/** A file time this far past the record's id was set again on purpose. */
const TOUCH_SLACK_MS = 2_000
/** A record a process took to send and has not yet seen a turn hold. */
const TAKEN = /^([^.]+)\.sending\.(\d+)$/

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

function takenFile(conversationDir: string, id: string): string {
	return join(conversationDir, DIRECTORY, `${id}.sending.${process.pid}`)
}

/** When this build last left a record waiting although the conversation went on. */
function keptFile(conversationDir: string, id: string): string {
	return join(conversationDir, DIRECTORY, `${id}.kept`)
}

function remove(file: string): void {
	try {
		unlinkSync(file)
	} catch {
		// Not there, or held. What is left behind is never read as a record of its own.
	}
}

function names(conversationDir: string): readonly string[] {
	try {
		return readdirSync(join(conversationDir, DIRECTORY)).sort()
	} catch {
		return []
	}
}

function readText(file: string): string | undefined {
	try {
		const raw = readFileSync(file)
		if (raw.length > MAX_BYTES) return undefined
		const parsed = JSON.parse(raw.toString('utf8')) as { kind?: unknown; text?: unknown }
		if (parsed?.kind !== 'pending-shell' || typeof parsed.text !== 'string') return undefined
		return parsed.text
	} catch {
		return undefined
	}
}

/** What waits in a conversation's folder, oldest first. */
export function readShellRecords(conversationDir: string): readonly StoredShellRecord[] {
	return names(conversationDir)
		.filter((name) => name.endsWith('.json') && !name.startsWith('.'))
		.flatMap((name) => {
			const id = name.slice(0, -'.json'.length)
			const text = readText(recordFile(conversationDir, id))
			return text === undefined ? [] : [{ id, text }]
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
	} catch {
		return false
	}
	// One that was taken and goes back to waiting is the file just written.
	remove(takenFile(conversationDir, record.id))
	return true
}

/**
 * Takes a kept record to send it. `false` when it was not taken: another terminal has it, or its
 * file could not be moved just now, and then it goes on waiting (see {@link shellRecordWaits}).
 * A taken record is finished with {@link settleShellRecord} or put back with
 * {@link writeShellRecord}.
 */
export function claimShellRecord(conversationDir: string, id: string): boolean {
	try {
		renameSync(recordFile(conversationDir, id), takenFile(conversationDir, id))
		return true
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
			keepShellRecordWaiting(conversationDir, id)
		return false
	}
}

/** A turn holds the text of a taken record: nothing of it is kept any longer. */
export function settleShellRecord(conversationDir: string, id: string): void {
	remove(takenFile(conversationDir, id))
	remove(keptFile(conversationDir, id))
}

/** Whether a record is still there to be taken, or its folder cannot be looked into now. */
export function shellRecordWaits(conversationDir: string, id: string): boolean {
	try {
		statSync(recordFile(conversationDir, id))
		return true
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true
		try {
			statSync(join(conversationDir, DIRECTORY))
			return false
		} catch {
			return true
		}
	}
}

/**
 * A record this build leaves waiting while the conversation goes on still belongs to what comes.
 * Noted beside it: the record itself may be held by someone else just then.
 */
export function keepShellRecordWaiting(conversationDir: string, id: string): void {
	try {
		writeFileSync(keptFile(conversationDir, id), String(Date.now()), { mode: 0o600 })
	} catch {
		// A folder that cannot be written keeps the time the record had.
	}
}

/** When the person last sent the conversation a message. */
export function lastSentAt(history: readonly Message[]): number {
	let sent = 0
	for (const message of history)
		if (message.role === 'user' && !message.source) sent = Math.max(sent, message.timestamp ?? 0)
	return sent
}

/** Since when a record has waited. Its id names the moment it was made, on the messages' clock. */
function waitingSince(conversationDir: string | undefined, id: string, file?: string): number {
	const made = Number(/^(\d{15})-/.exec(id)?.[1] ?? 0)
	if (conversationDir === undefined) return made
	let kept = 0
	try {
		kept = Number(readFileSync(keptFile(conversationDir, id), 'utf8')) || 0
	} catch {
		// Never left waiting past a message.
	}
	let touched = 0
	try {
		touched = statSync(file ?? recordFile(conversationDir, id)).mtimeMs
	} catch {
		// Gone or held: its id and the note beside it say enough.
	}
	return Math.max(made, kept, touched > made + TOUCH_SLACK_MS ? touched : 0)
}

/** Whether the conversation was sent a message after a record began to wait. */
export function shellRecordPassed(
	conversationDir: string | undefined,
	id: string,
	sent: number,
): boolean {
	return sent > waitingSince(conversationDir, id)
}

function processLives(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM'
	}
}

/**
 * What a conversation's folder holds for the next message, given its `history`: the records that
 * still wait, and how many it has gone on without. Each file is read once. With `move`, which only
 * the writer of the conversation asks for, a passed record is set aside under another name and one
 * a dead process had taken waits again; without it nothing is changed. A passed record that cannot
 * be moved is left out all the same and tried again at the next opening.
 */
export function sortShellRecords(
	conversationDir: string,
	history: readonly Message[],
	options: { readonly move: boolean },
): { readonly waiting: readonly StoredShellRecord[]; readonly passed: number } {
	const sent = lastSentAt(history)
	const waiting: StoredShellRecord[] = []
	let passed = 0
	for (const name of names(conversationDir)) {
		const taken = TAKEN.exec(name)
		const id =
			taken?.[1] ??
			(name.endsWith('.json') && !name.startsWith('.') ? name.slice(0, -'.json'.length) : undefined)
		// One a running process has taken is that process's to finish.
		if (id === undefined || (taken && processLives(Number(taken[2])))) continue
		const file = join(conversationDir, DIRECTORY, name)
		let text: string | undefined
		if (taken) {
			const held = readText(file)
			// The turn that took it recorded it, and the process ended before saying so.
			if (
				held !== undefined &&
				history.some((message) => message.role === 'user' && message.content === held)
			) {
				if (options.move) {
					remove(file)
					remove(keptFile(conversationDir, id))
				}
				continue
			}
			text = held
		}
		if (sent > waitingSince(conversationDir, id, file)) {
			if (options.move) {
				try {
					renameSync(file, `${recordFile(conversationDir, id)}.passed`)
					remove(keptFile(conversationDir, id))
				} catch (error) {
					// Taken meanwhile; anything else is a record that stays where it was.
					if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
				}
			}
			passed += 1
			continue
		}
		text ??= readText(file)
		if (text === undefined) continue
		if (taken && options.move) {
			try {
				renameSync(file, recordFile(conversationDir, id))
			} catch {
				continue
			}
		}
		waiting.push({ id, text })
	}
	return { waiting, passed }
}

/** What a person is told about records that were set aside. */
export function passedShellRecordsNote(conversationDir: string, passed: number): string {
	return `The conversation went on after ${passed === 1 ? 'a ! command' : `${passed} ! commands`} whose output had not been sent, so it is not sent with a later message. It is kept in ${join(conversationDir, DIRECTORY)}.`
}
