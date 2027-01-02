import { open } from 'node:fs/promises'
import {
	type RecordPointer,
	type SessionId,
	type SessionRecord,
	streamSessionLog,
} from '@namzu/sdk'

/** How much of a long log's end is read for its newest messages. */
export const RECENT_BYTES = 4 * 1024 * 1024
/**
 * A log shorter than this is read whole instead: its messages come while the newest ones would still
 * be drawn, so that nothing can be sent until later than without them.
 */
export const RECENT_FROM_BYTES = 8 * RECENT_BYTES

const NEWLINE = 0x0a

/** What these say reaches back to what stands before them. */
const REACHES_BACK: ReadonlySet<string> = new Set([
	'compaction',
	'conversation_rewind',
	'message_edited',
	'log_gap',
])

/** The record before the first whole line of the last `bytes` of a log: the line itself names it. */
async function pointerBefore(
	file: string,
	bytes: number,
	longFrom: number,
): Promise<RecordPointer | undefined> {
	const log = await open(file, 'r')
	try {
		const { size } = await log.stat()
		if (size < longFrom) return undefined
		const end = Buffer.allocUnsafe(bytes)
		const { bytesRead } = await log.read(end, 0, bytes, size - bytes)
		const read = end.subarray(0, bytesRead)
		const from = read.indexOf(NEWLINE) + 1
		const to = from > 0 ? read.indexOf(NEWLINE, from) : -1
		if (to < 0) return undefined
		const line = JSON.parse(read.toString('utf8', from, to)) as {
			prev?: RecordPointer | null
		}
		const before = line.prev
		return before && before.offset + before.length === size - bytes + from ? before : undefined
	} finally {
		await log.close()
	}
}

/**
 * The newest turns of a long log, read from its end: whole turns, every record of them checked as
 * any read checks it. Nothing where the log is short, where no turn begins so near its end, or where
 * something there reaches back to what was not read; the whole log is then what has to be read.
 */
export async function readRecentRecords(
	file: string,
	sessionId: SessionId,
	bytes: number = RECENT_BYTES,
	longFrom: number = RECENT_FROM_BYTES,
): Promise<SessionRecord[] | undefined> {
	const after = await pointerBefore(file, bytes, longFrom)
	if (!after) return undefined
	const records: SessionRecord[] = []
	for await (const { record } of streamSessionLog(file, {
		mode: 'strict',
		sessionId,
		after,
	})) {
		if (REACHES_BACK.has(record.type)) return undefined
		if (records.length > 0 || record.type === 'turn_started') records.push(record)
	}
	return records.length > 0 ? records : undefined
}
