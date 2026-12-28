import { type KeyboardEvent, useState } from 'react'
import type { DevServerView } from '../shared/dev-server-protocol.js'
import { walk } from './browser-view-tools.js'
import { offersStopAll, serverRuns, shownServer, stateWords } from './dev-server-model.js'
import { CheckIcon, LoaderCircleIcon, PlayIcon, ServerIcon, SquareIcon } from './icons.js'
import { Button } from './ui/button.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import './dev-servers.css'

export interface DevServersMenuProps {
	/** Undefined while the first read is on its way. */
	servers: readonly DevServerView[] | undefined
	/** The address of the page in the tab being looked at. */
	shown: string | undefined
	onRun: (name: string) => void
	onStop: (name: string) => void
	onStopAll: () => void
	/** Shows the page of the server. */
	onOpen: (url: string) => void
	/** Absent where the conversation cannot take a message now. */
	onAddServer?: (() => void) | undefined
}

/** The bar's menu of the project's development servers: run one, stop one, open its page. */
export function DevServersMenu({
	servers,
	shown,
	onRun,
	onStop,
	onStopAll,
	onOpen,
	onAddServer,
}: DevServersMenuProps) {
	const [open, setOpen] = useState(false)
	const close = () => setOpen(false)
	const listed = servers !== undefined && servers.length > 0
	const marked = servers && shownServer(servers, shown)
	return (
		<Popover open={open && servers !== undefined} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button
						type="button"
						size="icon-xs"
						variant="ghost-muted"
						aria-label="Dev servers"
						title="Dev servers"
						data-dev-servers
						disabled={!servers}
					/>
				}
			>
				<ServerIcon aria-hidden="true" />
			</PopoverTrigger>
			<PopoverPopup
				side="bottom"
				align="end"
				padding="compact"
				className="browser-options-popup"
				data-browser-keys
			>
				<div role="menu" aria-label="Dev servers" className="browser-options" onKeyDown={walk}>
					{(listed || !onAddServer) && <div className="menu-caption">Servers</div>}
					{!listed && !onAddServer && (
						<button
							type="button"
							role="menuitem"
							className="menu-item browser-options-row"
							disabled
						>
							<span className="menu-label">No server set up</span>
						</button>
					)}
					{servers?.map((server) => (
						<ServerRow
							key={server.name}
							server={server}
							shown={server === marked}
							onChoose={() => {
								// The person's own server is not started from here: its page is all there is.
								if (server.external) onOpen(server.url)
								else if (!serverRuns(server)) onRun(server.name)
								else if (server.state === 'starting') return
								else onOpen(server.url)
								close()
							}}
							onToggle={() => {
								if (server.live) onStop(server.name)
								else onRun(server.name)
								close()
							}}
						/>
					))}
					{servers && offersStopAll(servers) && (
						<button
							type="button"
							role="menuitem"
							className="menu-item browser-options-row"
							data-destructive
							onClick={() => {
								onStopAll()
								close()
							}}
						>
							<span className="menu-label">Stop all servers</span>
						</button>
					)}
					{onAddServer && (
						<>
							{listed && <div className="menu-separator" aria-hidden="true" />}
							<button
								type="button"
								role="menuitem"
								className="menu-item browser-options-row"
								onClick={() => {
									onAddServer()
									close()
								}}
							>
								<span className="menu-label">Add server</span>
							</button>
						</>
					)}
				</div>
			</PopoverPopup>
		</Popover>
	)
}

function ServerRow({
	server,
	shown,
	onChoose,
	onToggle,
}: {
	server: DevServerView
	/** Its page is the one being looked at. */
	shown: boolean
	onChoose: () => void
	onToggle: () => void
}) {
	const runs = serverRuns(server)
	// Stop is offered where there is a process to stop.
	const stops = server.live === true
	const words = stateWords(server)
	const stopsBy = document.documentElement.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
	// A running server is stopped from the keyboard by the arrow that points past its row.
	const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (!stops || event.key !== stopsBy) return
		event.preventDefault()
		onToggle()
	}
	return (
		<div className="dev-server-row">
			<button
				type="button"
				role="menuitemradio"
				aria-checked={shown}
				aria-keyshortcuts={stops ? stopsBy : undefined}
				className="menu-item browser-options-row"
				title={server.state === 'failed' ? words : `:${server.port}`}
				data-title-side="inline-start"
				data-server={server.name}
				data-state={server.state}
				onClick={onChoose}
				onKeyDown={keys}
			>
				{server.state === 'starting' && (
					<LoaderCircleIcon className="task-spinner" aria-hidden="true" />
				)}
				<span className="menu-label" aria-hidden="true">
					{server.name}
				</span>
				<span className="sr-only">
					{`${server.name}, ${words}`}
					{stops && `, ${stopsBy === 'ArrowLeft' ? 'the left arrow' : 'the right arrow'} stops it`}
				</span>
				{shown && (
					<span className="menu-check" aria-hidden="true">
						<CheckIcon />
					</span>
				)}
			</button>
			{server.external || (runs && !stops) ? (
				<span className="dev-server-action" aria-hidden="true" />
			) : (
				<Button
					type="button"
					size="icon-xs"
					variant={stops ? 'ghost-destructive' : 'ghost-muted'}
					className="dev-server-action"
					tabIndex={-1}
					aria-label={stops ? `Stop ${server.name}` : 'Run'}
					// The row itself runs a stopped server: only Stop is something else to reach.
					aria-hidden={!stops}
					onClick={(event) => {
						event.stopPropagation()
						onToggle()
					}}
				>
					{stops ? <SquareIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
				</Button>
			)}
		</div>
	)
}
