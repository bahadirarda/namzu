/**
 * A conversation's development servers as the engine tells them: the one account the Browser pane's
 * menu, its cards, the server's log and the task list's rows all read.
 */

const STATES = ['stopped', 'starting', 'running', 'failed', 'declined', 'refused'] as const
const CAUSES = [
	'command_not_found',
	'folder_missing',
	'permission_denied',
	'port_held',
	'port_reserved',
	'untrusted',
	'exited',
	'not_started',
] as const

export type DevServerState = (typeof STATES)[number]
export type DevServerCause = (typeof CAUSES)[number]

export interface DevServerFailureView {
	cause: DevServerCause
	port?: number
	/** Who has the port, in words. */
	holder?: string
	/** The holder is a server Namzu runs. */
	heldByServer?: true
	/** The port is another conversation's server. */
	heldElsewhere?: true
	folder?: string
	/** `exit code 1`, `SIGSEGV`. */
	exit?: string
	/** What was answered when the command was not started. */
	message?: string
	/** The line of the output that most likely says why. */
	line?: string
}

export interface DevServerView {
	name: string
	port: number
	url: string
	state: DevServerState
	/** Which attempt the state is of. */
	attempt: number
	/** Its job is running, so it can be stopped. */
	live?: true
	jobId?: string
	/** The person's own server: neither started nor stopped here. */
	external?: true
	ended?: true
	/**
	 * Namzu stopped it because nobody had looked at its conversation: it is started again when the
	 * person is back at its page. The application's own mark; no engine sends it.
	 */
	rested?: true
	failure?: DevServerFailureView
	/** There is output to show. */
	log?: true
	/** It does not run, yet something answers on its port: that page is not this server's. */
	busy?: true
}

export interface DevServersView {
	servers: DevServerView[]
	/** The jobs that are or were servers. */
	jobs: { jobId: string; name: string; url: string }[]
}

/** A server the project's own files tell of, not written into its server file yet. */
export interface DevServerCandidateView {
	name: string
	/** The command line, as it is run. */
	command: string
	/** A guess, by the kind of project. */
	port: number
	/** The build tool's name, where the files say it. */
	framework?: string
}

const ADD_REFUSALS = ['name-exists', 'refused', 'write-failed'] as const

/** Why a found server was not written into the project's server file. */
export type DevServerAddRefusal = (typeof ADD_REFUSALS)[number]

export type DevServerAddView = { ok: true } | { ok: false; reason: DevServerAddRefusal }

export interface DevServerOutputView {
	name: string
	url: string
	port: number
	running: boolean
	/** The end of the output, colour codes and all. */
	text: string
}

const record = (value: unknown): Record<string, unknown> | undefined =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined
const words = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value !== '' ? value.slice(0, max) : undefined
const port = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536
		? value
		: undefined
/** A page's address: the pane opens nothing else. */
const page = (value: unknown): string | undefined =>
	typeof value === 'string' && value.length <= 2000 && /^https?:\/\//iu.test(value)
		? value
		: undefined

function readFailure(value: unknown): DevServerFailureView | undefined {
	const found = record(value)
	const cause = CAUSES.find((each) => each === found?.cause)
	if (!found || !cause) return undefined
	const failure: DevServerFailureView = { cause }
	const at = port(found.port)
	if (at !== undefined) failure.port = at
	for (const key of ['holder', 'folder', 'exit', 'message', 'line'] as const) {
		const text = words(found[key], 4000)
		if (text !== undefined) failure[key] = text
	}
	if (found.heldByServer === true) failure.heldByServer = true
	if (found.heldElsewhere === true) failure.heldElsewhere = true
	return failure
}

function readServer(value: unknown): DevServerView | undefined {
	const found = record(value)
	const name = words(found?.name, 200)
	const at = port(found?.port)
	const url = page(found?.url)
	const state = STATES.find((each) => each === found?.state)
	if (!found || !name || at === undefined || !url || !state) return undefined
	const server: DevServerView = {
		name,
		port: at,
		url,
		state,
		attempt: typeof found.attempt === 'number' ? found.attempt : 0,
	}
	for (const key of ['live', 'external', 'ended', 'log', 'busy'] as const)
		if (found[key] === true) server[key] = true
	const jobId = words(found.jobId, 400)
	if (jobId) server.jobId = jobId
	const failure = readFailure(found.failure)
	if (failure) server.failure = failure
	return server
}

/** Null where the conversation can run none, and for an answer that is no list of servers. */
export function readDevServers(value: unknown): DevServersView | null {
	const found = record(value)
	if (!found || !Array.isArray(found.servers) || !Array.isArray(found.jobs)) return null
	return {
		servers: found.servers.slice(0, 100).flatMap((each) => readServer(each) ?? []),
		jobs: found.jobs.slice(0, 100).flatMap((each) => {
			const job = record(each)
			const jobId = words(job?.jobId, 400)
			const name = words(job?.name, 200)
			const url = page(job?.url)
			return jobId && name && url ? [{ jobId, name, url }] : []
		}),
	}
}

export function readDevServerOutput(value: unknown): DevServerOutputView | null {
	const found = record(value)
	const name = words(found?.name, 200)
	const at = port(found?.port)
	const url = page(found?.url)
	if (!found || !name || at === undefined || !url || typeof found.text !== 'string') return null
	return {
		name,
		port: at,
		url,
		running: found.running === true,
		text: found.text.slice(-200_000),
	}
}

/** Null where the conversation can look for none, and for an answer that is no list. */
export function readDevServerCandidates(value: unknown): DevServerCandidateView[] | null {
	const found = record(value)
	if (!found || !Array.isArray(found.candidates)) return null
	return found.candidates.slice(0, 20).flatMap((each) => {
		const candidate = record(each)
		const name = words(candidate?.name, 200)
		const command = words(candidate?.command, 2000)
		const at = port(candidate?.port)
		const framework = words(candidate?.framework, 100)
		return name && command && at !== undefined
			? [{ name, command, port: at, ...(framework ? { framework } : {}) }]
			: []
	})
}

/** A server the engine stopped because nobody was looking, as it can be started again. */
export interface DevServerRestedView {
	name: string
	port: number
	digest: string
	/** The person said yes to its line when it started: handed back when it is started again. */
	approved?: true
}

export function readDevServersRested(value: unknown): DevServerRestedView[] {
	const found = record(value)
	if (!found || !Array.isArray(found.servers)) return []
	return found.servers.slice(0, 100).flatMap((each) => {
		const server = record(each)
		const name = words(server?.name, 200)
		const digest = words(server?.digest, 128)
		const at = port(server?.port)
		return name && digest && at !== undefined
			? [{ name, port: at, digest, ...(server?.approved === true ? { approved: true } : {}) }]
			: []
	})
}

/** Anything but a plain yes is a save that did not happen. */
export function readDevServerAdd(value: unknown): DevServerAddView {
	const found = record(value)
	if (found?.ok === true) return { ok: true }
	return {
		ok: false,
		reason: ADD_REFUSALS.find((each) => each === found?.reason) ?? 'write-failed',
	}
}
