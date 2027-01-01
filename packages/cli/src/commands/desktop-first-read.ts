import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { runsInsideSession } from '../integrations/peers/process-ancestry.js'
import { conversationLogPath } from '../integrations/sessions/store.js'
import { subagentLogs } from '../integrations/spend/session-cost.js'
import { canonicalProjectPath } from '../permissions/canonical-project.js'
import { createConversationHistory, session, sessionDirOf } from './conversation-history.js'

/** Names the conversation the app has on screen while this engine starts; `bin.ts` takes it. */
export const FIRST_READ_VARIABLE = 'NAMZU_FIRST_READ'
/** Tells it, before the engine answers anything: `{ sessionId, history }`. */
export const FIRST_READ_NOTIFICATION = 'namzu/first-read'
/** More than this takes long enough to read that the engine would answer noticeably later. */
export const FIRST_READ_MAX_BYTES = 16 * 1024 * 1024

/** One whole protocol line. A closed pipe is what the engine finds out for itself, later. */
function writeLine(out: NodeJS.WritableStream, line: string): Promise<void> {
	return new Promise((written) => {
		const gone = () => written()
		out.on('error', gone)
		out.write(`${line}\n`, (error) => {
			if (!error) out.off('error', gone)
			written()
		})
	})
}

/** A message or a summary too large for the log: a name of this form, unlike a command's output. */
const BODY_NAME = /^[0-9a-f]{64}\.txt$/u
/** None that is read here is smaller; most of what the tools put beside them is. */
const BODY_MIN_BYTES = 256 * 1024

/** What the history is read from: the log, its sub-agents' logs, and the bodies kept beside it. */
async function bytesToRead(log: string, folder: string): Promise<number> {
	const sizes = (files: readonly string[]) =>
		Promise.all(files.map(async (file) => (await stat(file)).size))
	const beside = join(folder, 'tool-results')
	const bodies = (await readdir(beside).catch(() => [])).filter((name) => BODY_NAME.test(name))
	const [logs, kept] = await Promise.all([
		sizes([log, ...(await subagentLogs(log))]),
		sizes(bodies.map((name) => join(beside, name))),
	])
	return [...logs, ...kept.filter((size) => size >= BODY_MIN_BYTES)].reduce((a, b) => a + b, 0)
}

/**
 * Tells the app the conversation it has on screen as soon as its log is read, before the rest of
 * the engine is loaded. It is what `namzu/conversations/history` answers, read by the same reader,
 * and the app asks for that all the same: whatever goes wrong here is said there, and nothing is
 * written.
 */
export async function tellFirstRead(
	id: string,
	argv: readonly string[] = process.argv,
	env: NodeJS.ProcessEnv = process.env,
	out: NodeJS.WritableStream = process.stdout,
	insideSession: (env: NodeJS.ProcessEnv) => boolean = runsInsideSession,
): Promise<void> {
	if (argv[2] !== 'acp' || !argv.includes('--desktop')) return
	try {
		if (insideSession(env)) return
		const { withReadScope, history } = createConversationHistory({
			cwd: canonicalProjectPath(process.cwd()),
		})
		const sessionId = session({ sessionId: id })
		const size = await withReadScope((state) =>
			bytesToRead(
				conversationLogPath(state, sessionId as Parameters<typeof conversationLogPath>[1]),
				sessionDirOf(state, sessionId),
			),
		)
		if (size > FIRST_READ_MAX_BYTES) return
		const told = await history({ sessionId })
		await writeLine(
			out,
			JSON.stringify({
				jsonrpc: '2.0',
				method: FIRST_READ_NOTIFICATION,
				params: { sessionId, history: told },
			}),
		)
	} catch {
		// The engine starts as it does without this, and the ordinary read says why.
	}
}
