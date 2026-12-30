/** Starts the terminal program in a holder of its own. */
import { resolve } from 'node:path'

import { stopKept } from './client.js'
import { HeldElsewhere, startKept } from './launch.js'
import { listKept } from './list.js'
import type { SaidMessage } from './protocol.js'
import { type KeptRecord, removeKeptRecord } from './records.js'

export interface KeepRequest {
	readonly namzuHome: string
	/** The command line's entry script. */
	readonly entry: string
	/** The options it is started with, kept to start it again with. */
	readonly options: readonly string[]
	/** Options for this start only. */
	readonly once?: readonly string[]
	/** A conversation to open. */
	readonly conversationId?: string
	/** The first message, handed over once the program can take it. */
	readonly first?: SaidMessage
	readonly cwd: string
	readonly env: NodeJS.ProcessEnv
	readonly cols: number
	readonly rows: number
	readonly id?: string
	/** How Node runs the holder; the built entry by default. */
	readonly holder?: readonly string[]
	/** How long it is left idle with nobody looking; the holder's own time by default. */
	readonly idleMs?: number
}

/** What tells a session which host or neighbour it has; none of it is true of a held one. */
const NOT_INHERITED = /^NAMZU_(?:WORKSPACE_|SPACE_|RESUME_BESIDE$|KEPT_)/u

export async function keep(request: KeepRequest): Promise<KeptRecord> {
	const env: NodeJS.ProcessEnv = Object.fromEntries(
		Object.entries(request.env).filter(([name]) => !NOT_INHERITED.test(name)),
	)
	// The terminals that attach to it are real ones; a script's `dumb` would leave them no colour.
	if (env.TERM === 'dumb') env.TERM = undefined
	// A home named by a relative path stays the folder it names here.
	if (env.NAMZU_HOME) env.NAMZU_HOME = resolve(env.NAMZU_HOME)
	const { record } = await startKept({
		namzuHome: resolve(request.namzuHome),
		file: process.execPath,
		args: [
			request.entry,
			...request.options,
			...(request.once ?? []),
			...(request.conversationId ? ['--resume', request.conversationId] : []),
		],
		// Not an argument: a pipe's text would be read as typed, and a long one does not fit.
		...(request.first ? { first: request.first } : {}),
		cwd: request.cwd,
		cols: request.cols,
		rows: request.rows,
		options: request.options,
		env,
		...(request.conversationId ? { conversationId: request.conversationId } : {}),
		...(request.id ? { id: request.id } : {}),
		...(request.holder ? { holder: request.holder } : {}),
		...(request.idleMs !== undefined ? { idleMs: request.idleMs } : {}),
	})
	await yieldToEarlier(resolve(request.namzuHome), record)
	return record
}

/**
 * Two asked at once for the same conversation both find nobody holding it. Each looks again once it
 * is listed, and the later one gives way, so one program alone writes the conversation.
 */
async function yieldToEarlier(namzuHome: string, mine: KeptRecord): Promise<void> {
	const { conversationId } = mine
	if (!conversationId) return
	const order = (record: KeptRecord): string => `${record.startedAt} ${record.id}`
	const earlier = (await listKept(namzuHome)).find(
		({ live, record }) =>
			live && record.conversationId === conversationId && order(record) < order(mine),
	)?.record
	if (!earlier) return
	await stopKept(mine)
	removeKeptRecord(namzuHome, mine.id)
	throw new HeldElsewhere(`That conversation is held by ${earlier.id}.`, earlier)
}
