/**
 * What this process has read of each session log it is asked about, so that
 * opening a conversation reads its log once and coming back to it reads nothing
 * it already knows.
 *
 * Every ask looks at the file first, and what is kept answers it only while the
 * file is the one that was read: the same device and file number, size, and
 * change times. A log that grew (the same file, born when it was, and longer
 * than what was read of it) is read from the last record kept onward. One that
 * changed any other way, or that no longer holds that record, is read again from
 * byte 0. Askers of one log take turns, so those that arrive together share one
 * read. Only what the log's own bytes say is kept: the goal, the lease, the
 * settings and whether a process is still alive are asked for every time.
 *
 * What this gives up, and why it serves answers only: what was already read is
 * not read again. So an older part altered while the log also grew, or with its
 * size and times left as they were, goes unnoticed here. Whatever writes to a
 * log reads it for itself, strictly.
 */

import { stat } from 'node:fs/promises'
import {
	type Message,
	type RecordPointer,
	type SessionId,
	SessionLogIntegrityError,
	type SessionRecord,
	type SessionStartedRecord,
	streamSessionLog,
} from '@namzu/sdk'

import { type ConversationFacts, ConversationFactsFold } from './conversation-facts.js'
import {
	type StoredContext,
	StoredContextFold,
	lastStoredModelKey,
	storedContext,
} from './stored-context.js'

/** Logs whose reductions are kept; the least recently asked about is dropped. Each is small. */
export const KEPT_LOGS = 32
/**
 * The records themselves are large, so one log's at most are held, for this long after they were
 * read or last asked for: enough for the requests that follow a history read, a session load among
 * them, to use them.
 */
export const RECORDS_HELD_MS = 30_000
/** The records of a log larger than this are not held at all. */
export const RECORDS_HELD_MAX_BYTES = 64 * 1024 * 1024

/** What the context panel needs of a conversation no engine holds. */
export interface KeptContextAnswer {
	readonly stored: StoredContext | null
	/** `provider/model` of the last turn, for the settings that limit its window. */
	readonly modelKey: string | undefined
}

interface Reduced {
	readonly facts: ConversationFactsFold
	readonly context: StoredContextFold
	/** The last record folded; a log that grew is read from after it. */
	head: RecordPointer | undefined
	/** The bytes of the file read so far, an unfinished last line included. */
	bytes: number
}

interface Kept {
	readonly sessionId: SessionId
	/** The file as it was just before `reduced` was brought up to date. */
	stamp: string | undefined
	/** Which file that was, whatever has been written to it since. */
	identity: string | undefined
	reduced: Reduced | undefined
	records: SessionRecord[] | undefined
	release: ReturnType<typeof setTimeout> | undefined
	/** The context answer that took the messages to work out, at `reduced.head`. */
	fromMessages: KeptContextAnswer | undefined
	turn: Promise<unknown>
}

const logs = new Map<string, Kept>()
let holder: Kept | undefined

function release(kept: Kept): void {
	clearTimeout(kept.release)
	kept.release = undefined
	kept.records = undefined
	if (holder === kept) holder = undefined
}

function hold(kept: Kept, records: SessionRecord[] | undefined, bytes: number): void {
	release(kept)
	if (!records || bytes > RECORDS_HELD_MAX_BYTES) return
	if (holder) release(holder)
	kept.records = records
	holder = kept
	kept.release = setTimeout(() => release(kept), RECORDS_HELD_MS)
	kept.release.unref?.()
}

function reset(kept: Kept): void {
	release(kept)
	kept.stamp = undefined
	kept.reduced = undefined
	kept.fromMessages = undefined
}

function forget(file: string): void {
	const kept = logs.get(file)
	if (!kept) return
	reset(kept)
	logs.delete(file)
}

function keptFor(file: string, sessionId: SessionId): Kept {
	let kept = logs.get(file)
	if (kept && kept.sessionId === sessionId) logs.delete(file)
	else {
		forget(file)
		kept = {
			sessionId,
			stamp: undefined,
			identity: undefined,
			reduced: undefined,
			records: undefined,
			release: undefined,
			fromMessages: undefined,
			turn: Promise.resolve(),
		}
		while (logs.size >= KEPT_LOGS) forget(logs.keys().next().value as string)
	}
	logs.set(file, kept)
	return kept
}

/** Run after what is already asked of this log, so that askers share what the first one read. */
function inTurn<T>(kept: Kept, run: () => Promise<T>): Promise<T> {
	const result = kept.turn.then(run, run)
	kept.turn = result.catch(() => undefined)
	return result
}

interface Stamp {
	/** Changes with any write to the file. */
	readonly key: string
	/** Stays while the file is appended to, and changes when another takes its place. */
	readonly identity: string
	readonly bytes: number
}

async function stampOf(file: string): Promise<Stamp | undefined> {
	try {
		const s = await stat(file, { bigint: true })
		const identity = [s.dev, s.ino, s.birthtimeNs].join(':')
		return {
			key: [identity, s.size, s.mtimeNs, s.ctimeNs].join(':'),
			identity,
			bytes: Number(s.size),
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
		throw error
	}
}

interface Current {
	readonly reduced: Reduced
	/** Every record of the log, when asked for. The array is the holder's: copy before handing on. */
	readonly records: SessionRecord[] | undefined
}

/**
 * Read `file` from the start, or from after `from`'s last record, into reductions. With `collect`,
 * a read from the start also returns the records, whether or not they were asked for, so that a
 * history read which follows a smaller question does not read the file a second time.
 */
async function walk(
	file: string,
	kept: Kept,
	from: Reduced | undefined,
	collect: boolean,
): Promise<{ reduced: Reduced; records: SessionRecord[] | undefined }> {
	const reduced: Reduced = from ?? {
		facts: new ConversationFactsFold(),
		context: new StoredContextFold(),
		head: undefined,
		bytes: 0,
	}
	const records: SessionRecord[] | undefined = from ? kept.records : collect ? [] : undefined
	const after = from?.head
	const read = streamSessionLog(file, {
		mode: 'strict',
		sessionId: kept.sessionId,
		...(after ? { after } : {}),
	})
	for (;;) {
		const step = await read.next()
		if (step.done) {
			reduced.head = step.value.head?.pointer ?? after
			reduced.bytes = (step.value.head?.bytes ?? 0) + step.value.tornBytes
			return { reduced, records }
		}
		const { record } = step.value
		reduced.facts.apply(record)
		reduced.context.apply(record)
		records?.push(record)
		kept.fromMessages = undefined
	}
}

/** Bring `kept` up to date with the file, reading only what that takes. */
async function sync(file: string, kept: Kept, withRecords: boolean): Promise<Current | undefined> {
	const before = await stampOf(file)
	if (!before) {
		reset(kept)
		return undefined
	}
	if (kept.reduced && kept.stamp === before.key && (!withRecords || kept.records)) {
		const records = kept.records
		if (records && withRecords) hold(kept, records, before.bytes)
		return { reduced: kept.reduced, records }
	}
	// Only what was appended is read from after what is kept: the same file, longer than what was
	// read of it. A rewrite that did not lengthen it has to be seen, so it is read from byte 0.
	const grown =
		kept.reduced?.head !== undefined &&
		kept.identity === before.identity &&
		before.bytes > kept.reduced.bytes
	// Records asked for and no longer held: only a read from the start gives them.
	const from = grown && (!withRecords || kept.records) ? kept.reduced : undefined
	// Records nobody asked for and too large to hold are not collected.
	const collect = withRecords || before.bytes <= RECORDS_HELD_MAX_BYTES
	let done: Awaited<ReturnType<typeof walk>>
	try {
		kept.stamp = undefined
		if (!from) reset(kept)
		done = await walk(file, kept, from, collect).catch((error) => {
			// The log no longer goes on from what was kept: it is judged from byte 0.
			if (!from || !(error instanceof SessionLogIntegrityError)) throw error
			reset(kept)
			return walk(file, kept, undefined, collect)
		})
	} catch (error) {
		// A reduction left half advanced is never used again.
		reset(kept)
		throw error
	}
	kept.reduced = done.reduced
	kept.identity = before.identity
	// The stamp from before the read: what was written during it makes the next ask look again.
	kept.stamp = before.key
	// The records' time runs from when they were read or asked for, not from a question that only
	// needed the facts of what was appended.
	if (withRecords || done.reduced !== from) hold(kept, done.records, before.bytes)
	else if (before.bytes > RECORDS_HELD_MAX_BYTES) release(kept)
	return { reduced: done.reduced, records: done.records }
}

/** One log's facts, as strict a read as any: `null` when there is no log. */
export function readKeptFacts(
	file: string,
	sessionId: SessionId,
): Promise<ConversationFacts | null> {
	const kept = keptFor(file, sessionId)
	return inTurn(kept, async () => {
		const current = await sync(file, kept, false)
		return current ? current.reduced.facts.facts(sessionId) : null
	})
}

/**
 * The record a log opens with, from what is kept and only while the file has not changed. An
 * ownership check is made for most requests about a conversation; this spares each one opening the
 * log.
 */
export async function keptStart(
	file: string,
	sessionId: SessionId,
): Promise<SessionStartedRecord | undefined> {
	const kept = logs.get(file)
	if (!kept?.stamp || kept.sessionId !== sessionId) return undefined
	const now = await stampOf(file)
	if (!now || now.key !== kept.stamp) return undefined
	return kept.reduced?.facts.started
}

/**
 * The facts and every record. `take` gives the held records up, for a caller that goes on to own
 * the messages folded from them: what follows must not share objects with it.
 */
export function readKeptRecords(
	file: string,
	sessionId: SessionId,
	options: { readonly take?: boolean } = {},
): Promise<{ facts: ConversationFacts; records: readonly SessionRecord[] } | null> {
	const kept = keptFor(file, sessionId)
	return inTurn(kept, async () => {
		const current = await sync(file, kept, true)
		const facts = current?.reduced.facts.facts(sessionId)
		if (!current?.records || !facts) return null
		const records = current.records.slice()
		if (options.take) release(kept)
		return { facts, records }
	})
}

/** Whether the context answer for these reductions can only be worked out from the messages. */
const needsMessages = (reduced: Reduced): boolean =>
	!reduced.context.recorded() || !reduced.context.loggedModelKey()

/**
 * The context answer the log gives without its messages, or `undefined` for it when they are
 * needed and nothing has folded them yet (see {@link noteKeptContext}).
 */
export function readKeptContext(
	file: string,
	sessionId: SessionId,
): Promise<{ facts: ConversationFacts; answer: KeptContextAnswer | undefined } | null> {
	const kept = keptFor(file, sessionId)
	return inTurn(kept, async () => {
		const current = await sync(file, kept, false)
		const facts = current?.reduced.facts.facts(sessionId)
		if (!current || !facts) return null
		const answer = needsMessages(current.reduced)
			? kept.fromMessages
			: {
					stored: current.reduced.context.recorded(),
					modelKey: current.reduced.context.loggedModelKey(),
				}
		return { facts, answer }
	})
}

/** The context answer worked out from a log's records and the messages folded from them. */
export function contextAnswerOf(
	records: readonly SessionRecord[],
	messages: readonly Message[],
): KeptContextAnswer {
	return {
		stored: storedContext(records, messages),
		modelKey: lastStoredModelKey(records, messages),
	}
}

/**
 * Keep what the messages say about the context where the log alone does not, from a caller that
 * folded them from `records`, so that the next ask does not fold them again.
 */
export function noteKeptContext(
	file: string,
	records: readonly SessionRecord[],
	messages: readonly Message[],
): void {
	const kept = logs.get(file)
	const reduced = kept?.reduced
	if (!kept || !reduced?.head || !needsMessages(reduced)) return
	// Only for the very records the reductions stand at.
	if (records.at(-1)?.seq !== reduced.head.seq) return
	kept.fromMessages = contextAnswerOf(records, messages)
}
