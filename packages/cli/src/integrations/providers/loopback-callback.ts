/**
 * The listener a browser sign-in returns to, and the wait around it.
 *
 * It listens on 127.0.0.1 only, for one `GET` path, and takes an answer only
 * with the `state` this attempt sent. Anything else is refused without ending
 * the wait, so another page or program cannot spend the attempt. The same
 * sign-in can always be finished by pasting instead: the browser may be on
 * another machine, or the port may be taken.
 */

import { timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'

// Not imported at the top: the terminal app reads this file on every start, and an import of
// `node:http` loads Node's HTTP client.
const requireBuiltin = createRequire(import.meta.url)

/** How long a browser sign-in waits in all. */
export const SIGN_IN_WAIT_MS = 10 * 60_000

const MAX_CALLBACK_URL_LENGTH = 8_192
/** Shorter than any code these services hand out. */
const MIN_BARE_CODE_LENGTH = 16

export type CallbackAnswer =
	| { readonly kind: 'code'; readonly code: string }
	| { readonly kind: 'ended'; readonly reason: string }

export interface LoopbackCallback {
	readonly port: number
	/** Settles once: the code, or why no code will come. */
	readonly answer: Promise<CallbackAnswer>
	/** Stop listening and drop every connection. Safe to call twice. */
	close(): void
}

export interface LoopbackCallbackOptions {
	/** Tried in order; `0` is any free port. */
	readonly ports: readonly number[]
	readonly path: string
	readonly state: string
	/** `GET` on this path ends the wait, so another program's login can take the port. */
	readonly cancelPath?: string
	readonly signal: AbortSignal
	readonly timeoutMs?: number
	/** Where the page in the browser sends the person; the terminal unless the app says otherwise. */
	readonly returnTo?: SignInSurface
}

/** The surface that started a browser sign-in and is waiting for it. */
export type SignInSurface = 'terminal' | 'app'

/** A login over SSH: a browser on the person's machine cannot reach a listener here. */
export function isRemoteShell(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY)
}

/**
 * Whether a browser here can come back to a listener: not over SSH, and not on a Linux with no
 * display, where `xdg-open` starts and opens nothing. WSL uses the Windows browser.
 */
export function browserReturnsHere(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): boolean {
	if (isRemoteShell(env)) return false
	if (platform !== 'linux' || env.WSL_DISTRO_NAME || env.WSL_INTEROP) return true
	return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

/** Compare two opaque values in constant time. */
export function sameState(a: string, b: string): boolean {
	const left = Buffer.from(a, 'utf8')
	const right = Buffer.from(b, 'utf8')
	return left.length === right.length && timingSafeEqual(left, right)
}

function page(response: ServerResponse, status: number, text: string): void {
	response.writeHead(status, {
		'content-type': 'text/plain; charset=utf-8',
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff',
		connection: 'close',
	})
	response.end(`${text}\n`)
}

/** `null` when none of the ports could be listened on: the sign-in is finished by pasting. */
export async function listenForCallback(
	options: LoopbackCallbackOptions,
): Promise<LoopbackCallback | null> {
	options.signal.throwIfAborted()
	const home = options.returnTo === 'app' ? 'Namzu' : 'the terminal'
	let settle: (answer: CallbackAnswer) => void = () => {}
	const answer = new Promise<CallbackAnswer>((resolve) => {
		settle = resolve
	})
	let port = 0
	let done = false
	// biome-ignore lint/style/useConst: `stop` reads it, and can run before it is set.
	let timer: NodeJS.Timeout | undefined

	const handle = (request: IncomingMessage, response: ServerResponse): void => {
		const host = request.headers.host
		if (
			done ||
			request.socket.remoteAddress !== '127.0.0.1' ||
			(host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) ||
			!request.url ||
			request.url.length > MAX_CALLBACK_URL_LENGTH
		) {
			page(response, 400, 'This is not the Namzu sign-in callback.')
			return
		}
		if (request.method !== 'GET') {
			page(response, 405, 'This is not the Namzu sign-in callback.')
			return
		}
		let url: URL
		try {
			url = new URL(request.url, `http://127.0.0.1:${port}`)
		} catch {
			page(response, 400, 'This is not the Namzu sign-in callback.')
			return
		}
		// A browser says where a request came from; another sign-in program does not.
		if (
			options.cancelPath !== undefined &&
			url.pathname === options.cancelPath &&
			request.headers['sec-fetch-site'] === undefined
		) {
			finish(
				{ kind: 'ended', reason: 'Another program started its own sign-in on this port.' },
				response,
				'This sign-in was cancelled.',
			)
			return
		}
		if (url.pathname !== options.path) {
			page(response, 404, 'This is not the Namzu sign-in callback.')
			return
		}
		const states = url.searchParams.getAll('state')
		if (states.length !== 1 || !sameState(states[0] ?? '', options.state)) {
			page(response, 400, 'This answer does not belong to the sign-in Namzu is waiting for.')
			return
		}
		const errorCode = url.searchParams.get('error')
		if (errorCode !== null) {
			// The short error code only, never the server's own description.
			const cause = /^[a-z_]{1,40}$/.test(errorCode) ? errorCode : 'unknown error'
			finish(
				{
					kind: 'ended',
					reason:
						cause === 'access_denied'
							? 'The sign-in was declined in the browser. Nothing was stored.'
							: `The sign-in page reported a problem (${cause}). Nothing was stored.`,
				},
				response,
				`The sign-in did not complete. Return to ${home}.`,
			)
			return
		}
		const codes = url.searchParams.getAll('code')
		if (codes.length !== 1 || !codes[0]) {
			page(response, 400, 'This answer carries no sign-in code.')
			return
		}
		finish(
			{ kind: 'code', code: codes[0] },
			response,
			`Namzu received the sign-in. Return to ${home}.`,
		)
	}

	const { createServer } = requireBuiltin('node:http') as typeof import('node:http')
	const server = createServer(handle)

	const stop = (): void => {
		if (timer) clearTimeout(timer)
		options.signal.removeEventListener('abort', onAbort)
		if (server.listening) server.close()
	}
	const close = (): void => {
		done = true
		stop()
		server.closeAllConnections()
		settle({ kind: 'ended', reason: 'The sign-in was cancelled. Nothing was stored.' })
	}
	const onAbort = (): void => close()

	function finish(value: CallbackAnswer, response?: ServerResponse, text?: string): void {
		if (done) return
		done = true
		stop()
		settle(value)
		if (!response || !text) {
			server.closeAllConnections()
			return
		}
		// Dropped only after the page has left, so the browser does not show a failed load.
		response.once('close', () => server.closeAllConnections())
		page(response, 200, text)
	}

	for (const candidate of options.ports) {
		options.signal.throwIfAborted()
		server.listen(candidate, '127.0.0.1')
		try {
			await once(server, 'listening')
		} catch {
			continue
		}
		const address = server.address()
		if (address && typeof address !== 'string') port = address.port
		break
	}
	if (port === 0) return null
	if (options.signal.aborted) {
		close()
		options.signal.throwIfAborted()
	}
	options.signal.addEventListener('abort', onAbort, { once: true })
	timer = setTimeout(
		() =>
			finish({
				kind: 'ended',
				reason: 'Timed out waiting for the browser. Nothing was stored.',
			}),
		options.timeoutMs ?? SIGN_IN_WAIT_MS,
	)
	return { port, answer, close }
}

export interface BrowserAttempt<Outcome> {
	/** False when no port was free: only a paste can finish this attempt. */
	readonly listening: boolean
	/** Resolves when a code has arrived and is being exchanged; never if none does. */
	readonly received: Promise<void>
	/** How the attempt ended, from the browser, a paste, the time limit or a cancel. */
	readonly completion: Promise<Outcome>
	/** Finish from a pasted address or code. False when it cannot belong to this attempt. */
	submit(input: string): boolean
}

/**
 * The callback and the paste field, open together. The first code wins and is
 * exchanged once; the listener is closed as soon as either has one.
 */
export function browserAttempt<Outcome>(options: {
	readonly listener: LoopbackCallback | null
	readonly state: string
	readonly signal: AbortSignal
	readonly parse: (input: string) => { code?: string; state?: string }
	/** Must resolve: a failure is an outcome too. */
	readonly exchange: (code: string) => Promise<Outcome>
	readonly failed: (reason: string) => Outcome
}): BrowserAttempt<Outcome> {
	const { listener, signal } = options
	let taken = false
	let resolve: (outcome: Outcome | Promise<Outcome>) => void = () => {}
	const completion = new Promise<Outcome>((done) => {
		resolve = done
	})
	let gotCode: () => void = () => {}
	const received = new Promise<void>((done) => {
		gotCode = done
	})
	const settle = (outcome: () => Outcome | Promise<Outcome>): void => {
		if (taken) return
		taken = true
		signal.removeEventListener('abort', onAbort)
		resolve(outcome())
		listener?.close()
	}
	const onAbort = (): void =>
		settle(() => options.failed('The sign-in was cancelled. Nothing was stored.'))
	if (signal.aborted) onAbort()
	else signal.addEventListener('abort', onAbort, { once: true })
	void listener?.answer.then((answer) => {
		// The listener closes itself on an answer; a paste that won already closed it.
		if (taken) return
		taken = true
		signal.removeEventListener('abort', onAbort)
		if (answer.kind === 'code') gotCode()
		resolve(answer.kind === 'code' ? options.exchange(answer.code) : options.failed(answer.reason))
	})
	return {
		listening: listener !== null,
		received,
		completion,
		submit: (input) => {
			const parsed = options.parse(input)
			if (!parsed.code) return false
			// A stray word is not a code, and trying it would end the attempt.
			if (parsed.state === undefined && parsed.code.length < MIN_BARE_CODE_LENGTH) return false
			if (parsed.state !== undefined && !sameState(parsed.state, options.state)) return false
			const code = parsed.code
			if (!taken) gotCode()
			settle(() => options.exchange(code))
			return true
		},
	}
}
