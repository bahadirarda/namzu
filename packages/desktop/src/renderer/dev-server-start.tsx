import { useEffect, useRef, useState } from 'react'
import type {
	DevServerAddRefusal,
	DevServerCandidateView,
	DevServerView,
} from '../shared/dev-server-protocol.js'
import { serverRuns } from './dev-server-model.js'
import {
	ArrowLeftIcon,
	GlobeIcon,
	LoaderCircleIcon,
	PlayIcon,
	ServerIcon,
	SquareIcon,
} from './icons.js'
import { Button } from './ui/button.js'
import type { PaneServers } from './use-dev-servers.js'
import './dev-servers.css'

const CONFIG = '.namzu/launch.json'
/** How many servers stand in the list before "See all". */
const LISTED = 5

/** The tab a run is asked from, so its outcome is shown there. */
export interface StartFrom {
	tab: string | undefined
	address: string | undefined
}

export function addRefusalSentence(reason: DevServerAddRefusal): string {
	switch (reason) {
		case 'name-exists':
			return `A server with this name is already in ${CONFIG}.`
		case 'refused':
			return `${CONFIG} cannot be changed from here. It has to be a plain file inside this project, not a link, and not very large. Fix it, then select Run again.`
		case 'write-failed':
			return 'The server could not be saved. Try again.'
	}
}

/**
 * The pane's start page, with no page open: the project's servers to run and stop, or, where none
 * is written down, what its files tell of.
 */
export function DevServerStart({
	servers,
	list,
	from,
}: {
	servers: PaneServers
	list: readonly DevServerView[]
	from: StartFrom
}) {
	return list.length > 0 ? (
		<ServerList servers={servers} list={list} from={from} />
	) : (
		<FindServer servers={servers} from={from} />
	)
}

function ServerList({
	servers,
	list,
	from,
}: {
	servers: PaneServers
	list: readonly DevServerView[]
	from: StartFrom
}) {
	const [all, setAll] = useState(false)
	// A server that runs is never folded away.
	const folded = !all && list.length > LISTED && !list.slice(LISTED).some(serverRuns)
	const shown = folded ? list.slice(0, LISTED) : list
	return (
		<div className="browser-empty dev-server-start" data-dev-server-start="list">
			<div className="dev-server-list-box">
				<ul className="dev-server-list">
					{shown.map((server) => (
						<ListedServer key={server.name} servers={servers} server={server} from={from} />
					))}
				</ul>
				{folded && (
					<Button type="button" size="xs" variant="ghost-muted" onClick={() => setAll(true)}>
						See all
					</Button>
				)}
			</div>
			<p>
				{list.some((server) => server.state === 'running')
					? 'Open a server to see your app here, or type an address above.'
					: 'Run a server to see your app here, or type an address above.'}
			</p>
			<p>This list is in {CONFIG}.</p>
		</div>
	)
}

function ListedServer({
	servers,
	server,
	from,
}: {
	servers: PaneServers
	server: DevServerView
	from: StartFrom
}) {
	const runs = serverRuns(server)
	const starting = server.state === 'starting'
	const opens = server.external || (runs && !starting)
	const words = (
		<>
			{starting ? (
				<LoaderCircleIcon className="task-spinner size-4" aria-hidden="true" />
			) : (
				<ServerIcon className="size-4" aria-hidden="true" />
			)}
			<span className="dev-server-item-name">{server.name}</span>
			<span className="dev-server-item-detail">{starting ? 'Starting…' : `:${server.port}`}</span>
		</>
	)
	return (
		<li className="dev-server-item" data-server={server.name} data-state={server.state}>
			{opens ? (
				<button
					type="button"
					className="dev-server-item-open"
					aria-label={`Open ${server.name}`}
					onClick={() => servers.open(server.url)}
				>
					{words}
				</button>
			) : (
				<span className="dev-server-item-words">{words}</span>
			)}
			{!server.external && (server.live || !runs) && (
				<Button
					type="button"
					size="icon-sm"
					variant={runs ? 'ghost-destructive' : 'ghost-muted'}
					aria-label={`${runs ? 'Stop' : 'Run'} ${server.name}`}
					title={`${runs ? 'Stop' : 'Run'} ${server.name}`}
					onClick={() => (runs ? servers.stop(server.name) : servers.run(server.name, from))}
				>
					{runs ? <SquareIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
				</Button>
			)}
		</li>
	)
}

type Looked =
	/** Nothing to say: not looked yet, nothing found on arrival, or put away. */
	| { kind: 'offer' }
	| { kind: 'found'; candidates: readonly DevServerCandidateView[] }
	| { kind: 'none' }
	| { kind: 'failed' }

/**
 * Looks at the project's files once on arrival, which runs nothing and asks no model, and again
 * when asked to. Only the second says that nothing was found.
 */
function FindServer({ servers, from }: { servers: PaneServers; from: StartFrom }) {
	const { detect, add, addServer } = servers
	const [looked, setLooked] = useState<Looked>({ kind: 'offer' })
	const [pending, setPending] = useState<string>()
	const [refusal, setRefusal] = useState<DevServerAddRefusal>()
	const look = useRef(0)

	const find = async (asked: boolean) => {
		if (!detect) return
		const at = ++look.current
		setRefusal(undefined)
		try {
			const candidates = await detect()
			if (at !== look.current) return
			if (candidates?.length) setLooked({ kind: 'found', candidates })
			else setLooked({ kind: asked && candidates ? 'none' : 'offer' })
		} catch {
			if (at === look.current) setLooked({ kind: asked ? 'failed' : 'offer' })
		}
	}
	const onArrival = useRef(find)
	onArrival.current = find
	useEffect(() => {
		setLooked({ kind: 'offer' })
		if (detect) void onArrival.current(false)
		return () => {
			look.current += 1
		}
	}, [detect])

	const run = async (name: string) => {
		if (!add) return
		setPending(name)
		setRefusal(undefined)
		try {
			setRefusal(await add(name, from))
		} catch {
			setRefusal('write-failed')
		} finally {
			setPending(undefined)
		}
	}
	const back = () => {
		look.current += 1
		setRefusal(undefined)
		setLooked({ kind: 'offer' })
	}
	const backButton = (
		<Button type="button" size="xs" variant="ghost-muted" onClick={back}>
			<ArrowLeftIcon aria-hidden="true" />
			Back
		</Button>
	)

	if (looked.kind === 'found')
		return (
			<div className="browser-empty dev-server-start" data-dev-server-start="found">
				<p>Found in package.json. Run writes the command to {CONFIG} and starts it here.</p>
				<div className="dev-server-list-box">
					<ul className="dev-server-list">
						{looked.candidates.map((candidate) => (
							<li key={candidate.name} className="dev-server-item">
								<span className="dev-server-item-words">
									<ServerIcon className="size-4" aria-hidden="true" />
									<span className="dev-server-candidate">
										<code>{candidate.command}</code>
										<span className="dev-server-item-detail">
											{candidate.framework && <span>{candidate.framework}</span>}
											<span>:{candidate.port}</span>
										</span>
									</span>
								</span>
								<Button
									type="button"
									size="xs"
									variant="secondary"
									aria-label={`Run ${candidate.command}`}
									disabled={pending !== undefined}
									onClick={() => void run(candidate.name)}
								>
									Run
								</Button>
							</li>
						))}
					</ul>
				</div>
				{refusal && (
					<p role="alert" className="dev-server-refusal">
						{addRefusalSentence(refusal)}
					</p>
				)}
				{backButton}
			</div>
		)
	return (
		<div className="browser-empty dev-server-start" data-dev-server-start={looked.kind}>
			<GlobeIcon className="size-5" aria-hidden="true" />
			{looked.kind === 'offer' && (
				<>
					<p>A page the conversation writes opens here. Type an address above to open any other.</p>
					{detect && (
						<div className="dev-server-offer">
							<span>Want your own app here?</span>
							<Button type="button" size="xs" variant="secondary" onClick={() => void find(true)}>
								Find a dev server
							</Button>
						</div>
					)}
				</>
			)}
			{looked.kind === 'none' && (
				<>
					{/* biome-ignore lint/a11y/useSemanticElements: an output holds phrasing content only. */}
					<p role="status">No dev server was found in this project.</p>
					{addServer && (
						<Button type="button" size="sm" onClick={addServer}>
							Ask Namzu
						</Button>
					)}
					{backButton}
				</>
			)}
			{looked.kind === 'failed' && (
				<>
					<p role="alert">The project’s files could not be read.</p>
					<Button type="button" size="sm" variant="secondary" onClick={() => void find(true)}>
						Try again
					</Button>
					{backButton}
				</>
			)}
		</div>
	)
}
