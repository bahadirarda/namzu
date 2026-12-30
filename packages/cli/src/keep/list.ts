/**
 * The kept conversations of one Namzu home as they are now: running ones, and those that have ended
 * and can be opened again. A record whose holder no longer answers is put right as it is read.
 */
import { basename } from 'node:path'

import { probeKept } from './client.js'
import { removeStaleSocket } from './paths.js'
import {
	type KeptRecord,
	listKeptRecords,
	readKeptRecord,
	removeKeptRecord,
	writeKeptRecord,
} from './records.js'

export interface Kept {
	readonly record: KeptRecord
	/** Whether a process is holding it now. */
	readonly live: boolean
}

/** A record that cannot be rewritten (a full disk) stays as it was; the list is read all the same. */
function putRight(write: () => void): void {
	try {
		write()
	} catch {
		/* The next reading tries again. */
	}
}

/**
 * How long an ended one stays listed: the person's `cleanupPeriodDays`, as long as their saved
 * conversations are kept. For good when that cannot be read, so that nothing is removed by guess.
 */
async function retention(namzuHome: string): Promise<number> {
	const { readCleanupPeriod } = await import('../integrations/sessions/cleanup.js')
	const env = { ...process.env, NAMZU_HOME: namzuHome }
	return readCleanupPeriod({ env })?.periodDays ?? Number.POSITIVE_INFINITY
}

export async function listKept(
	namzuHome: string,
	retentionDays?: number,
	now: number = Date.now(),
): Promise<Kept[]> {
	const found: Kept[] = []
	let period = retentionDays
	for (const record of listKeptRecords(namzuHome)) {
		if (record.state === 'done' || record.state === 'failed') {
			const ended = Date.parse(record.endedAt ?? record.startedAt)
			period ??= await retention(namzuHome)
			if (now - ended > period * 86_400_000) putRight(() => removeKeptRecord(namzuHome, record.id))
			else found.push({ record, live: false })
			continue
		}
		if ((await probeKept(record)) !== 'gone') {
			found.push({ record, live: true })
			continue
		}
		// Another holder may have taken the id while this one was asked: what it wrote stands.
		const later = readKeptRecord(namzuHome, record.id)
		if (later?.token !== record.token) {
			if (later) found.push({ record: later, live: true })
			continue
		}
		// Its holder was killed, or the machine was restarted.
		removeStaleSocket(namzuHome, record.id, record.address, process.env)
		if (record.conversationId === undefined) {
			putRight(() => removeKeptRecord(namzuHome, record.id))
			continue
		}
		const ended: KeptRecord = { ...record, state: 'done', endedAt: new Date(now).toISOString() }
		putRight(() => writeKeptRecord(namzuHome, ended))
		found.push({ record: ended, live: false })
	}
	return found
}

/**
 * The running conversation that holds `conversationId`, for a caller about to open it. With none,
 * it is opened as any saved conversation, so what an ended one left on the list goes: that record
 * would later start it again on its older settings.
 */
export async function runningKeptFor(
	namzuHome: string,
	conversationId: string,
): Promise<Kept | undefined> {
	const found = (await listKept(namzuHome)).filter(
		(kept) => kept.record.conversationId === conversationId,
	)
	const running = found.find((kept) => kept.live)
	if (!running) for (const { record } of found) removeKeptRecord(namzuHome, record.id)
	return running
}

export function keptName(record: KeptRecord): string {
	return record.name ?? basename(record.folder)
}

export type Resolved = { readonly kept: Kept } | { readonly problem: string }

/** The kept conversation a person means by an id, the start of one, or part of its name. */
export function resolveKept(all: readonly Kept[], words: string): Resolved {
	const wanted = words.trim().toLowerCase()
	const line = ({ record, live }: Kept): string =>
		`  ${record.id}  ${keptName(record)}${live ? '' : ' (ended)'}`
	const several = (matches: readonly Kept[]): Resolved => ({
		problem: `More than one kept conversation matches "${words}":\n${matches.map(line).join('\n')}\nGive more of the name, or the id. namzu agents lists them.`,
	})
	const none: Resolved = {
		problem: `No kept conversation matches "${words}". Use its id or part of its name; namzu agents lists them.`,
	}
	if (wanted === '') return none
	// Text that could be the start of an id is read as one, never as a name.
	if (/^[0-9a-f]{1,8}$/u.test(wanted)) {
		const byId = all.filter((kept) => kept.record.id.startsWith(wanted))
		if (byId.length === 1) return { kept: byId[0] as Kept }
		if (byId.length > 1) return several(byId)
		// A whole id names one conversation: with that one gone it names no other.
		if (wanted.length === 8) return none
	}
	const named = all.filter((kept) => keptName(kept.record).toLowerCase().includes(wanted))
	const running = named.filter((kept) => kept.live)
	if (running.length === 1) return { kept: running[0] as Kept }
	if (running.length > 1) return several(named)
	if (named.length > 0)
		return {
			problem: `That conversation has ended; use its id:\n${named.map(line).join('\n')}`,
		}
	return none
}
