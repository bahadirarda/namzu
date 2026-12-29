import { ContextMenu } from '@base-ui/react/context-menu'
import { Menu } from '@base-ui/react/menu'
import {
	type CSSProperties,
	type DragEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react'
import type {
	BrowserDownload,
	BrowserHistoryItem,
	BrowserPageError,
	BrowserPaneRequest,
	BrowserPaneState,
	BrowserRefusedMedia,
	BrowserTabView,
} from '../shared/browser-pane.js'
import { formatSize } from '../shared/format-size.js'
import type { AttachmentInput, DesktopApi } from '../shared/protocol.js'
import { AddressField, type AskHistory } from './browser-address-field.js'
import { HistoryButton } from './browser-history-buttons.js'
import {
	type AutoVerifyControl,
	BrowserPageOptions,
	CustomSizeBar,
	useBrowserFind,
} from './browser-view-tools.js'
import { BrowsingHistoryDialog } from './browsing-history-dialog.js'
import { useHeldPress } from './context-menu-rules.js'
import { useDevServerCard } from './dev-server-cards.js'
import { useServerLog } from './dev-server-log.js'
import { DevServerStart } from './dev-server-start.js'
import { DevServersMenu } from './dev-servers-menu.js'
import { FileTypeIcon } from './file-panel/file-icons.js'
import { syncOverflow } from './file-panel/panel-tabs.js'
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	GlobeIcon,
	PlusIcon,
	RefreshIcon,
	Volume2Icon,
	VolumeXIcon,
	XIcon,
} from './icons.js'
import { type PageDrawing, PageDrawingSurface, PagePointButtons } from './page-point.js'
import { EDGE_KEEP_PX } from './sidebar-peek.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import type { PaneServers } from './use-dev-servers.js'
import './file-panel/file-panel.css'
import './conversation-actions-menu.css'
import './pane-bodies.css'

export interface PaneTabItem {
	id: string
	label: string
	icon?: ReactNode
	/** Tooltip, when the label is not the whole name. */
	title?: string
	/** A tab that cannot be closed, such as the tree in the Files pane. */
	fixed?: boolean
	/** What is said after the name, such as that the tab makes sound. */
	mark?: ReactNode
}

/** A tab of this strip being dragged to another place in it. */
const PANE_TAB_DRAG = 'application/x-namzu-pane-tab'

/** The tabs in a pane's header: a name button and a close button beside it, never inside it. */
export function PaneTabs({
	label,
	tabs,
	active,
	onSelect,
	onClose,
	onNew,
	newLabel,
	menu,
	onMove,
}: {
	label: string
	tabs: readonly PaneTabItem[]
	active?: string
	onSelect: (id: string) => void
	onClose?: (id: string) => void
	onNew?: () => void
	newLabel?: string
	/** The entries of a tab's menu on right click. */
	menu?: (id: string) => ReactNode
	/** A tab was dragged onto another: put it at that place. */
	onMove?: (id: string, to: number) => void
}) {
	const scroller = useRef<HTMLDivElement>(null)
	const held = useHeldPress()
	const shown = useRef(active)
	shown.current = active
	// The shown tab is always in view, however narrow the pane: when it changes, when a tab is
	// added, and when the pane is resized under it.
	const reveal = useCallback(() => {
		const node = scroller.current
		if (!node) return
		if (shown.current !== undefined)
			node
				.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
				?.closest<HTMLElement>('.panel-tab')
				?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
		syncOverflow(node)
	}, [])
	// A tab that is dragged or moved changes place without changing the count.
	const place = tabs.findIndex((tab) => tab.id === active)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the active tab, its place and the tab count are triggers, not values read.
	useEffect(() => {
		const frame = requestAnimationFrame(reveal)
		return () => cancelAnimationFrame(frame)
	}, [active, place, tabs.length, reveal])
	useEffect(() => {
		const node = scroller.current
		if (!node || typeof ResizeObserver === 'undefined') return
		// The soft edge shows only on a side with tabs out of sight; scrolling moves that.
		const sync = () => syncOverflow(node)
		node.addEventListener('scroll', sync, { passive: true })
		const observer = new ResizeObserver(reveal)
		observer.observe(node)
		return () => {
			node.removeEventListener('scroll', sync)
			observer.disconnect()
		}
	}, [reveal])
	return (
		<div className="panel-tab-strip pane-tabs">
			{/* biome-ignore lint/a11y/useSemanticElements: a tab list has no native element. */}
			<div className="panel-tab-list" role="tablist" aria-label={label}>
				<div ref={scroller} className="panel-tab-scroll">
					{tabs.map((tab, index) => {
						const selected = tab.id === active
						const movable = onMove && !tab.fixed
						const drag = movable
							? {
									draggable: true,
									onDragStart: (event: DragEvent) => {
										event.dataTransfer.setData(PANE_TAB_DRAG, tab.id)
										event.dataTransfer.effectAllowed = 'move'
									},
									onDragOver: (event: DragEvent) => {
										if (!event.dataTransfer.types.includes(PANE_TAB_DRAG)) return
										event.preventDefault()
										event.dataTransfer.dropEffect = 'move'
									},
									onDrop: (event: DragEvent) => {
										const id = event.dataTransfer.getData(PANE_TAB_DRAG)
										if (!id) return
										event.preventDefault()
										event.stopPropagation()
										if (id !== tab.id) onMove(id, index)
									},
								}
							: {}
						const shell = (
							<div
								key={tab.id}
								className="panel-tab"
								role="presentation"
								data-kind="file"
								data-active={selected || undefined}
								title={tab.title}
								{...drag}
							>
								<button
									type="button"
									role="tab"
									aria-selected={selected}
									tabIndex={selected ? 0 : -1}
									data-tab={tab.id}
									data-active={selected || undefined}
									className="panel-tab-name"
									onClick={() => onSelect(tab.id)}
								>
									{tab.icon}
									<span>{tab.label}</span>
									{tab.mark}
								</button>
								{onClose && !tab.fixed && (
									<button
										type="button"
										className="panel-tab-close"
										aria-label={`Close ${tab.label}`}
										tabIndex={-1}
										onClick={() => onClose(tab.id)}
									>
										<XIcon aria-hidden="true" />
									</button>
								)}
							</div>
						)
						if (!menu || tab.fixed) return shell
						return (
							<ContextMenu.Root key={tab.id} onOpenChange={held.keep}>
								<ContextMenu.Trigger render={shell} onContextMenu={held.pressed} />
								<ContextMenu.Portal>
									<ContextMenu.Positioner
										collisionPadding={FLOATING_PADDING}
										className="conversation-actions-positioner"
										sideOffset={2}
									>
										<ContextMenu.Popup
											className="conversation-actions-popup"
											aria-label={tab.label}
											data-browser-keys
											onMouseUpCapture={held.released}
										>
											{menu(tab.id)}
										</ContextMenu.Popup>
									</ContextMenu.Positioner>
								</ContextMenu.Portal>
							</ContextMenu.Root>
						)
					})}
				</div>
			</div>
			{onNew && (
				<Button
					type="button"
					size="icon-xs"
					variant="ghost-muted"
					className="panel-tab-add"
					aria-label={newLabel ?? 'New tab'}
					title={newLabel ?? 'New tab'}
					onClick={onNew}
				>
					<PlusIcon aria-hidden="true" />
				</Button>
			)}
		</div>
	)
}

/** The tab a file gets in the Files pane. */
export const fileTabItem = (path: string): PaneTabItem => ({
	id: `file:${path}`,
	label: path.split('/').pop() || path,
	title: path,
	icon: <FileTypeIcon path={path} />,
})

export interface BrowserPane {
	state: BrowserPaneState | undefined
	act: (request: BrowserPaneRequest) => void
	/** The pages behind or ahead of a tab's. */
	history?: (tabId: string, direction: 'back' | 'forward') => Promise<BrowserHistoryItem[]>
	/** The pages visited before, for the address bar. */
	browsing?: AskHistory
	/** A picture of the page that waits to be drawn on. */
	drawing?: PageDrawing
	endDrawing?: () => void
	/** Puts a picture in the message of the conversation it was taken from. */
	add?: (sessionId: string, image: AttachmentInput) => Promise<void>
}

/** The conversation's browser pages, as the host keeps them, and a way to ask for a change. */
export function useBrowserPane(
	api: Pick<DesktopApi, 'browserPane' | 'onBrowserEvent' | 'browserHistory'>,
	sessionId: string,
	/** The agent asks for one of its tabs to be seen. */
	onShow?: (tabId: string) => void,
	/** The person asks for a picture of a page to be in a conversation's message. */
	onImage?: (sessionId: string, image: AttachmentInput) => Promise<void> | void,
): BrowserPane | undefined {
	const [state, setState] = useState<BrowserPaneState>()
	const [drawing, setDrawing] = useState<PageDrawing>()
	const show = useRef(onShow)
	show.current = onShow
	const picture = useRef(onImage)
	picture.current = onImage
	const ask = api.browserPane
	const listen = api.onBrowserEvent
	useEffect(() => {
		setState(undefined)
		if (!ask || !sessionId) return
		let current = true
		const stop = listen?.((next) => {
			if (!current) return
			// The picture goes to the message of the conversation it was taken from, which may no longer
			// be the one shown, and is not part of what the pane holds.
			const { image, drawOn, ...rest } = next
			// A refusal has been told to the person where it was made.
			if (image)
				void Promise.resolve(picture.current?.(next.sessionId, image)).catch(() => undefined)
			if (next.sessionId !== sessionId) return
			// The picture on screen stays the one being drawn on; a second request changes nothing.
			if (drawOn)
				setDrawing((open) => (open?.sessionId === sessionId ? open : { sessionId, ...drawOn }))
			setState(rest)
			if (next.show) show.current?.(next.show)
		})
		void ask(sessionId, { kind: 'state' })
			.then((next) => current && setState(next))
			.catch(() => undefined)
		return () => {
			current = false
			stop?.()
		}
	}, [ask, listen, sessionId])
	const act = useCallback(
		(request: BrowserPaneRequest) => {
			if (!ask || !sessionId) return
			void ask(sessionId, request)
				.then((next) => request.kind !== 'place' && setState(next))
				.catch(() => undefined)
		},
		[ask, sessionId],
	)
	const history = useCallback(
		(tabId: string, direction: 'back' | 'forward') =>
			ask && sessionId
				? ask(sessionId, { kind: 'entries', tabId, direction }).then((next) => next.entries ?? [])
				: Promise.resolve([]),
		[ask, sessionId],
	)
	const endDrawing = useCallback(() => setDrawing(undefined), [])
	const add = useCallback(async (from: string, image: AttachmentInput) => {
		await picture.current?.(from, image)
	}, [])
	return ask && sessionId
		? {
				state: state?.sessionId === sessionId ? state : undefined,
				act,
				history,
				browsing: api.browserHistory,
				...(drawing?.sessionId === sessionId ? { drawing } : {}),
				endDrawing,
				add,
			}
		: undefined
}

/** The mark of a tab Namzu opened: a dot that pulses while a call is on the page. */
export function AgentMark({ working }: { working?: boolean | undefined }) {
	return <span className="agent-mark" data-working={working || undefined} aria-hidden="true" />
}

/** What the strip under the address bar says about an agent's tab, in plain words. */
export function agentStatusWords(tab: {
	control?: 'agent' | 'person' | undefined
	working?: boolean | undefined
}): string {
	if (tab.control === 'person') return 'You have control'
	return tab.working ? 'Namzu is using this tab · working' : 'Namzu is using this tab'
}

/**
 * What a tab with no page says instead: what happened, the host unless the first line names it,
 * and what to do about it.
 */
export function pageErrorWords(error: Pick<BrowserPageError, 'kind' | 'host'>): {
	title: string
	host?: string
	hint?: string
} {
	const { kind, host } = error
	if (kind === 'not-found')
		return { title: `Can’t find ${host}`, hint: 'Check the address and your connection.' }
	if (kind === 'offline')
		return { title: 'You’re offline', hint: 'Check your connection, then reload.' }
	if (kind === 'no-server')
		return { title: `Nothing is running at ${host}`, hint: 'Start your dev server, then reload.' }
	if (kind === 'crash') return { title: 'This page crashed', host, hint: 'Reload to try again.' }
	if (kind === 'empty') return { title: 'The server sent an empty page' }
	return { title: 'This site can’t be reached', host }
}

/** The card in place of a page that did not load or has crashed. There is no way past it but reload. */
function PageError({
	error,
	loading,
	onReload,
}: {
	error: BrowserPageError
	loading: boolean
	onReload: () => void
}) {
	const words = pageErrorWords(error)
	return (
		<div className="browser-empty browser-error" data-testid="browser-error" data-kind={error.kind}>
			<p className="browser-error-title">{words.title}</p>
			{words.host && <p>{words.host}</p>}
			{words.hint && <p>{words.hint}</p>}
			{error.code && <p className="browser-error-code">{error.code}</p>}
			<Button type="button" disabled={loading} onClick={onReload}>
				Reload
			</Button>
		</div>
	)
}

/** The picture of a page in its tab: the page's own, or the globe while it has none. */
function SiteIcon({ favicon }: { favicon: string | undefined }) {
	return favicon ? (
		<img className="browser-favicon" src={favicon} alt="" draggable={false} />
	) : (
		<GlobeIcon aria-hidden="true" />
	)
}

function SoundMark({ muted }: { muted: boolean }) {
	const words = muted ? 'Muted' : 'Playing audio'
	const Icon = muted ? VolumeXIcon : Volume2Icon
	return (
		<span className="browser-sound" role="img" aria-label={words} title={words}>
			<Icon aria-hidden="true" />
		</span>
	)
}

/** The lines of a browser tab's menu. */
function tabMenu(tabs: readonly BrowserTabView[], id: string, act: BrowserPane['act']) {
	const tab = tabs.find((candidate) => candidate.id === id)
	if (!tab) return null
	const item = (label: string, onClick: () => void, disabled = false) => (
		<Menu.Item className="conversation-actions-item" disabled={disabled} onClick={onClick}>
			<span className="conversation-actions-label">{label}</span>
		</Menu.Item>
	)
	return (
		<>
			{item('Duplicate tab', () => act({ kind: 'duplicate', tabId: id }))}
			{item(
				'Open in default browser',
				() => act({ kind: 'open-outside', tabId: id }),
				!/^https?:/i.test(tab.address),
			)}
			{item(
				tab.muted ? 'Unmute tab' : 'Mute tab',
				() => act({ kind: 'mute', tabId: id, muted: !tab.muted }),
				!tab.address,
			)}
			<Menu.Separator className="conversation-actions-separator" />
			{item('Close tab', () => act({ kind: 'close', tabId: id }))}
			{item('Close other tabs', () => act({ kind: 'close-others', tabId: id }), tabs.length < 2)}
		</>
	)
}

/** The tabs in the Browser pane's header: the page titles and a plus. */
export function BrowserTabs({ browser }: { browser: BrowserPane | undefined }) {
	const tabs = browser?.state?.tabs ?? []
	return (
		<PaneTabs
			label="Browser"
			tabs={
				tabs.length
					? tabs.map((tab) => ({
							id: tab.id,
							label: tab.title,
							title:
								tab.owner === 'agent' || tab.working
									? `Namzu is using this tab · ${tab.address || tab.title}`
									: tab.address || tab.title,
							icon:
								tab.owner === 'agent' || tab.working ? (
									<AgentMark working={tab.working} />
								) : (
									<SiteIcon favicon={tab.favicon} />
								),
							...(tab.muted || tab.audible
								? { mark: <SoundMark muted={tab.muted === true} /> }
								: {}),
						}))
					: [{ id: 'blank', label: 'Browser', icon: <GlobeIcon aria-hidden="true" />, fixed: true }]
			}
			active={browser?.state?.active ?? 'blank'}
			onSelect={(id) => id !== 'blank' && browser?.act({ kind: 'select', tabId: id })}
			onClose={(id) => browser?.act({ kind: 'close', tabId: id })}
			onNew={browser ? () => browser.act({ kind: 'new' }) : undefined}
			newLabel="New tab"
			menu={browser ? (id) => tabMenu(tabs, id, browser.act) : undefined}
			onMove={browser ? (id, to) => browser.act({ kind: 'move', tabId: id, to }) : undefined}
		/>
	)
}

/** What a page that was refused a camera or microphone is told apart by, in the pane. */
export function refusedMediaWords(refused: BrowserRefusedMedia): string {
	return `This page asked for ${refused} access, which is blocked in the Browser pane. Open the page in your default browser to use it.`
}

/** The line of a file being saved, or saved, from one of the person's tabs. */
export function downloadWords(download: BrowserDownload): string {
	const { name, state, received, total } = download
	if (state === 'failed') return `${name} failed to download`
	if (state === 'done')
		return download.inDownloads ? `Saved ${name} to Downloads` : `${name} downloaded`
	if (total > 0) return `Downloading ${name} · ${formatSize(received)} of ${formatSize(total)}`
	return received > 0 ? `Downloading ${name} · ${formatSize(received)}` : `Downloading ${name}`
}

function Downloads({
	downloads,
	act,
}: {
	downloads: readonly BrowserDownload[]
	act: BrowserPane['act'] | undefined
}) {
	return (
		<ul className="browser-downloads" aria-label="Downloads">
			{downloads.map((download) => {
				const running = download.state === 'progressing'
				const label = running ? 'Stop downloading' : 'Remove from list'
				const words = downloadWords(download)
				return (
					<li key={download.id} className="browser-download" data-state={download.state}>
						<span className="browser-download-words" title={words}>
							{words}
						</span>
						{/* Said once, when the file is done or has failed; progress is not read out. */}
						<output className="sr-only">{running ? '' : words}</output>
						{download.state === 'done' && (
							<Button
								type="button"
								size="xs"
								variant="outline"
								aria-label={`Show ${download.name} in folder`}
								onClick={() => act?.({ kind: 'download', id: download.id, action: 'show' })}
							>
								Show in folder
							</Button>
						)}
						<Button
							type="button"
							size="icon-xs"
							variant="ghost-muted"
							aria-label={
								running ? `Stop downloading ${download.name}` : `Remove ${download.name} from list`
							}
							title={label}
							onClick={() =>
								act?.({ kind: 'download', id: download.id, action: running ? 'stop' : 'remove' })
							}
						>
							<XIcon aria-hidden="true" />
						</Button>
					</li>
				)
			})}
		</ul>
	)
}

/**
 * Something in the window that is drawn above the page's rectangle. A page is a native view laid
 * over the app's own page, so a menu or a dialog that reaches it would sit behind it; the page
 * steps aside while one does, and while a divider is being dragged.
 */
const OVERLAYS =
	'[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="tooltip"],[role="alert"],[data-slot="tooltip-popup"],[data-sidebar-over]'
function covered(page: DOMRect): boolean {
	if (document.documentElement.dataset.paneDragging) return true
	for (const node of document.querySelectorAll(OVERLAYS)) {
		const box = node.getBoundingClientRect()
		if (box.width * box.height < 100) continue
		if (
			box.left < page.right &&
			box.right > page.left &&
			box.top < page.bottom &&
			box.bottom > page.top
		)
			return true
	}
	return false
}

/**
 * The Browser pane's body: the bar (back, forward, reload and an address that can be edited) and
 * the rectangle the host lays the page into. The page is not drawn here: it is a view of its own
 * in the window, kept apart from the app (see main/browser-pane.ts).
 */
export function BrowserBody({
	browser,
	autoVerify,
	servers,
}: {
	browser: BrowserPane | undefined
	autoVerify?: AutoVerifyControl | undefined
	/** The conversation's development servers; absent where the app has none. */
	servers?: PaneServers | undefined
}) {
	const state = browser?.state
	const tab = state?.tabs.find((candidate) => candidate.id === state.active)
	const page = useRef<HTMLDivElement>(null)
	const act = browser?.act
	const find = useBrowserFind(tab, act)
	const [sizing, setSizing] = useState<string>()
	const [historyOpen, setHistoryOpen] = useState(false)
	const device = tab && !tab.dormant ? tab.device : undefined
	const serverCard = useDevServerCard(servers, tab, act)
	const serverLog = useServerLog(servers, tab)
	// Place the page where this rectangle is, and keep doing it: a pane moves without being resized.
	// A server's card stands in the page's place, so the page steps aside for it.
	// The start page: no tab at all, or an empty one of the person's own.
	const blank =
		!tab || (tab.owner !== 'agent' && !tab.address && !tab.loading && !tab.dormant && !tab.error)
	const listed =
		browser && !serverCard && blank && typeof servers?.view === 'object'
			? servers.view.servers
			: undefined
	const hasPage = Boolean(tab && !tab.dormant && !serverCard && !listed)
	useEffect(() => {
		const node = page.current
		if (!act || !node || !hasPage) return
		let frame = 0
		let sent = ''
		const tick = () => {
			const box = node.getBoundingClientRect()
			const left = Math.max(box.left, EDGE_KEEP_PX)
			// Under a menu or dialog the page cannot stay above it: a picture of it stands in until it closes.
			const next = covered(box)
				? null
				: { x: left, y: box.top, width: box.right - left, height: box.height }
			const key = next ? `${next.x},${next.y},${next.width},${next.height}` : 'covered'
			if (key !== sent) {
				sent = key
				act(next ? { kind: 'place', bounds: next } : { kind: 'freeze' })
			}
			frame = requestAnimationFrame(tick)
		}
		tick()
		return () => {
			cancelAnimationFrame(frame)
			act({ kind: 'place', bounds: null })
		}
	}, [act, hasPage])
	// The start page says where the address goes itself.
	const notice =
		state?.notice ??
		(tab && !tab.address && !tab.loading && !listed
			? 'No page is open yet. Enter an address above.'
			: undefined)
	return (
		<div className="browser-pane" data-browser-pane>
			<div className="browser-bar">
				<HistoryButton
					direction="back"
					tab={tab}
					onStep={() => act?.({ kind: 'back' })}
					list={browser?.history}
					onJump={(tabId, index) => act?.({ kind: 'jump', tabId, index })}
				>
					<ArrowLeftIcon aria-hidden="true" />
				</HistoryButton>
				<HistoryButton
					direction="forward"
					tab={tab}
					onStep={() => act?.({ kind: 'forward' })}
					list={browser?.history}
					onJump={(tabId, index) => act?.({ kind: 'jump', tabId, index })}
				>
					<ArrowRightIcon aria-hidden="true" />
				</HistoryButton>
				<Button
					type="button"
					size="icon-xs"
					variant="ghost-muted"
					aria-label={tab?.loading ? 'Stop loading' : 'Reload'}
					title={tab?.loading ? 'Stop loading' : 'Reload'}
					disabled={!tab}
					onClick={() => act?.({ kind: tab?.loading ? 'stop' : 'reload' })}
				>
					{tab?.loading ? <XIcon aria-hidden="true" /> : <RefreshIcon aria-hidden="true" />}
				</Button>
				<AddressField tab={tab} act={act} history={browser?.browsing} />
				{tab?.zoom !== undefined && (
					<Button
						type="button"
						size="xs"
						variant="ghost-muted"
						title="Actual size"
						aria-label={`Zoom ${tab.zoom}%. Back to actual size`}
						onClick={() => act?.({ kind: 'zoom', step: 'reset' })}
					>
						{tab.zoom}%
					</Button>
				)}
				{device && (
					<Button
						type="button"
						size="xs"
						variant="ghost-muted"
						title="Fit the pane"
						aria-label={`Page size ${device.width} by ${device.height}. Fit the pane`}
						onClick={() => act?.({ kind: 'device', device: null })}
					>
						{device.width} × {device.height}
					</Button>
				)}
				<PagePointButtons tab={tab} picking={Boolean(state?.picking)} act={act} within={page} />
				{servers?.view !== undefined && (
					<DevServersMenu
						servers={typeof servers.view === 'object' ? servers.view.servers : undefined}
						shown={tab?.address}
						onRun={(name) => servers.run(name, { tab: tab?.id, address: tab?.address })}
						onStop={servers.stop}
						onStopAll={servers.stopAll}
						onOpen={servers.open}
						onAddServer={servers.addServer}
					/>
				)}
				<BrowserPageOptions
					autoVerify={autoVerify}
					tab={tab}
					act={act}
					onFind={find.open}
					onCustom={() => setSizing(tab?.id)}
					onHistory={browser?.browsing ? () => setHistoryOpen(true) : undefined}
					log={serverLog.entry}
				/>
			</div>
			{historyOpen && browser?.browsing && (
				<BrowsingHistoryDialog
					ask={browser.browsing}
					onOpen={(address) => act?.({ kind: 'new', address })}
					onClose={() => setHistoryOpen(false)}
				/>
			)}
			{sizing !== undefined && sizing === tab?.id && (
				<CustomSizeBar
					start={device}
					onApply={(next) => act?.({ kind: 'device', device: next })}
					onClose={() => setSizing(undefined)}
				/>
			)}
			{find.bar}
			{tab?.owner === 'agent' && (
				<div
					className="browser-agent-bar"
					data-testid="agent-tab-bar"
					data-control={tab.control ?? 'agent'}
					data-working={tab.working || undefined}
				>
					<AgentMark working={tab.working} />
					<output
						className="browser-agent-words"
						title={
							tab.control === 'person'
								? 'You have control of this tab. Namzu is paused until you hand it back.'
								: agentStatusWords(tab)
						}
					>
						{agentStatusWords(tab)}
					</output>
					{tab.control === 'person' ? (
						<Button
							type="button"
							size="xs"
							variant="outline"
							data-action="hand-back"
							onClick={() => act?.({ kind: 'handback', tabId: tab.id })}
						>
							Hand back
						</Button>
					) : (
						<Button
							type="button"
							size="xs"
							variant="outline"
							data-action="take-over"
							onClick={() => act?.({ kind: 'takeover', tabId: tab.id })}
						>
							Take over
						</Button>
					)}
				</div>
			)}
			{notice && <output className="browser-notice">{notice}</output>}
			{tab?.refused && <output className="browser-notice">{refusedMediaWords(tab.refused)}</output>}
			{tab?.webRefused && (
				<output className="browser-notice browser-web-notice">
					<span>
						This page has no web access because Namzu opened it. Links and some parts may not work.
					</span>
					<Button
						type="button"
						size="xs"
						variant="secondary"
						onClick={() => act?.({ kind: 'allow-web', tabId: tab.id })}
					>
						Allow web access
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="ghost-muted"
						aria-label="Dismiss"
						title="Dismiss"
						onClick={() => act?.({ kind: 'hide-web-notice', tabId: tab.id })}
					>
						<XIcon aria-hidden="true" />
					</Button>
				</output>
			)}
			{state?.downloads && <Downloads downloads={state.downloads} act={act} />}
			<div className="browser-page" data-loading={tab?.loading || undefined}>
				<div
					className="browser-frame"
					ref={page}
					data-device={device ? true : undefined}
					style={
						device
							? ({
									'--device-width': device.width,
									'--device-height': device.height,
								} as CSSProperties)
							: undefined
					}
				>
					{state?.still && !serverCard && !listed && (
						<img className="browser-still" src={state.still} alt="" draggable={false} />
					)}
				</div>
				{serverCard}
				{tab?.error && !serverCard && (
					<PageError
						error={tab.error}
						loading={tab.loading}
						onReload={() => act?.({ kind: 'reload' })}
					/>
				)}
				{tab?.dormant && !tab.error && !serverCard && (
					<div className="browser-empty">
						<Button type="button" onClick={() => act?.({ kind: 'select', tabId: tab.id })}>
							Load page
						</Button>
					</div>
				)}
				{servers && listed && (
					<DevServerStart
						key={state?.sessionId}
						servers={servers}
						list={listed}
						from={{ tab: tab?.id, address: tab?.address }}
					/>
				)}
				{!tab && !serverCard && !listed && (
					<div className="browser-empty">
						<GlobeIcon className="size-5" aria-hidden="true" />
						<p>
							{browser
								? 'A page the conversation writes opens here. Type an address above to open any other.'
								: 'The browser is not available here.'}
						</p>
					</div>
				)}
			</div>
			{serverLog.drawer}
			{browser?.drawing && browser.add && browser.endDrawing && (
				<PageDrawingSurface
					drawing={browser.drawing}
					onAdd={browser.add}
					onClose={browser.endDrawing}
				/>
			)}
		</div>
	)
}
