/**
 * The daemon's control endpoint: loopback TCP on an ephemeral port, one
 * newline-delimited JSON request per connection, authenticated by a 32-byte
 * token kept in `daemon/endpoint.json` (0600). The actions are `status`,
 * `reload`, `run-now`, `answer`, `stop` and `drain-and-restart`. None carries a
 * prompt. `answer` is a person's answer to a run that waits for them, naming
 * exactly what they were shown.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { type Socket, createConnection, createServer } from 'node:net'
import { writeJsonAtomic } from '../store/atomic.js'
import type { ParkAnswerRequest } from './daemon.js'

const MAX_MESSAGE = 8_192
const TIMEOUT_MS = 2_000
/** An answer is checked against the session log before it is taken. */
export const ANSWER_TIMEOUT_MS = 15_000
const RUN_ID = /^[0-9a-f-]{8,64}$/

export type EndpointAction =
	| 'status'
	| 'reload'
	| 'run-now'
	| 'answer'
	| 'stop'
	| 'drain-and-restart'

export interface EndpointRecord {
	readonly v: 1
	readonly kind: 'schedule-endpoint'
	readonly port: number
	readonly token: string
	readonly epoch: string
	readonly pid: number
	readonly desktop?: boolean
}

export interface EndpointHandlers {
	status(): Record<string, unknown>
	reload(): void
	/** `revision`: the job as the person was shown it, when the caller said. */
	runNow(
		jobId: string,
		revision?: number,
		runId?: string,
	): Promise<{ ok: boolean; message: string }>
	answer(request: ParkAnswerRequest): Promise<{ ok: boolean; message: string }>
	stop(): void
	drainAndRestart(): void
}

export interface EndpointServer {
	readonly port: number
	close(): Promise<void>
}

/** The fields of an `answer` request, or `undefined` when any is missing or of another shape. */
function parkAnswer(request: Record<string, unknown>): ParkAnswerRequest | undefined {
	const { jobId, runId, park, answer, feedback, later } = request
	if (typeof jobId !== 'string' || typeof runId !== 'string' || typeof park !== 'string')
		return undefined
	if (answer !== 'approve' && answer !== 'decline' && answer !== 'continue' && answer !== 'abandon')
		return undefined
	if (feedback !== undefined && typeof feedback !== 'string') return undefined
	if (later !== undefined && typeof later !== 'string') return undefined
	return {
		jobId,
		runId,
		token: park,
		answer,
		...(feedback ? { feedback } : {}),
		...(later ? { later } : {}),
	}
}

/** Start the endpoint and publish `endpoint.json`. */
export async function startEndpoint(
	path: string,
	epoch: string,
	handlers: EndpointHandlers,
	desktop = false,
): Promise<EndpointServer> {
	const token = randomBytes(32).toString('hex')
	const expected = Buffer.from(token)
	const sockets = new Set<Socket>()
	const server = createServer((socket) => {
		socket.on('error', () => {})
		if (sockets.size >= 16) {
			socket.destroy()
			return
		}
		sockets.add(socket)
		socket.once('close', () => sockets.delete(socket))
		const deadline = setTimeout(() => socket.destroy(), TIMEOUT_MS)
		socket.once('close', () => clearTimeout(deadline))
		let buffered = Buffer.alloc(0)
		let taken = false
		socket.on('data', (chunk: Buffer) => {
			if (taken) return
			if (buffered.length + chunk.length > MAX_MESSAGE) {
				socket.destroy()
				return
			}
			buffered = Buffer.concat([buffered, chunk])
			const newline = buffered.indexOf(10)
			if (newline < 0) return
			try {
				const request = JSON.parse(buffered.subarray(0, newline).toString('utf8')) as {
					token?: unknown
					action?: unknown
					jobId?: unknown
				} & Record<string, unknown>
				const presented = Buffer.from(typeof request.token === 'string' ? request.token : '')
				if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
					socket.destroy()
					return
				}
				let response: Record<string, unknown>
				switch (request.action) {
					case 'status':
						response = { ok: true, ...handlers.status() }
						break
					case 'reload':
						handlers.reload()
						response = { ok: true }
						break
					case 'run-now': {
						if (typeof request.jobId !== 'string') {
							response = { ok: false, message: 'run-now needs a jobId' }
							break
						}
						taken = true
						clearTimeout(deadline)
						handlers
							.runNow(
								request.jobId,
								typeof request.revision === 'number' ? request.revision : undefined,
								typeof request.runId === 'string' && RUN_ID.test(request.runId)
									? request.runId
									: undefined,
							)
							.then(
								(said) => socket.end(`${JSON.stringify(said)}\n`),
								() => socket.destroy(),
							)
						return
					}
					case 'answer': {
						const answer = parkAnswer(request)
						if (!answer) {
							socket.destroy()
							return
						}
						taken = true
						clearTimeout(deadline)
						handlers.answer(answer).then(
							(said) => socket.end(`${JSON.stringify(said)}\n`),
							() => socket.destroy(),
						)
						return
					}
					case 'stop':
						handlers.stop()
						response = { ok: true }
						break
					case 'drain-and-restart':
						handlers.drainAndRestart()
						response = { ok: true }
						break
					default:
						socket.destroy()
						return
				}
				socket.end(`${JSON.stringify(response)}\n`)
			} catch {
				socket.destroy()
			}
		})
	})
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject)
		server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
			server.removeListener('error', reject)
			resolve()
		})
	})
	server.on('error', () => {})
	const address = server.address()
	if (!address || typeof address === 'string') throw new Error('the endpoint has no port')
	const record: EndpointRecord = {
		v: 1,
		kind: 'schedule-endpoint',
		port: address.port,
		token,
		epoch,
		pid: process.pid,
		...(desktop ? { desktop: true } : {}),
	}
	try {
		writeJsonAtomic(path, record)
	} catch (error) {
		for (const socket of sockets) socket.destroy()
		server.close()
		throw error
	}
	return {
		port: address.port,
		close: () =>
			new Promise<void>((resolve) => {
				for (const socket of sockets) socket.destroy()
				server.close(() => resolve())
				try {
					const current = JSON.parse(readFileSync(path, 'utf8')) as EndpointRecord
					if (current.epoch === epoch) rmSync(path, { force: true })
				} catch {}
			}),
	}
}

export function readEndpoint(path: string): EndpointRecord | undefined {
	try {
		const record = JSON.parse(readFileSync(path, 'utf8')) as EndpointRecord
		if (record.kind === 'schedule-endpoint' && Number.isSafeInteger(record.port)) return record
	} catch {}
	return undefined
}

/** Ask the daemon something. `undefined` when it does not answer; absence never proves it is gone. */
export function callEndpoint(
	record: EndpointRecord,
	action: EndpointAction,
	extra: {
		readonly jobId?: string
		/** `run-now` only: the job's revision as the person was shown it. */
		readonly revision?: number
		/** The run waited on (`answer`), or the caller's name for the one asked for (`run-now`). */
		readonly runId?: string
		/** `answer` only: the park the person was shown; `token` names the endpoint's own secret. */
		readonly park?: string
		readonly answer?: string
		readonly feedback?: string
		readonly later?: string
	} = {},
	timeoutMs = TIMEOUT_MS,
	/** Called once the request is on its way: from then on no answer does not mean not taken. */
	onSent?: () => void,
): Promise<Record<string, unknown> | undefined> {
	return new Promise((resolve) => {
		const socket = createConnection({ host: '127.0.0.1', port: record.port })
		let buffered = Buffer.alloc(0)
		let settled = false
		const done = (value: Record<string, unknown> | undefined) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			socket.destroy()
			resolve(value)
		}
		const timer = setTimeout(() => done(undefined), timeoutMs)
		socket.once('error', () => done(undefined))
		socket.once('close', () => done(undefined))
		socket.once('connect', () => {
			socket.write(`${JSON.stringify({ token: record.token, action, ...extra })}\n`)
			onSent?.()
		})
		socket.on('data', (chunk: Buffer) => {
			buffered = Buffer.concat([buffered, chunk])
			const newline = buffered.indexOf(10)
			if (newline < 0) return
			try {
				done(JSON.parse(buffered.subarray(0, newline).toString('utf8')) as Record<string, unknown>)
			} catch {
				done(undefined)
			}
		})
	})
}
