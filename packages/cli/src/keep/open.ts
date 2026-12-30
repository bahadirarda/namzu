/** What the command line does with kept conversations: show one, start one, hand one over. */
import { resolve } from 'node:path'

import type { KeptHandOff } from '../tui/kept-session.js'
import { inForce } from './args.js'
import { attachKept } from './attach.js'
import { sayToKept } from './client.js'
import { listKept, runningKeptFor } from './list.js'
import type { SaidMessage } from './protocol.js'
import type { KeptRecord } from './records.js'
import { copiedLine, notSentLine, startedLines } from './said.js'
import { keep } from './start.js'

/** The entry script this process runs, which a held one runs too. */
const entry = (): string => resolve(process.argv[1] as string)

const terminal = (namzuHome: string) => ({
	stdin: process.stdin,
	stdout: process.stdout,
	stderr: process.stderr,
	env: process.env,
	namzuHome,
	entry: entry(),
})

/** Hand `said` to the running conversation as its next turn, or say that it was not sent. */
async function deliver(record: KeptRecord, said: SaidMessage): Promise<boolean> {
	if (await sayToKept(record, said)) return true
	process.stderr.write(notSentLine(`${record.id} does not answer.`))
	return false
}

/** Do what the screen asked for on its way out. */
export async function handOver(request: {
	readonly namzuHome: string
	readonly next: NonNullable<KeptHandOff['next']>
	/** This command line's options, for a session that moves to the background. */
	readonly options: readonly string[]
}): Promise<number> {
	const { next, namzuHome } = request
	if (next.kind === 'background')
		return startBackground({
			namzuHome,
			options: inForce(request.options, next.choice),
			conversationId: next.conversationId,
			...(next.background
				? { env: { COLORFGBG: next.background === 'light' ? '0;15' : '15;0' } }
				: {}),
		})
	const kept = (await listKept(namzuHome)).find((each) => each.record.id === next.id)
	if (!kept) {
		process.stderr.write(`${next.id} is no longer running.\n`)
		return 1
	}
	if (next.message && !(await deliver(kept.record, next.message))) return 1
	return attachKept(kept, terminal(namzuHome))
}

/**
 * The exit code when `conversationId` is running somewhere it can be shown; `copyOf`, the one that
 * holds it, when a second was asked to run beside it, which takes a copy of the conversation; else
 * `undefined` and the caller opens it itself.
 */
export async function openRunning(request: {
	readonly namzuHome: string
	readonly conversationId: string
	readonly background: boolean
	/** The message and piped text the command line brought for it. */
	readonly message?: SaidMessage
}): Promise<number | { readonly copyOf: string } | undefined> {
	const running = await runningKeptFor(request.namzuHome, request.conversationId)
	if (!running) return undefined
	if (request.background) return { copyOf: running.record.id }
	if (request.message && !(await deliver(running.record, request.message))) return 1
	return attachKept(running, terminal(request.namzuHome))
}

export async function startBackground(request: {
	readonly namzuHome: string
	readonly options: readonly string[]
	readonly once?: readonly string[]
	readonly conversationId?: string
	readonly first?: SaidMessage
	/** The running one this takes a copy from, which is said once it has started. */
	readonly copyOf?: string
	/** Added to this process's environment. */
	readonly env?: NodeJS.ProcessEnv
}): Promise<number> {
	try {
		const record = await keep({
			...request,
			entry: entry(),
			cwd: process.cwd(),
			env: { ...process.env, ...request.env },
			cols: process.stdout.columns || 80,
			rows: process.stdout.rows || 24,
		})
		if (request.copyOf) process.stderr.write(copiedLine(request.copyOf, record.id))
		process.stdout.write(startedLines(record.id))
		return 0
	} catch (error) {
		process.stderr.write(
			`Could not start it in the background: ${error instanceof Error ? error.message : String(error)}\n`,
		)
		return 1
	}
}
