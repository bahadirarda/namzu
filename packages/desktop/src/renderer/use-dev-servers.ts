import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
	DevServerAddRefusal,
	DevServerCandidateView,
	DevServerView,
	DevServersView,
} from '../shared/dev-server-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import { type ServerRun, cardKey, ranOutcome } from './dev-server-model.js'
import { createFailingPoll } from './failing-poll.js'

/** A conversation's development servers, and what the person does with them. */
export interface DevServerControls {
	/** `loading` until first told; undefined where the conversation has none to show. */
	view: DevServersView | 'loading' | undefined
	/** `from` is the tab the person is on, so the answer is shown where they asked. */
	run: (name: string, from?: Omit<ServerRun, 'name'>) => void
	stop: (name: string) => void
	stopAll: () => void
	/** Starts again what was stopped because nobody was looking, for the person who is back. */
	wake?: (() => void) | undefined
	/** What the person last ran in this conversation. */
	ran: ServerRun | undefined
	/** Cards the person has put away, and failures already handed to the conversation. */
	putAway: (server: DevServerView) => boolean
	dismiss: (server: DevServerView) => void
	asked: (server: DevServerView) => boolean
	noteAsked: (server: DevServerView) => void
	/** The end of a server's output, colour codes and all. */
	output: (name: string) => Promise<string | undefined>
	/** The servers the project's files tell of; absent where none can be looked for. */
	detect?: (() => Promise<DevServerCandidateView[] | undefined>) | undefined
	/** Writes a found server into the project's file and runs it; why, where it was not written. */
	add?:
		| ((name: string, from?: Omit<ServerRun, 'name'>) => Promise<DevServerAddRefusal | undefined>)
		| undefined
}

/**
 * Reads the servers every two seconds while something on screen shows them. A server the person
 * runs has its page opened once it answers, unless it did not get that far.
 */
export function useDevServers(
	api: DesktopApi,
	/** Empty where the conversation can have none. */
	sessionId: string,
	wanted: boolean,
	openPage: (url: string, afresh?: boolean) => void,
	failed: (error: unknown) => void,
): DevServerControls {
	const [read, setRead] = useState<{ of: string; view: DevServersView | undefined; at: number }>()
	const reads = useRef(0)
	const refresh = useRef<() => Promise<void>>(async () => {})
	/** The server the person just ran, and the read its outcome is looked for after. */
	const awaited = useRef<(ServerRun & { of: string; after: number }) | undefined>(undefined)
	const [ran, setRan] = useState<ServerRun & { of: string }>()
	const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set<string>())
	const [handed, setHanded] = useState<ReadonlySet<string>>(new Set<string>())
	const callbacks = useRef({ openPage, failed })
	callbacks.current = { openPage, failed }
	const owner = useRef(sessionId)
	owner.current = sessionId

	useEffect(() => {
		if (!sessionId || !wanted || !api.devServers) return
		let current = true
		let pending: Promise<boolean> | undefined
		const once = (): Promise<boolean> => {
			pending ??= (async () => {
				const at = ++reads.current
				try {
					const view = await api.devServers?.(sessionId)
					if (current) setRead({ of: sessionId, view, at })
					return true
				} catch {
					return false
				} finally {
					pending = undefined
				}
			})()
			return pending
		}
		const poll = createFailingPoll({ baseMs: 2000, read: once })
		// A read begun before what was just done would still tell the old state.
		refresh.current = async () => {
			if (pending) await pending
			if (current && (await poll.run())) poll.schedule()
		}
		const back = () => {
			if (poll.stopped) poll.resume()
		}
		window.addEventListener('focus', back)
		poll.start()
		return () => {
			current = false
			window.removeEventListener('focus', back)
			poll.stop()
		}
	}, [api, sessionId, wanted])

	useEffect(() => {
		const run = awaited.current
		if (!run || !read?.view || read.of !== run.of || read.at <= run.after) return
		const outcome = ranOutcome(read.view, run.name)
		// Only now, so that no card is drawn from what was told before the server was run.
		setRan(!outcome.wait && outcome.page ? undefined : run)
		if (outcome.wait) return
		awaited.current = undefined
		if (outcome.page) callbacks.current.openPage(outcome.page, true)
	}, [read])

	const act = useCallback(async (of: string, action: () => Promise<unknown> | undefined) => {
		try {
			await action()
		} catch (error) {
			if (owner.current === of) callbacks.current.failed(error)
		}
		await refresh.current()
	}, [])

	const run = useCallback(
		(name: string, from?: Omit<ServerRun, 'name'>) => {
			setRan(undefined)
			void act(sessionId, async () => {
				awaited.current = undefined
				await api.devServerRun?.(sessionId, name)
				awaited.current = { of: sessionId, name, ...from, after: reads.current }
			})
		},
		[act, api, sessionId],
	)
	const stop = useCallback(
		(name: string) => void act(sessionId, () => api.devServerStop?.(sessionId, name)),
		[act, api, sessionId],
	)
	const wake = useCallback(
		() =>
			void act(sessionId, () => {
				const woken = api.devServerWake?.(sessionId)
				// The servers are on their way from the moment this is asked, so say so at once.
				void refresh.current()
				return woken
			}),
		[act, api, sessionId],
	)
	const view =
		!sessionId || !api.devServers ? undefined : read?.of === sessionId ? read.view : 'loading'
	const stopAll = useCallback(() => {
		if (typeof view !== 'object') return
		for (const server of view.servers) if (server.live) stop(server.name)
	}, [view, stop])

	const mark = (server: DevServerView) => `${sessionId}/${cardKey(server)}`
	const output = useCallback(
		async (name: string) => (await api.devServerLog?.(sessionId, name))?.text,
		[api, sessionId],
	)

	const detect = useMemo(
		() =>
			sessionId && api.devServerDetect ? async () => api.devServerDetect?.(sessionId) : undefined,
		[api, sessionId],
	)
	const add = useCallback(
		async (name: string, from?: Omit<ServerRun, 'name'>) => {
			const added = await api.devServerAdd?.(sessionId, name)
			if (!added?.ok) return added?.reason ?? 'write-failed'
			// Writing it down is one thing; starting it goes the way every start does.
			if (owner.current === sessionId) run(name, from)
			return undefined
		},
		[api, run, sessionId],
	)

	return {
		view,
		detect,
		add: api.devServerAdd ? add : undefined,
		run,
		stop,
		stopAll,
		wake: api.devServerWake ? wake : undefined,
		ran: ran?.of === sessionId ? ran : undefined,
		putAway: (server) => dismissed.has(mark(server)),
		dismiss: (server) => setDismissed((was) => new Set(was).add(mark(server))),
		asked: (server) => handed.has(mark(server)),
		noteAsked: (server) => setHanded((was) => new Set(was).add(mark(server))),
		output,
	}
}

/** The servers as the Browser pane works them: with their pages, and a request to set them up. */
export interface PaneServers extends DevServerControls {
	/** Shows a server's page in the pane. */
	open: (url: string) => void
	/** Asks in the conversation for the project's servers to be written down; absent where it cannot. */
	addServer?: (() => void) | undefined
	/** Asks in the conversation for this server to be started; absent where it cannot. */
	ask?: ((server: DevServerView) => void) | undefined
}

/** What "Add server" puts into the conversation. */
export const ADD_SERVER_PROMPT =
	"Find this project's development servers, write them to .namzu/launch.json, then start them."
