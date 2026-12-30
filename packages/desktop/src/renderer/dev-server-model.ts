/**
 * What the pane and the task lists make of a conversation's development servers. The engine's one
 * account (shared/dev-server-protocol.ts) is all they read.
 */
import type { BrowserTabView } from '../shared/browser-pane.js'
import type { DevServerView, DevServersView } from '../shared/dev-server-protocol.js'
import type { JobView } from '../shared/protocol.js'

/** This machine under any of its names. */
const HERE = new Set(['localhost', '127.0.0.1', '[::1]'])

function pageKey(address: string | undefined): string | undefined {
	if (!address) return undefined
	try {
		const url = new URL(address)
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
		const host = HERE.has(url.hostname) ? 'localhost' : url.hostname
		return `${url.protocol}//${host}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`
	} catch {
		return undefined
	}
}

/** Whether a page's address is one of the server's. */
export function onServer(address: string | undefined, url: string): boolean {
	const key = pageKey(address)
	return key !== undefined && key === pageKey(url)
}

/** A tab that already shows the server's page: one of the person's before one of Namzu's. */
export function serverTab(
	tabs: readonly BrowserTabView[],
	url: string,
): BrowserTabView | undefined {
	const showing = tabs.filter((tab) => onServer(tab.address, url))
	return showing.find((tab) => tab.owner === 'person') ?? showing[0]
}

/** Where the address of a server is written: `localhost:4173`. */
export function serverAddress(url: string): string {
	try {
		return new URL(url).host
	} catch {
		return url
	}
}

/**
 * It runs, or is on its way to: there is nothing to run. Only one that is `live` has a job to
 * stop; a start still waiting for its question has none yet.
 */
export const serverRuns = (server: DevServerView): boolean =>
	server.live === true || server.state === 'starting' || server.state === 'running'

/**
 * The one server the menu marks as the page being looked at: the running one at that address,
 * else the person's own there. Several entries may name one port.
 */
export function shownServer(
	servers: readonly DevServerView[],
	address: string | undefined,
): DevServerView | undefined {
	const here = servers.filter((server) => onServer(address, server.url))
	return here.find((server) => server.live) ?? here.find((server) => server.external)
}

export const stateWords = (server: DevServerView): string =>
	server.state === 'starting'
		? 'Starting'
		: server.state === 'running'
			? 'Running'
			: server.state === 'failed'
				? 'Failed to start'
				: 'Stopped'

/**
 * The commands "stop all" ends. A monitor or a workflow run is no command, and a development server
 * has its own menu: each keeps its own Stop. Until the servers are read a row may be one of them, so
 * none is offered. A command already stopping is neither counted nor asked again, unless its stop
 * was not confirmed.
 */
export const stoppableCommands = (
	running: readonly JobView[],
	view: DevServersView | 'loading' | undefined,
	stopping: ReadonlySet<string>,
): JobView[] =>
	view === 'loading'
		? []
		: running.filter(
				(job) =>
					job.kind === undefined && !job.server && (job.recoveryRequired || !stopping.has(job.id)),
			)

/** Stopping every server at once is offered where there are several and one of them runs. */
export const offersStopAll = (servers: readonly DevServerView[]): boolean =>
	servers.length > 1 && servers.some((server) => server.live)

/**
 * What became of a server the person just ran, as a later read tells it: nothing yet while it
 * starts, its page once it answers, and no page where it did not get that far.
 */
export function ranOutcome(
	view: DevServersView,
	name: string,
): { wait: true } | { wait: false; page?: string } {
	const server = view.servers.find((each) => each.name === name)
	if (server?.state === 'starting') return { wait: true }
	return { wait: false, ...(server?.state === 'running' ? { page: server.url } : {}) }
}

/** What stands in the page's place while a server is not there. */
export type ServerCardKind = 'starting' | 'failed' | 'declined' | 'refused' | 'stopped'
export interface ServerCard {
	kind: ServerCardKind
	server: DevServerView
}

/** What the person last ran from the pane, and where they were when they did. */
export interface ServerRun {
	name: string
	tab?: string | undefined
	address?: string | undefined
}

/** One attempt's one state: what is put away stays away until something else happens. */
export const cardKey = (server: DevServerView): string =>
	`${server.name}:${server.attempt}:${server.state}`

const kindOf = (server: DevServerView): ServerCardKind | undefined => {
	if (server.state === 'running') return undefined
	// One never run from here is only listed; one that ran and is gone says so.
	if (server.state === 'stopped') return server.ended ? 'stopped' : undefined
	return server.state
}

/**
 * The card the pane shows, if any: for what the person just ran while they have not gone
 * elsewhere, else for the server whose page the tab is on once that is gone or coming back, else,
 * where there is no page, for the last one that did not start.
 */
export function serverCard(
	view: DevServersView,
	tab: { id: string; address: string; loading?: boolean } | undefined,
	ran: ServerRun | undefined,
	putAway: (server: DevServerView) => boolean,
): ServerCard | undefined {
	/** Another server, or somebody else's program, answers where this one did. */
	const takenOver = (server: DevServerView): boolean =>
		server.busy === true ||
		view.servers.some((each) => each.state === 'running' && onServer(server.url, each.url))
	const card = (server: DevServerView | undefined): ServerCard | undefined => {
		const kind = server && kindOf(server)
		if (!server || !kind || putAway(server)) return undefined
		// "Stopped" says the page is gone, which is not so where another serves it now.
		return kind === 'stopped' && takenOver(server) ? undefined : { kind, server }
	}
	if (ran && ran.tab === tab?.id && ran.address === tab?.address) {
		const server = view.servers.find((each) => each.name === ran.name)
		// A start does not cover a page of something else; what came of it does.
		const beside =
			server?.state === 'starting' && tab?.address && !onServer(tab.address, server.url)
		// Once put away it answers nothing more: the page's own server may have a card by now.
		if (server && server.state !== 'running' && !beside && !putAway(server)) return card(server)
	}
	const newest = [...view.servers].sort((a, b) => b.attempt - a.attempt)
	if (tab?.address) {
		// A running server there is the page itself: nothing stands in for it.
		if (view.servers.some((each) => each.state === 'running' && onServer(tab.address, each.url)))
			return undefined
		const found = newest.find(
			(each) => (each.ended || each.state === 'starting') && onServer(tab.address, each.url),
		)
		// Nor over a page somebody else serves, whatever became of the one that was there.
		return found?.ended && found.busy ? undefined : card(found)
	}
	if (tab?.loading) return undefined
	for (const server of [
		...newest.filter((each) => each.state === 'starting'),
		...newest.filter(
			(each) => each.state === 'failed' || each.state === 'declined' || each.state === 'refused',
		),
	]) {
		const found = card(server)
		if (found) return found
	}
	return undefined
}

/** Whether a tab a card stood in for has its server again, so its page is to be loaded anew. */
export function serverBack(
	view: DevServersView,
	stoodIn: { tab: string; name: string } | undefined,
	tab: { id: string; address: string } | undefined,
): boolean {
	if (!stoodIn || stoodIn.tab !== tab?.id) return false
	const server = view.servers.find((each) => each.name === stoodIn.name)
	return server?.state === 'running' && onServer(tab.address, server.url)
}

const CONFIG = '.namzu/launch.json'

/** The one plain cause of a start that failed, where one is known. */
export function failureSentence({ failure, port }: DevServerView): string | undefined {
	switch (failure?.cause) {
		case 'command_not_found':
			return `The command that starts this server was not found. Install it, or correct the command in ${CONFIG}.`
		case 'folder_missing':
			return `The folder this server starts in is not there. Check “cwd” in ${CONFIG}.`
		case 'permission_denied':
			return 'The command that starts this server may not be run. Check its permissions and those of the project folder.'
		case 'port_reserved':
			return `Your computer keeps port ${failure.port ?? port} for itself. Change the port in ${CONFIG}, and in the start script if it sets one.`
		case 'untrusted':
			return 'This folder is not trusted yet. Trust it, then try again.'
		case 'port_held':
			return failure.heldByServer
				? `Port ${failure.port ?? port} is in use by ${failure.holder ?? 'another server'}. Stop that server, then try again.`
				: `Port ${failure.port ?? port} is in use by another program. Stop it, or change the port in ${CONFIG}.`
		case 'exited':
			// With output, its telling line is the cause.
			return failure.line
				? undefined
				: `It ended${failure.exit ? ` with ${failure.exit}` : ''} before it answered, and printed nothing.`
		default:
			return undefined
	}
}

/** The line shown under the cause, to be copied: only where the cause alone does not say it. */
export function failureLine({ failure }: DevServerView): string | undefined {
	if (failure?.cause === 'exited') return failure.line
	if (failure?.cause === 'not_started') return failure.message
	if (failure?.cause === 'port_held' && !failure.heldByServer) return failure.holder
	return undefined
}

/** What is sent for the conversation to start a server itself. */
export const startPrompt = (name: string): string =>
	`Start the development server “${name}” from ${CONFIG}.`

/** The server whose log the pane shows: the page's own, else the newest that has one. */
export function loggedServer(
	view: DevServersView,
	address: string | undefined,
): DevServerView | undefined {
	const logged = view.servers.filter((each) => each.log).sort((a, b) => b.attempt - a.attempt)
	return logged.find((each) => onServer(address, each.url)) ?? logged[0]
}

/**
 * How a line of output is tinted. A watcher's all-clear names what it has none of, so a count of
 * nothing does not make a line an error.
 */
export function lineTone(line: string): 'error' | 'warning' | undefined {
	const said = line.slice(0, 200).replace(/\b(?:0|no) (?:errors?|warnings?|failures?)\b/giu, '')
	if (/error|err!|fatal|fail/iu.test(said)) return 'error'
	if (/warn/iu.test(said)) return 'warning'
	return undefined
}

/** How many lines of a server's output the log draws: the last ones. */
export const LOG_LINES = 1000

/** The end of the output, no more than `count` lines of it. */
export function lastLines(text: string, count = LOG_LINES): string {
	let at = text.endsWith('\n') ? text.length - 1 : text.length
	for (let line = 0; line < count; line += 1) {
		at = at > 0 ? text.lastIndexOf('\n', at - 1) : -1
		if (at < 0) return text
	}
	return text.slice(at + 1)
}

/**
 * What the log shows once there is newer output: the newer one while its end is followed, and also
 * where it only adds below. A reader further up keeps their lines where the oldest have gone.
 */
export const logShown = (shown: string, newest: string, following: boolean): string =>
	following || newest.startsWith(shown) ? newest : shown

export const LOG_HEIGHT = 200
export const LOG_MIN = 80
const LOG_SHARE = 0.6

/** How high the log may be in a pane of this height. */
export const logMost = (pane: number): number => Math.max(LOG_MIN, Math.floor(pane * LOG_SHARE))
export const logHeight = (wanted: number, pane: number): number =>
	Math.min(logMost(pane), Math.max(LOG_MIN, Math.round(wanted)))

/** The task list's rows, with the ones that are development servers marked as such. */
export function withServers(
	jobs: readonly JobView[],
	view: DevServersView | undefined,
): readonly JobView[] {
	if (!view || view.jobs.length === 0) return jobs
	return jobs.map((job) => {
		const server = view.jobs.find((each) => each.jobId === job.id)
		if (!server) return job
		const now = view.servers.find((each) => each.jobId === job.id)
		return {
			...job,
			server: {
				name: server.name,
				url: server.url,
				...(now?.state === 'starting' ? { starting: true as const } : {}),
				...(now?.state === 'failed' && now.live ? { failed: true as const } : {}),
			},
		}
	})
}
