/** Talking to the holder a record names. */
import { existsSync } from 'node:fs'
import { type Socket, createConnection } from 'node:net'

import { privateSocket } from './paths.js'
import {
	type ClientKind,
	type ClientMessage,
	type HolderMessage,
	KEPT_PROTOCOL,
	Lines,
	type SaidMessage,
	frame,
	parseMessage,
} from './protocol.js'
import type { KeptRecord } from './records.js'

/** What a connection fails with when nothing listens at the address. */
const NOBODY: ReadonlySet<string> = new Set(['ENOENT', 'ECONNREFUSED', 'ENOTSOCK'])

/** How long a holder has to answer before it is called silent. */
const ANSWER_MS = 5_000

export interface Channel {
	send(message: ClientMessage): void
	/** Hands over the messages that have arrived and every later one, then `closed` once. */
	listen(message: (message: HolderMessage) => void, closed: () => void): void
	close(): void
	/** Stop keeping this process alive by itself. */
	unref(): void
}

export type Opened =
	| { readonly kind: 'open'; readonly channel: Channel }
	/** Nothing answers to this record any more. */
	| { readonly kind: 'gone' }
	/** Another version of the program holds it. */
	| { readonly kind: 'other-version'; readonly cliVersion: string }
	/** Something is there and says nothing, or closes the connection without a word. */
	| { readonly kind: 'silent' }

export function openKept(
	record: Pick<KeptRecord, 'address' | 'token'>,
	hello: {
		kind: ClientKind
		cols?: number
		rows?: number
		history?: boolean
		/** The protocol to claim; this build's unless a test says otherwise. */
		v?: number
	},
): Promise<Opened> {
	// Never spoken to outside a folder of this user's alone.
	if (!privateSocket(record.address))
		return Promise.resolve({ kind: existsSync(record.address) ? 'silent' : 'gone' })
	return new Promise((resolve) => {
		const socket: Socket = createConnection(record.address)
		socket.setEncoding('utf8')
		const lines = new Lines()
		const queue: HolderMessage[] = []
		let deliver: ((message: HolderMessage) => void) | undefined
		let onClose: (() => void) | undefined
		let closed = false
		let answered = false
		const settle = (opened: Opened): void => {
			if (answered) return
			answered = true
			clearTimeout(timer)
			if (opened.kind !== 'open') socket.destroy()
			resolve(opened)
		}
		const timer = setTimeout(() => settle({ kind: 'silent' }), ANSWER_MS)
		const channel: Channel = {
			send(message) {
				if (!socket.destroyed && !socket.writableEnded) socket.write(frame(message))
			},
			listen(message, whenClosed) {
				deliver = message
				onClose = whenClosed
				for (const waiting of queue.splice(0)) message(waiting)
				if (closed) whenClosed()
			},
			close() {
				socket.destroy()
			},
			unref() {
				socket.unref()
			},
		}
		socket.on('connect', () => {
			socket.write(frame({ t: 'hello', v: KEPT_PROTOCOL, ...hello, token: record.token }))
		})
		socket.on('data', (chunk: string) => {
			for (const line of lines.feed(chunk) ?? []) {
				const message = parseMessage<HolderMessage>(line)
				if (message === null) continue
				if (!answered) {
					if (message.t === 'welcome') settle({ kind: 'open', channel })
					else if (message.t === 'refused')
						settle({ kind: 'other-version', cliVersion: message.cli })
				} else if (deliver) deliver(message)
				else queue.push(message)
			}
		})
		let failed = ''
		socket.on('error', (error: NodeJS.ErrnoException) => {
			failed = error.code ?? ''
		})
		socket.on('close', () => {
			closed = true
			// A holder with no room left closes too: only an address nobody listens at is gone.
			settle({ kind: NOBODY.has(failed) ? 'gone' : 'silent' })
			onClose?.()
		})
	})
}

export type Probe = 'alive' | 'gone' | 'other-version' | 'silent'

/** Whether the holder of a record answers to its token. */
export async function probeKept(record: KeptRecord): Promise<Probe> {
	const opened = await openKept(record, { kind: 'probe' })
	if (opened.kind !== 'open') return opened.kind
	opened.channel.close()
	return 'alive'
}

/** What is on the holder's screen and above it, or `undefined` when no holder answers. */
export async function logsOfKept(record: KeptRecord): Promise<string | undefined> {
	const opened = await openKept(record, { kind: 'logs' })
	if (opened.kind !== 'open') return undefined
	return new Promise((resolve) => {
		let text: string | undefined
		opened.channel.listen(
			(message) => {
				if (message.t === 'text') text = message.d
			},
			() => resolve(text),
		)
	})
}

/** Hand the program a message to send as its next turn. False when it did not take it. */
export async function sayToKept(record: KeptRecord, said: SaidMessage): Promise<boolean> {
	const opened = await openKept(record, { kind: 'say' })
	if (opened.kind !== 'open') return false
	return new Promise((resolve) => {
		let taken = false
		opened.channel.listen(
			(message) => {
				if (message.t === 'said') taken = true
			},
			() => resolve(taken),
		)
		opened.channel.send({ t: 'say', ...said })
	})
}

/** Ask the holder to let its viewers go (`detach`) or to end the conversation (`stop`). */
async function ask(record: KeptRecord, kind: 'detach' | 'stop'): Promise<Probe> {
	const opened = await openKept(record, { kind })
	// A holder of another version still ends what it holds, and says so the same way.
	if (opened.kind !== 'open') return opened.kind
	// The holder closes the connection once it has done what was asked.
	let ended = false
	await new Promise<void>((resolve) =>
		opened.channel.listen((message) => {
			if (message.t === 'exit') ended = true
		}, resolve),
	)
	return kind === 'stop' && !ended ? 'silent' : 'alive'
}

export async function detachKept(
	record: KeptRecord,
): Promise<'detached' | Exclude<Probe, 'alive'>> {
	const asked = await ask(record, 'detach')
	return asked === 'alive' ? 'detached' : asked
}

/** Resolves once the program the holder held is gone. */
export async function stopKept(record: KeptRecord): Promise<'stopped' | Exclude<Probe, 'alive'>> {
	const asked = await ask(record, 'stop')
	return asked === 'alive' ? 'stopped' : asked
}
