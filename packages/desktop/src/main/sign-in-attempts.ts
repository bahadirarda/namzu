import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'
import {
	SIGN_IN_CODE_REASONS,
	type SignInCodeReason,
	type SignInStart,
	type SignInStatus,
	type SignInWay,
} from '../shared/sign-in-protocol.js'
import { externalSourceUrl } from './external-url.js'

export interface SignInTransport {
	start(providerId: string, way?: SignInWay): Promise<unknown>
	status(attemptId: string): Promise<unknown>
	cancel(attemptId: string): Promise<unknown>
	complete?(attemptId: string, code: string): Promise<unknown>
	refresh?(): Promise<unknown>
	browserRequired?: boolean
}

interface Scheduler {
	now(): number
	schedule(task: () => void, delay: number): () => void
}

export interface SignInStartOptions {
	/** The person asked for the code instead of the browser's return. */
	way?: SignInWay
	/** The browser has come back: bring the app forward. Called once for an attempt. */
	onReturn?: () => void
}

/** How long the system gets to say it opened the browser before the controls show anyway. */
const BROWSER_LAUNCH_WAIT_MS = 5_000

const systemScheduler: Scheduler = {
	now: Date.now,
	schedule(task, delay) {
		const timer = setTimeout(task, delay)
		return () => clearTimeout(timer)
	},
}

interface Attempt {
	provider: string
	start: SignInStart
	transport: SignInTransport
	status: SignInStatus
	onReturn?: (() => void) | undefined
	stopPoll?: () => void
	stopExpiry?: () => void
	settling?: Promise<void>
}

function readStart(value: unknown): SignInStart {
	const start = value as Partial<SignInStart> | null
	if (
		!start ||
		typeof start.attemptId !== 'string' ||
		!start.attemptId ||
		typeof start.expiresAt !== 'number' ||
		!Number.isFinite(start.expiresAt) ||
		(start.kind !== 'url' && start.kind !== 'device-code') ||
		(start.kind === 'device-code' && (typeof start.code !== 'string' || !start.code))
	)
		throw new Error('The sign-in service returned an invalid request.')
	return {
		attemptId: start.attemptId,
		kind: start.kind,
		url: externalSourceUrl(start.url),
		...(start.kind === 'device-code' ? { code: start.code } : {}),
		expiresAt: start.expiresAt,
		...(start.kind === 'url' && start.returns === true ? { returns: true as const } : {}),
		...(SIGN_IN_CODE_REASONS.includes(start.instead as SignInCodeReason)
			? { instead: start.instead as SignInCodeReason }
			: {}),
	}
}

function readStatus(value: unknown): SignInStatus {
	const status = value as Partial<SignInStatus> | null
	switch (status?.state) {
		case 'pending':
			return (status as { finishing?: unknown }).finishing === true
				? { state: 'pending', finishing: true }
				: { state: 'pending' }
		case 'connected':
			return { state: 'connected' }
		case 'failed':
		case 'expired':
		case 'cancelled':
			if (typeof status.reason === 'string') return { state: status.state, reason: status.reason }
	}
	throw new Error('The sign-in service returned an invalid status.')
}

export class SignInAttempts {
	private readonly attempts = new Map<string, Attempt>()
	private readonly starting = new Map<string, Promise<SignInStart>>()
	/** How often each provider was signed out of, so that a start from before one is dropped. */
	private readonly signOuts = new Map<string, number>()
	private closed = false
	private release: () => void = () => {}
	private readonly closing = new Promise<void>((resolve) => {
		this.release = resolve
	})

	constructor(private readonly scheduler: Scheduler = systemScheduler) {}

	start(
		provider: string,
		transport: SignInTransport,
		open: (url: string, attemptId: string) => Promise<void>,
		options: SignInStartOptions = {},
	): Promise<SignInStart> {
		if (this.closed) throw new ExpectedHostAnswer('Namzu is closing.')
		const starting = this.starting.get(provider)
		if (starting) return starting
		const current = [...this.attempts.values()].find((attempt) => attempt.provider === provider)
		// The code was asked for by a screen that had not yet heard of the browser's return.
		if (options.way === 'code' && current?.status.state === 'connected')
			return Promise.resolve(current.start)
		// Asked for the code while the browser was being waited for: that attempt is withdrawn first.
		const replace =
			options.way === 'code' && current?.status.state === 'pending' && current.start.returns
		if (current?.status.state === 'pending' && !replace) {
			current.onReturn = options.onReturn
			// Pressing Sign in again is asking for the page again. A window of Namzu's own is still there.
			if (!transport.browserRequired && !current.settling)
				void open(current.start.url, current.start.attemptId).catch(() => {})
			return Promise.resolve(current.start)
		}
		const request = this.begin(provider, transport, open, options, replace ? current : undefined)
		const done: Promise<SignInStart> = request.finally(() => {
			if (this.starting.get(provider) === done) this.starting.delete(provider)
		})
		this.starting.set(provider, done)
		return done
	}

	/**
	 * The person signed out of `provider`, which withdrew what was waiting there: an attempt held
	 * or still starting here is over too, and the next start is a new one.
	 */
	signedOut(provider: string): void {
		this.signOuts.set(provider, (this.signOuts.get(provider) ?? 0) + 1)
		this.starting.delete(provider)
		for (const attempt of this.attempts.values()) {
			if (attempt.provider !== provider || attempt.status.state !== 'pending') continue
			this.stopTimers(attempt)
			attempt.status = { state: 'cancelled', reason: 'Sign-in was cancelled.' }
		}
	}

	private async begin(
		provider: string,
		transport: SignInTransport,
		open: (url: string, attemptId: string) => Promise<void>,
		options: SignInStartOptions,
		replaced?: Attempt,
	): Promise<SignInStart> {
		const signOuts = this.signOuts.get(provider)
		if (replaced) {
			await this.end(replaced, { state: 'cancelled', reason: 'Sign-in was cancelled.' })
			// It finished while the person was asking for the code: that is the answer.
			if (replaced.status.state === 'connected') return replaced.start
		}
		for (const [id, attempt] of this.attempts)
			if (attempt.provider === provider) this.attempts.delete(id)
		let start = await this.request(provider, transport, options.way)
		if (start.returns) {
			if (!(await this.launch(open, start))) {
				// With no browser to open there is nothing to come back from: the code way takes over.
				await transport.cancel(start.attemptId).catch(() => {})
				start = { ...(await this.request(provider, transport, 'code')), instead: 'no-browser' }
			}
			if (this.closed) {
				await transport.cancel(start.attemptId).catch(() => {})
				throw new ExpectedHostAnswer('Namzu is closing.')
			}
		}
		if (this.signOuts.get(provider) !== signOuts) {
			await transport.cancel(start.attemptId).catch(() => {})
			throw new ExpectedHostAnswer('Sign-in was cancelled.')
		}
		const attempt: Attempt = {
			provider,
			start,
			transport,
			status: { state: 'pending' },
			onReturn: options.onReturn,
		}
		this.attempts.set(start.attemptId, attempt)
		attempt.stopExpiry = this.scheduler.schedule(
			() => void this.end(attempt, { state: 'expired', reason: 'The sign-in expired. Try again.' }),
			Math.max(0, start.expiresAt - this.scheduler.now()),
		)
		this.poll(attempt)
		// The URL stays available to copy if the system browser could not be opened.
		if (!start.returns && start.expiresAt > this.scheduler.now()) {
			void open(start.url, start.attemptId).catch(() => {
				if (transport.browserRequired)
					return this.end(attempt, {
						state: 'failed',
						reason: 'Could not open your browser. Try again.',
					})
			})
		}
		return start
	}

	/**
	 * False only when the system refused to open the browser. A launch that never answers is not
	 * waited for: the link, the code and Cancel are what the person needs then.
	 */
	private async launch(
		open: (url: string, attemptId: string) => Promise<void>,
		start: SignInStart,
	): Promise<boolean> {
		let stop = () => {}
		const opening = async () => open(start.url, start.attemptId)
		const launched = await Promise.race([
			opening().then(
				() => true,
				() => false,
			),
			this.closing.then(() => true),
			new Promise<boolean>((resolve) => {
				stop = this.scheduler.schedule(() => resolve(true), BROWSER_LAUNCH_WAIT_MS)
			}),
		])
		stop()
		return launched
	}

	private async request(
		provider: string,
		transport: SignInTransport,
		way?: SignInWay,
	): Promise<SignInStart> {
		const reply = await (way ? transport.start(provider, way) : transport.start(provider))
		let start: SignInStart
		try {
			start = readStart(reply)
		} catch (error) {
			const id = (reply as Partial<SignInStart> | null)?.attemptId
			if (typeof id === 'string') await transport.cancel(id).catch(() => {})
			throw error
		}
		if (this.closed) {
			await transport.cancel(start.attemptId).catch(() => {})
			throw new ExpectedHostAnswer('Namzu is closing.')
		}
		return start
	}

	private owned(id: unknown): Attempt {
		const attempt = typeof id === 'string' ? this.attempts.get(id) : undefined
		if (!attempt) throw new ExpectedHostAnswer('This sign-in attempt is unavailable.')
		return attempt
	}

	/** A sign-in is starting, waits for the person or is being finished: closing now would end it. */
	get waiting(): boolean {
		return (
			this.starting.size > 0 ||
			[...this.attempts.values()].some((attempt) => attempt.status.state === 'pending')
		)
	}

	status(id: unknown): SignInStatus {
		return this.owned(id).status
	}

	async cancel(id: unknown): Promise<SignInStatus> {
		const attempt = this.owned(id)
		await this.end(attempt, { state: 'cancelled', reason: 'Sign-in was cancelled.' })
		return attempt.status
	}

	async complete(id: unknown, code: unknown): Promise<void> {
		const attempt = this.owned(id)
		if (
			!attempt.transport.complete ||
			attempt.status.state !== 'pending' ||
			attempt.settling ||
			attempt.start.kind !== 'url'
		)
			throw new ExpectedHostAnswer('This sign-in is no longer waiting for a code.')
		if (typeof code !== 'string' || !code.trim() || code.length > 8192)
			throw new ExpectedHostAnswer('Paste the code or address from the browser.')
		try {
			const status = readStatus(
				await attempt.transport.complete(attempt.start.attemptId, code.trim()),
			)
			if (status.state !== 'pending') await this.settle(attempt, status)
		} catch {
			throw new ExpectedHostAnswer(
				attempt.start.returns
					? 'That address does not belong to this sign-in. Paste the whole address from the browser.'
					: 'Could not send the sign-in code. Check the attempt or try again.',
			)
		}
	}

	private poll(attempt: Attempt): void {
		attempt.stopPoll = this.scheduler.schedule(async () => {
			try {
				const status = readStatus(await attempt.transport.status(attempt.start.attemptId))
				if (attempt.settling || attempt.status.state !== 'pending') return
				// A failure at the very end of the wait is the time running out, not the browser.
				const returned =
					status.state === 'connected' ||
					(status.state === 'pending' && status.finishing) ||
					(status.state === 'failed' && attempt.start.expiresAt - this.scheduler.now() > 5_000)
				if (returned && attempt.start.returns) {
					attempt.onReturn?.()
					attempt.onReturn = undefined
				}
				if (status.state === 'pending') {
					attempt.status = status
					this.poll(attempt)
				} else await this.settle(attempt, status)
			} catch {
				await this.end(attempt, {
					state: 'failed',
					reason: 'Lost contact with the sign-in service. Try again.',
				})
			}
		}, 1_000)
	}

	private stopTimers(attempt: Attempt): void {
		attempt.stopPoll?.()
		attempt.stopExpiry?.()
	}

	private async publish(attempt: Attempt, status: SignInStatus): Promise<void> {
		if (status.state === 'connected' && attempt.transport.refresh) {
			// The sign-in is stored; only the provider list is still being read.
			attempt.status = { state: 'pending', finishing: true }
			try {
				await attempt.transport.refresh()
			} catch {
				attempt.status = {
					state: 'failed',
					reason:
						'Sign-in succeeded, but the provider list could not refresh. Reopen Models to check it.',
				}
				return
			}
		}
		attempt.status = status
	}

	private settle(attempt: Attempt, status: SignInStatus): Promise<void> | undefined {
		if (attempt.settling || attempt.status.state !== 'pending') return attempt.settling
		this.stopTimers(attempt)
		attempt.settling = this.publish(attempt, status)
		return attempt.settling
	}

	private end(attempt: Attempt, fallback: SignInStatus): Promise<void> | undefined {
		if (attempt.settling || attempt.status.state !== 'pending') return attempt.settling
		this.stopTimers(attempt)
		attempt.settling = (async () => {
			let status: SignInStatus = fallback
			try {
				const reply = readStatus(await attempt.transport.cancel(attempt.start.attemptId))
				if (reply.state === 'connected' || reply.state === 'expired') status = reply
			} catch {
				// The host also enforces expiry if the connection has gone away.
			}
			await this.publish(attempt, status)
		})()
		return attempt.settling
	}

	async close(): Promise<void> {
		this.closed = true
		this.release()
		await Promise.allSettled([
			...this.starting.values(),
			...[...this.attempts.values()].map((attempt) => this.cancel(attempt.start.attemptId)),
		])
	}
}
