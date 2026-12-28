import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { BrowserTabView } from '../shared/browser-pane.js'
import type { DevServerView } from '../shared/dev-server-protocol.js'
import {
	LOG_HEIGHT,
	LOG_MIN,
	lastLines,
	lineTone,
	logHeight,
	logMost,
	logShown,
	loggedServer,
	serverAddress,
} from './dev-server-model.js'
import { createFailingPoll } from './failing-poll.js'
import { XIcon } from './icons.js'
import { OutputSpans } from './tool-output-view.js'
import { outputLines } from './tool-output.js'
import { Button } from './ui/button.js'
import type { PaneServers } from './use-dev-servers.js'
import { useStateKey } from './view-state.js'
import './pane-grid.css'
import './dev-servers.css'

const OPEN_KEY = 'namzu.server-log.open'
const HEIGHT_KEY = 'namzu.server-log.height'
const NUDGE = 16
/** How near the end counts as being at it. */
const END_PX = 8

/**
 * The end of a server's output, followed until the person scrolls up. A running server is read once
 * a second; one that has ended is read once more, and its last lines stay.
 */
export function ServerLog({
	server,
	read,
	height,
	onHeight,
	onClose,
}: {
	server: DevServerView
	read: () => Promise<string | undefined>
	height: number
	onHeight: (height: number) => void
	onClose: () => void
}) {
	const [shown, setShown] = useState('')
	const newest = useRef('')
	const following = useRef(true)
	const reading = useRef(read)
	reading.current = read
	const live = server.live === true
	useEffect(() => {
		let current = true
		const once = async (): Promise<boolean> => {
			try {
				const text = await reading.current()
				// Where the output is no longer kept, what was read stays.
				if (current && text !== undefined) {
					const end = lastLines(text)
					newest.current = end
					setShown((was) => logShown(was, end, following.current))
				}
				return true
			} catch {
				return false
			}
		}
		if (!live) {
			void once()
			return () => {
				current = false
			}
		}
		const poll = createFailingPoll({ baseMs: 1000, read: once })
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
	}, [live])

	const lines = useMemo(() => (shown.trim() === '' ? [] : outputLines(shown)), [shown])
	const box = useRef<HTMLDivElement>(null)
	const drawer = useRef<HTMLElement>(null)
	// The height while the seam is held; it is kept once let go.
	const [held, setHeld] = useState<number>()
	const drag = useRef<{ bottom: number; height?: number }>(undefined)
	const size = held ?? height
	// biome-ignore lint/correctness/useExhaustiveDependencies: new lines and a new height move the end.
	useLayoutEffect(() => {
		const node = box.current
		if (node && following.current) node.scrollTop = node.scrollHeight
	}, [lines, size])
	const paneHeight = () => drawer.current?.parentElement?.clientHeight ?? 0
	const [pane, setPane] = useState(0)
	useLayoutEffect(() => {
		setPane(paneHeight())
	})
	const release = () => {
		if (!drag.current) return
		const last = drag.current.height
		drag.current = undefined
		delete document.documentElement.dataset.paneDragging
		setHeld(undefined)
		if (last !== undefined) onHeight(last)
	}
	useEffect(
		() => () => {
			if (drag.current) delete document.documentElement.dataset.paneDragging
		},
		[],
	)
	const title = `${server.name} · ${serverAddress(server.url)}`
	return (
		<section
			className="dev-server-log"
			aria-label="Server log"
			ref={drawer}
			style={{ height: size }}
		>
			<div
				className="pane-divider"
				data-orientation="horizontal"
				role="separator"
				aria-orientation="horizontal"
				aria-label="Resize the server log"
				aria-valuenow={Math.round(size)}
				aria-valuemin={LOG_MIN}
				aria-valuemax={logMost(pane)}
				tabIndex={0}
				onPointerDown={(event) => {
					if (event.button !== 0 || !drawer.current) return
					event.preventDefault()
					event.currentTarget.setPointerCapture?.(event.pointerId)
					drag.current = { bottom: drawer.current.getBoundingClientRect().bottom }
					// The page is a view over the window: it steps aside so the pointer stays with us.
					document.documentElement.dataset.paneDragging = 'horizontal'
				}}
				onPointerMove={(event) => {
					if (!drag.current) return
					const next = logHeight(drag.current.bottom - event.clientY, paneHeight())
					drag.current.height = next
					setHeld(next)
				}}
				onPointerUp={release}
				onPointerCancel={release}
				onKeyDown={(event) => {
					if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
					event.preventDefault()
					const step = event.key === 'ArrowUp' ? NUDGE : -NUDGE
					// From what is drawn: a shorter pane than the kept height is held to its own share.
					const from = drawer.current?.getBoundingClientRect().height ?? size
					onHeight(logHeight(from + step, paneHeight()))
				}}
			/>
			<div className="dev-server-log-bar">
				<span className="dev-server-log-name" title={title}>
					{title}
				</span>
				<Button
					type="button"
					size="icon-xs"
					variant="ghost-muted"
					aria-label="Hide server log"
					title="Hide server log"
					onClick={onClose}
				>
					<XIcon aria-hidden="true" />
				</Button>
			</div>
			<div
				className="dev-server-log-lines"
				ref={box}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling area is reached by key.
				tabIndex={0}
				onScroll={(event) => {
					const node = event.currentTarget
					following.current = node.scrollHeight - node.scrollTop - node.clientHeight < END_PX
					if (following.current) setShown(newest.current)
				}}
			>
				{lines.length === 0 ? (
					<p>No output yet.</p>
				) : (
					lines.map((spans, index) => (
						<div
							// biome-ignore lint/suspicious/noArrayIndexKey: lines are positional.
							key={index}
							data-tone={lineTone(spans.map((span) => span.text).join(''))}
						>
							<OutputSpans spans={spans} />
						</div>
					))
				)}
			</div>
		</section>
	)
}

/**
 * The log as the pane offers it: an entry for its menu and the area under the page, both only where
 * a server has output. Whether it is shown, and how high, is remembered.
 */
export function useServerLog(
	servers: PaneServers | undefined,
	tab: BrowserTabView | undefined,
): { entry: { shown: boolean; toggle: () => void } | undefined; drawer: ReactNode } {
	const [open, setOpen] = useStateKey(OPEN_KEY)
	const [height, setHeight] = useStateKey(HEIGHT_KEY)
	const view = typeof servers?.view === 'object' ? servers.view : undefined
	const server = view && loggedServer(view, tab?.address)
	if (!servers || !server) return { entry: undefined, drawer: undefined }
	const shown = open === 'true'
	return {
		entry: { shown, toggle: () => setOpen(shown ? null : 'true') },
		drawer: shown ? (
			<ServerLog
				// Another server, or the same one run again, has another log.
				key={`${server.name}:${server.attempt}`}
				server={server}
				read={() => servers.output(server.name)}
				height={Number(height) || LOG_HEIGHT}
				onHeight={(next) => setHeight(String(next))}
				onClose={() => setOpen(null)}
			/>
		) : undefined,
	}
}
