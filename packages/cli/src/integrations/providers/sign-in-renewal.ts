/**
 * How Namzu spends a refresh token, for every sign-in it can renew.
 *
 * A refresh token is usually good for one use: asking for the new one kills the old one. So a renewal
 * has three rules, and this module is where they are kept:
 *
 *  - One at a time. Two Namzu processes share a sign-in, so a renewal holds a lock from the last read
 *    to the save, and whoever comes second reads again and finds the new token already there. The
 *    lock is the SDK's account lock (a lock left by a process that ended is taken over), in Namzu's own
 *    `secrets` folder. Claude Code and the Codex app do not know it, so the callers still compare what
 *    is stored before they write.
 *  - Never lost. The caller's cancel ends the caller's waiting and nothing else once the request is
 *    sent: the request has its own limit and its answer is saved. The process waits for it on the way
 *    out (`renewal-state.ts`).
 *  - Not begun when it cannot be saved. The caller proves its store before it sends.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { AccountLockError } from '@namzu/sdk'

import { trackRenewal, unsavedAnswers } from '../../renewal-state.js'
import { namzuHomePath } from '../state/home.js'
import { CredentialStoreError, tryStoreLock } from './credential-store.js'

/** A renewal that was not made, in words for a person. The sign-in itself is not known to be bad. */
export class SignInRenewalError extends Error {
	override readonly name = 'SignInRenewalError'
	/** Set when nothing refused the sign-in: asking again may work. */
	readonly retryable?: true
	/** Set with {@link retryable}: the request that wanted the sign-in never left this computer. */
	readonly neverSent?: true

	/** `unanswered`: the renewal got no answer (offline, a time limit, a busy service or window). */
	constructor(message: string, options: ErrorOptions & { readonly unanswered?: boolean } = {}) {
		super(message, options)
		if (options.unanswered) {
			this.retryable = true
			this.neverSent = true
		}
	}
}

/** A sign-in that could not be renewed for want of an answer: the reply waits for it, not for the person. */
export function isUnansweredRenewal(error: unknown): boolean {
	return error instanceof SignInRenewalError && error.neverSent === true
}

/** The renewal got no answer (offline, a time limit, a server fault). It is not a reason to sign in again. */
export const CLAUDE_NOT_RENEWED =
	'Namzu could not renew your Claude sign-in just now. Check your connection and try again.'
export const CHATGPT_NOT_RENEWED =
	'Namzu could not renew your ChatGPT sign-in just now. Check your connection and try again.'

export const LOCK_PAUSE_MS = 100
/** Longer than one renewal may take: its request limit and the saving after it. */
export const LOCK_ATTEMPTS = 450
/** With a token that still works there is no reason to hold the person up. */
export const LOCK_ATTEMPTS_WHILE_USABLE = 20

/** Tokens a service answered 401 to in this process, although their time was not up. Never logged. */
const refusedTokens = new Set<string>()

/** Have a token renewed at the next chance, whatever its expiry says. */
export function noteRefusedToken(token: string): void {
	refusedTokens.add(token)
}

export function wasRefused(token: string): boolean {
	return refusedTokens.has(token)
}

/** The lock of one sign-in. `source` tells apart sign-ins of one kind that live in different files. */
export function renewalLockPath(
	kind: 'claude' | 'chatgpt',
	options: { readonly home?: string; readonly source?: string } = {},
): string {
	const tag = options.source
		? `-${createHash('sha256').update(options.source).digest('hex').slice(0, 16)}`
		: ''
	return join(namzuHomePath(options.home), 'secrets', `${kind}-sign-in${tag}.refresh.lock`)
}

function deadGrantPath(kind: 'claude' | 'chatgpt', home?: string): string {
	return join(namzuHomePath(home), 'secrets', `${kind}-sign-in.refused`)
}

function digest(value: string): string {
	return createHash('sha256').update(value).digest('hex')
}

/**
 * Remember, across launches, that the service refused the stored sign-in's refresh token for good.
 * Only a digest is kept, so a new sign-in does not match it.
 */
export function noteDeadGrant(
	kind: 'claude' | 'chatgpt',
	refreshToken: string,
	home?: string,
): void {
	const path = deadGrantPath(kind, home)
	try {
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
		writeFileSync(path, digest(refreshToken), { mode: 0o600 })
	} catch {
		// Without the note the next launch tries the grant once more, which is all it costs.
	}
}

export function isDeadGrant(
	kind: 'claude' | 'chatgpt',
	refreshToken: string,
	home?: string,
): boolean {
	try {
		return readFileSync(deadGrantPath(kind, home), 'utf8') === digest(refreshToken)
	} catch {
		return false
	}
}

/** Give the caller back at its cancel; the work goes on. */
export function waitUnlessCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	// Nobody may be left to hear how the work ends.
	work.catch(() => {})
	if (!signal) return work
	return new Promise<T>((resolve, reject) => {
		const leave = () => reject(signal.reason)
		if (signal.aborted) return leave()
		signal.addEventListener('abort', leave, { once: true })
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave))
	})
}

export interface RenewalWork<T> {
	/** Absent when the store has an owner that keeps no lock with us and nothing is written to it. */
	readonly lockPath?: string
	readonly signal?: AbortSignal
	/** The credential to go on with when no renewal can be made now, while its token still works. */
	readonly stillUsable: () => T | undefined
	/** Read again, decide, renew. Runs with the lock held. */
	readonly run: () => Promise<T>
}

export function renewSignIn<T>({ lockPath, signal, stillUsable, run }: RenewalWork<T>): Promise<T> {
	if (lockPath === undefined) return waitUnlessCancelled(run(), signal)
	let started = false
	const locked = async (): Promise<T> => {
		for (let attempt = 0; ; attempt++) {
			const release = tryStoreLock(lockPath)
			if (release) {
				started = true
				try {
					return await run()
				} finally {
					release()
				}
			}
			if (attempt + 1 >= LOCK_ATTEMPTS)
				throw new AccountLockError(lockPath, 'another owner holds the renewal lock')
			if (attempt === LOCK_ATTEMPTS_WHILE_USABLE && stillUsable() !== undefined)
				throw new AccountLockError(lockPath, 'not worth a longer wait')
			// Nothing is spent while waiting for the lock, so a cancel ends that wait.
			await pause(LOCK_PAUSE_MS, undefined, signal ? { signal } : {})
		}
	}
	const work = locked().catch((error: unknown) => {
		if (started) throw error
		signal?.throwIfAborted()
		const usable = stillUsable()
		if (usable !== undefined) return usable
		throw new SignInRenewalError(
			error instanceof AccountLockError
				? 'Another Namzu window is still renewing this sign-in. Try again in a moment.'
				: 'Namzu did not renew this sign-in because it cannot write in its own folder.',
			{ unanswered: error instanceof AccountLockError },
		)
	})
	return waitUnlessCancelled(work, signal)
}

const CHECK_PAUSES_MS: readonly number[] = [250, 500, 1_000]
const SAVE_PAUSES_MS: readonly number[] = [250, 500, 1_000, 2_000, 4_000]

/** The store's own refusal, bare or as the cause of a publication error. */
function storeRefusal(error: unknown): CredentialStoreError | undefined {
	const cause = error instanceof CredentialStoreError ? error : (error as Error | null)?.cause
	return cause instanceof CredentialStoreError ? cause : undefined
}

/** A file system failure, bare or as the cause: the other products' files are written without the store. */
function fileFailure(error: unknown): boolean {
	const cause = (error as Error | null)?.cause ?? error
	return typeof (cause as NodeJS.ErrnoException | null)?.syscall === 'string'
}

/** Whether the failure may pass, so that asking again is worth it. */
function mayPass(error: unknown): boolean {
	const refusal = storeRefusal(error)
	if (refusal === undefined) return fileFailure(error)
	return refusal.transient || refusal.reason === 'lock-held'
}

async function insist<T>(operation: () => T, pauses: readonly number[]): Promise<T> {
	for (const ms of pauses) {
		try {
			return operation()
		} catch (error) {
			if (!mayPass(error)) throw error
		}
		await pause(ms)
	}
	return operation()
}

/**
 * Why the store cannot take a new token now, or `undefined` when it can. A busy store is asked again
 * for a short time. `check` throws the way a write would.
 */
export async function storeProblem(check: () => void): Promise<SignInRenewalError | undefined> {
	try {
		await insist(check, CHECK_PAUSES_MS)
		return undefined
	} catch (error) {
		const busy = error instanceof CredentialStoreError && error.reason === 'lock-held'
		return new SignInRenewalError(
			busy
				? 'Namzu did not renew this sign-in because its store is locked. Close other Namzu windows, then try again.'
				: 'Namzu did not renew this sign-in because it cannot save the new one. Check the free space on the disk and who may write in the Namzu folder.',
			{ cause: error },
		)
	}
}

/**
 * Send the renewal request and save its answer, whatever the caller does meanwhile. `save` compares
 * what is stored and writes; a store that is only busy is tried again. An answer the store still
 * refuses is kept in memory: the next renewal with the same spent refresh token saves it and sends
 * nothing.
 */
export function spendAndSave<Answer, T>(
	key: { readonly lockPath?: string; readonly refreshToken: string },
	request: () => Promise<Answer>,
	save: (answer: Answer) => T,
): Promise<T> {
	const id = key.lockPath && `${key.lockPath}\u0000${key.refreshToken}`
	const work = async (): Promise<T> => {
		let write = id ? (unsavedAnswers.get(id) as (() => T) | undefined) : undefined
		if (!write) {
			const answer = await request()
			write = () => save(answer)
		}
		try {
			const saved = await insist(write, SAVE_PAUSES_MS)
			if (id) unsavedAnswers.delete(id)
			return saved
		} catch (error) {
			if (id && (storeRefusal(error) || fileFailure(error))) unsavedAnswers.set(id, write)
			throw error
		}
	}
	return trackRenewal(work())
}
