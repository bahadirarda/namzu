/**
 * The held program's side of its holder: what it says it is doing, and what it is told about who is
 * looking. Taken once, at the start, from the environment the holder gave it.
 */
import { setAttendance } from './attendance.js'
import { type Channel, detachKept, openKept } from './client.js'
import { type HolderMessage, type ProgramState, type SaidMessage, reprintMark } from './protocol.js'
import type { KeptRecord } from './records.js'

export interface Viewers {
	readonly count: number
	readonly cols: number
	readonly rows: number
	/** Someone has just come to look. */
	readonly joined: boolean
	/** Set when the whole conversation is to be printed again, between {@link KeptProgram.printing} and {@link KeptProgram.drawn}. */
	readonly attached?: number
}

export interface Said {
	/** `idle` when nothing of its own is left to do; a computer step waiting here is added on top. */
	readonly state: ProgramState
	readonly name?: string
	readonly conversationId?: string
	readonly reprints: boolean
	readonly folder?: string
	/** It could not start. */
	readonly broken?: boolean
}

export interface KeptProgram {
	readonly id: string
	/** False until the holder says otherwise. */
	watched(): boolean
	/** Told at once of who looks now, then of every change. */
	onViewers(listener: (viewers: Viewers) => void): () => void
	/** Told of each message to send, those that came before anyone listened first. */
	onSay(listener: (said: SaidMessage) => void): () => void
	/** Told when a computer step starts or stops waiting for someone to look. */
	onWaiting(listener: (waiting: boolean) => void): () => void
	report(said: Said): void
	/** Written just before the conversation is printed again. */
	printing(attached: number): void
	/** Written once it is all out; keys are taken from then on. */
	drawn(attached: number): void
	/** Let every viewer go; the conversation carries on. */
	detach(): Promise<void>
}

const ID = 'NAMZU_KEPT_ID'
const ADDRESS = 'NAMZU_KEPT_ADDRESS'
const TOKEN = 'NAMZU_KEPT_TOKEN'

let taken: KeptProgram | undefined

/** This process's line to its holder, when it is a held one. */
export function keptProgram(): KeptProgram | undefined {
	return taken
}

/**
 * Read what the holder put in the environment and take it away, so nothing this program starts
 * believes it is held too or can speak for it.
 */
export function takeKeptProgram(env: NodeJS.ProcessEnv): KeptProgram | undefined {
	const id = env[ID]
	const address = env[ADDRESS]
	const token = env[TOKEN]
	delete env[ID]
	delete env[ADDRESS]
	delete env[TOKEN]
	if (taken || !id || !address || !token) return taken

	let channel: Channel | undefined
	let viewers: Viewers = { count: 0, cols: 0, rows: 0, joined: false }
	let said: Said | undefined
	let waiters = 0
	const listeners = new Set<(viewers: Viewers) => void>()
	const waiting = new Set<(waiting: boolean) => void>()
	const looked = new Set<() => void>()
	const unheard: SaidMessage[] = []
	let hear: ((said: SaidMessage) => void) | undefined

	const tell = (): void => {
		if (!said) return
		channel?.send({
			t: 'report',
			...said,
			state: waiters > 0 ? 'waiting' : said.state,
		})
	}
	const receive = (message: HolderMessage): void => {
		if (message.t === 'say') {
			const { t: _t, ...said } = message
			if (hear) hear(said)
			else unheard.push(said)
			return
		}
		if (message.t !== 'viewers') return
		const { t: _t, ...next } = message
		viewers = next
		if (next.count > 0) for (const resolve of [...looked]) resolve()
		for (const listener of listeners) listener(next)
	}
	const waited = (change: number): void => {
		waiters += change
		tell()
		for (const listener of waiting) listener(waiters > 0)
	}

	setAttendance({
		wait(signal) {
			if (viewers.count > 0) return Promise.resolve()
			signal?.throwIfAborted()
			waited(1)
			return new Promise<void>((resolve, reject) => {
				const done = (finish: () => void): void => {
					looked.delete(onLooked)
					signal?.removeEventListener('abort', onAbort)
					waited(-1)
					finish()
				}
				const onLooked = (): void => done(resolve)
				const onAbort = (): void => done(() => reject(signal?.reason))
				looked.add(onLooked)
				signal?.addEventListener('abort', onAbort, { once: true })
			})
		},
	})

	// The holder is this process's parent and is listening already; should the line fail, the
	// program goes on as one nobody looks at.
	void openKept({ address, token }, { kind: 'program' }).then((opened) => {
		if (opened.kind !== 'open') return
		channel = opened.channel
		channel.unref()
		channel.listen(receive, () => {
			channel = undefined
		})
		tell()
	})

	taken = {
		id,
		watched: () => viewers.count > 0,
		onViewers(listener) {
			listeners.add(listener)
			listener(viewers)
			return () => {
				listeners.delete(listener)
			}
		},
		onSay(listener) {
			hear = listener
			for (const said of unheard.splice(0)) listener(said)
			return () => {
				if (hear === listener) hear = undefined
			}
		},
		onWaiting(listener) {
			waiting.add(listener)
			return () => {
				waiting.delete(listener)
			}
		},
		report(next) {
			said = next
			tell()
		},
		printing(attached) {
			process.stdout.write(reprintMark('start', attached))
		},
		drawn(attached) {
			process.stdout.write(reprintMark('end', attached))
		},
		async detach() {
			await detachKept({ address, token } as KeptRecord)
		},
	}
	return taken
}
