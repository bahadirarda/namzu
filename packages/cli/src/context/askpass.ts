/**
 * A command that wants a password gets it from the person, in a box that hides what they type.
 *
 * SSH, Git and `sudo` each run a helper program to ask when they have no terminal
 * (`SSH_ASKPASS`, `SUDO_ASKPASS`; Git falls back to the first). The helper written here asks this
 * process over a private socket, and this process asks the person. The answer goes back to the
 * program that asked and nowhere else: it is not kept, not logged, and never part of the
 * conversation.
 *
 * The helper answers only a program that is one of those. A command that ran it by hand would have
 * the secret printed into its own output, which the model reads, so anything else is refused
 * without asking.
 *
 * Nothing is offered where nobody can answer, over the person's own helper, or on Windows.
 */
import { execFile } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { type Server, type Socket, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'

export interface SecretRequest {
	/** What the program asks, in its own words. */
	readonly prompt: string
	/** The program that asks. */
	readonly program: string
	/** Its command line. */
	readonly command: string
}

/** Resolves with what the person typed, or nothing when they declined or nobody can answer. */
export type AskSecret = (request: SecretRequest, signal: AbortSignal) => Promise<string | undefined>

export interface Askpass {
	/** The variables a command needs to reach the helper. */
	readonly env: Readonly<Record<string, string>>
	close(): Promise<void>
}

/**
 * The programs that may ask. `ssh-keygen` signs commits; Git asks for a password from its HTTP
 * helpers. Plain `git` is not among them: the only way it starts the helper is a command the
 * caller wrote (`git -c alias.x=!…`), which would print the answer.
 */
const ASKERS = new Set([
	'ssh',
	'ssh-add',
	'ssh-keygen',
	'scp',
	'sftp',
	'sudo',
	'git-lfs',
	'git-remote-http',
	'git-remote-https',
])

const MAX_REQUEST = 16 * 1024
const MAX_SHOWN = 500
/** A socket's path is short on every system that has them. */
const MAX_SOCKET_PATH = 100

const run = promisify(execFile)

/** Who a process is, by the name the system keeps for its program, and what it was started with. */
export async function processNamed(
	pid: number,
): Promise<{ program: string; command: string } | undefined> {
	try {
		const field = async (name: string) =>
			(await run('ps', ['-o', `${name}=`, '-p', String(pid)])).stdout.trim()
		const [program, command] = [basename(await field('ucomm')), await field('args')]
		return program ? { program, command } : undefined
	} catch {
		return undefined
	}
}

/**
 * Whether a process may be handed a secret. A command line that names the helper is one that runs
 * it itself (`ssh -o ProxyCommand=…`), so the answer would not stay with the program that asked.
 */
export function mayAsk(program: string, command: string): boolean {
	return ASKERS.has(program) && !/SSH_ASKPASS|SUDO_ASKPASS|namzu-ask-/.test(command)
}

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

function helperSource(socket: string, token: string): string {
	return `import { connect } from 'node:net'
// ssh only wants a notice shown (a key to touch); there is nothing to type.
if (process.env.SSH_ASKPASS_PROMPT === 'none') process.exit(0)
const socket = connect(${JSON.stringify(socket)})
let reply = ''
socket.setEncoding('utf8')
socket.on('connect', () => {
	socket.write(JSON.stringify({ token: ${JSON.stringify(token)}, prompt: process.argv[2] ?? '', pid: process.ppid }) + '\\n')
})
socket.on('data', (chunk) => { reply += chunk })
socket.on('error', () => process.exit(1))
socket.on('end', () => {
	let answer
	try { answer = JSON.parse(reply).answer } catch {}
	if (typeof answer !== 'string') process.exit(1)
	process.stdout.write(answer + '\\n', () => process.exit(0))
})
`
}

export async function openAskpass(options: {
	/** Who can be asked now; nothing means nobody. */
	readonly ask: () => AskSecret | undefined
	/** The person's own environment: a helper it names is kept. */
	readonly env?: NodeJS.ProcessEnv
	readonly platform?: NodeJS.Platform
	readonly identify?: typeof processNamed
}): Promise<Askpass | undefined> {
	const env = options.env ?? process.env
	const platform = options.platform ?? process.platform
	const ssh = !env.SSH_ASKPASS
	const sudo = !env.SUDO_ASKPASS
	if (platform === 'win32' || (!ssh && !sudo)) return undefined
	const identify = options.identify ?? processNamed

	let dir = await mkdtemp(join(tmpdir(), 'namzu-ask-'))
	if (join(dir, 's').length > MAX_SOCKET_PATH) {
		await rm(dir, { recursive: true, force: true })
		dir = await mkdtemp('/tmp/namzu-ask-')
	}
	const socketPath = join(dir, 's')
	const token = randomBytes(24).toString('hex')
	const helper = join(dir, 'askpass.mjs')
	const script = join(dir, 'askpass')
	await writeFile(helper, helperSource(socketPath, token), { mode: 0o600 })
	// The runtime may be an application's own binary, which runs a script only when told to.
	await writeFile(
		script,
		`#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quoted(process.execPath)} ${quoted(helper)} "$@"\n`,
		{ mode: 0o700 },
	)
	await chmod(dir, 0o700)

	const open = new Set<Socket>()
	/** One box at a time: the next program waits for this one's answer. */
	let turn: Promise<unknown> = Promise.resolve()

	const answer = async (line: string, signal: AbortSignal): Promise<string | undefined> => {
		const asked = JSON.parse(line) as { token?: unknown; prompt?: unknown; pid?: unknown }
		if (
			typeof asked.token !== 'string' ||
			asked.token.length !== token.length ||
			!timingSafeEqual(Buffer.from(asked.token), Buffer.from(token)) ||
			typeof asked.prompt !== 'string' ||
			!Number.isSafeInteger(asked.pid)
		)
			return undefined
		const asker = await identify(asked.pid as number)
		if (!asker || !mayAsk(asker.program, asker.command)) return undefined
		const request: SecretRequest = {
			prompt: asked.prompt.slice(0, MAX_SHOWN),
			program: asker.program,
			command: asker.command.slice(0, MAX_SHOWN),
		}
		const mine = turn.then(() => (signal.aborted ? undefined : options.ask()?.(request, signal)))
		turn = mine.catch(() => undefined)
		return mine
	}

	const server: Server = createServer((socket) => {
		open.add(socket)
		const gone = new AbortController()
		let line = ''
		let taken = false
		socket.setEncoding('utf8')
		socket.on('error', () => gone.abort())
		// The program that asked was stopped: its box comes down.
		socket.on('close', () => {
			open.delete(socket)
			gone.abort()
		})
		socket.on('data', (chunk: string) => {
			if (taken) return
			line += chunk
			const end = line.indexOf('\n')
			if (end === -1) {
				if (line.length > MAX_REQUEST) socket.destroy()
				return
			}
			taken = true
			void answer(line.slice(0, end), gone.signal)
				.catch(() => undefined)
				.then((value) => {
					if (!socket.destroyed)
						socket.end(JSON.stringify(value === undefined ? {} : { answer: value }))
				})
		})
	})
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject)
		server.listen(socketPath, () => resolve())
	})
	server.unref()

	return {
		env: {
			// A person who said when ssh may use a helper is left to it.
			...(ssh
				? { SSH_ASKPASS: script, SSH_ASKPASS_REQUIRE: env.SSH_ASKPASS_REQUIRE ?? 'force' }
				: {}),
			...(sudo ? { SUDO_ASKPASS: script } : {}),
		},
		async close() {
			for (const socket of open) socket.destroy()
			await new Promise<void>((resolve) => server.close(() => resolve()))
			await rm(dir, { recursive: true, force: true })
		},
	}
}

/** Both sets of variables at once; a name a hook set for this session's commands is kept. */
export function withAskpass(
	live: Record<string, string> | undefined,
	added: Readonly<Record<string, string>>,
): Record<string, string> {
	const target: Record<string, string> = live ?? {}
	const own = (key: string | symbol): key is string =>
		typeof key === 'string' && Object.hasOwn(added, key) && !Object.hasOwn(target, key)
	return new Proxy(target, {
		get: (from, key) => (own(key) ? added[key] : Reflect.get(from, key)),
		ownKeys: (from) => [...new Set([...Reflect.ownKeys(from), ...Object.keys(added)])],
		getOwnPropertyDescriptor: (from, key) =>
			own(key)
				? { configurable: true, enumerable: true, writable: true, value: added[key] }
				: Reflect.getOwnPropertyDescriptor(from, key),
	})
}
