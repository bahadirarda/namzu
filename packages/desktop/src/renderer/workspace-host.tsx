import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationView, WorkspaceAction, WorkspaceView } from '../shared/protocol.js'
import { isTerminalTabId } from '../shared/terminal-tabs.js'
import type { UpdateInstallOptions } from '../shared/update-protocol.js'
import { workspaceGroups, workspaceSplitFits } from '../shared/workspace-layout.js'
import type { WorkspaceWindowBounds } from '../shared/workspace-layout.js'
import { App } from './app.js'
import type { Appearance } from './sidebar.js'
import { adoptBoot } from './startup-restore.js'
import { rememberConversation, splitTerminalGroup } from './terminal-group.js'
import { terminalApi, terminalSessions } from './terminal-registry.js'
import { useTerminalTabs } from './terminal-store.js'
import { UpdateDialog } from './update-dialog.js'
import type { UpdateControls } from './update-model.js'
import { EngineDeliveryContext, useEngineDeliveryController } from './use-engine-delivery.js'
import { EngineUpdatesContext, useEngineUpdatesController } from './use-engine-updates.js'
import { useUpdateBusyReporter, useUpdateState } from './use-update.js'
import { type WorkspaceTabDrag, workspaceSplitRoom } from './workspace-canvas-geometry.js'
import { WorkspaceCanvas } from './workspace-canvas.js'
import type { WorkspacePaneController } from './workspace-pane-types.js'
import './workspace-host.css'
import { notify } from './notify.js'
import { plainErrorText } from './plain-error.js'
import { showStartupNotice } from './startup-notice.js'
import { viewState } from './view-state.js'

const api = window.namzu
// Before anything renders, so the first render of every pane can seed from the snapshot.
adoptBoot(api?.boot)
showStartupNotice(api, notify)
const message = (error: unknown) => plainErrorText(error, 'finish that')

/** The shell belongs to the native window; each stable leaf owns one conversation controller. */
/**
 * "The right pane" as seen from the pane `from`, by where the panes are drawn: the one furthest
 * right of those level with it. Absent where nothing sits beside it.
 */
function rightPane(from: string): string | undefined {
	const panes = [
		...document.querySelectorAll<HTMLElement>('.workspace-canvas [data-workspace-group]'),
	].map((node) => ({ id: node.dataset.workspaceGroup, box: node.getBoundingClientRect() }))
	const here = panes.find((pane) => pane.id === from)?.box
	if (!here) return undefined
	const level = panes.filter(
		({ box }) => Math.min(box.bottom, here.bottom) - Math.max(box.top, here.top) > 1,
	)
	const furthest = level.sort((a, b) => b.box.right - a.box.right)[0]?.id
	if (furthest !== from) return furthest
	// `from` is at the right edge itself: it is the right pane when another sits to its left.
	return level.some(({ box }) => box.right <= here.left + 1) ? from : undefined
}

export function WorkspaceHost() {
	const [view, setView] = useState<WorkspaceView | undefined>(() => api?.boot?.workspace)
	const current = useRef(view)
	current.current = view
	const [shell, setShell] = useState<HTMLDivElement | null>(null)
	const [page, setPage] = useState('chat')
	const [error, setError] = useState('')
	// A size refusal is final until the window changes: there is nothing to retry, only to dismiss.
	const [retryable, setRetryable] = useState(true)
	const [localFocus, setLocalFocus] = useState<string>()
	const controllers = useRef(new Map<string, WorkspacePaneController>())
	const terminalTabs = useTerminalTabs(api)
	// The conversation in front of each pane before a terminal came to the front.
	const lastConversation = useRef(new Map<string, string>())
	const localMoves = useRef(new Set<string>())
	const acknowledging = useRef(new Set<string>())
	// "Start on the home screen": the saved tab stays in its strip, but this launch does not
	// open it until the person picks one.
	const [startAtHome, setStartAtHome] = useState(
		() => api?.boot?.launch === true && api.boot.settings.startup === 'home',
	)
	const [appearance, setAppearance] = useState<Appearance>(() => {
		const saved = viewState.getItem('namzu.appearance')
		return saved === 'light' || saved === 'system' ? saved : 'dark'
	})
	const [sideCollapsed, setSideCollapsed] = useState(
		() => viewState.getItem('namzu.sidebar-collapsed') === 'true',
	)
	const sideCollapsedRef = useRef(sideCollapsed)
	sideCollapsedRef.current = sideCollapsed
	const accept = useCallback((next: WorkspaceView) => {
		if (current.current && next.sequence < current.current.sequence) return
		current.current = next
		setView(next)
		setLocalFocus(undefined)
	}, [])
	const report = useCallback((failure: unknown) => {
		setRetryable(true)
		setError(message(failure))
	}, [])
	const tell = useCallback((text: string) => {
		setRetryable(false)
		setError(text)
	}, [])
	const updateState = useUpdateState(api)
	const engineUpdates = useEngineUpdatesController(api, report)
	const engineDelivery = useEngineDeliveryController(api)
	useUpdateBusyReporter(api, updateState.status !== 'disabled')
	const restart = (options?: UpdateInstallOptions) => api.installUpdate?.(options).catch(report)
	const cancelRestart = () => void api.cancelUpdateInstall?.().catch(report)
	const update: UpdateControls | undefined =
		api.updateState === undefined
			? undefined
			: {
					state: updateState,
					// Nothing opens on its own: a restart is the one thing left to ask for.
					onOpen: () => void restart(),
					onRestart: () => restart(),
					onRetry: () => restart(),
					onCloseCopies: () => restart({ closeCopies: true }),
					onRestartNow: () =>
						restart({
							stopWork: updateState.status === 'ready' ? (updateState.waiting ?? []) : [],
						}),
					onCancel: cancelRestart,
					onDismiss: cancelRestart,
					onCheck: () => void api.checkForUpdate?.().catch(report),
					onCheckByHand: () => void api.checkForUpdateByHand?.().catch(report),
					onDownload: () => void api.downloadUpdate?.().catch(report),
				}
	const keyboardCapture = useRef<boolean | null>(null)
	const syncComputerFocus = useCallback(() => {
		const active =
			document.activeElement instanceof Element
				? document.activeElement.closest<HTMLElement>('.pal-computer-screen')
				: null
		const pane = active?.closest<HTMLElement>('main.workspace')
		const enabled =
			document.hasFocus() && active?.dataset.interactive === 'true' && !!pane && !pane.inert
		if (keyboardCapture.current === enabled) return
		keyboardCapture.current = enabled
		void api.setComputerKeyboardCapture?.(enabled).catch(report)
	}, [report])
	useEffect(() => {
		document.addEventListener('focusin', syncComputerFocus)
		window.addEventListener('focus', syncComputerFocus)
		window.addEventListener('blur', syncComputerFocus)
		return () => {
			document.removeEventListener('focusin', syncComputerFocus)
			window.removeEventListener('focus', syncComputerFocus)
			window.removeEventListener('blur', syncComputerFocus)
		}
	}, [syncComputerFocus])
	const refresh = useCallback(async () => {
		if (!api.workspace) throw new Error('Restart the desktop app to open conversation panes.')
		accept(await api.workspace())
	}, [accept])
	useEffect(() => {
		void refresh().catch(report)
		return api.onEvent((event) => {
			if (event.kind === 'workspace') accept(event.view)
		})
	}, [accept, refresh, report])
	useEffect(() => {
		const media = window.matchMedia('(prefers-color-scheme: dark)')
		const apply = () =>
			document.documentElement.classList.toggle(
				'dark',
				appearance === 'dark' || (appearance === 'system' && media.matches),
			)
		apply()
		viewState.setItem('namzu.appearance', appearance)
		media.addEventListener('change', apply)
		return () => media.removeEventListener('change', apply)
	}, [appearance])
	useEffect(() => {
		const update = (event: StorageEvent) => {
			if (
				event.key === 'namzu.appearance' &&
				(event.newValue === 'dark' || event.newValue === 'light' || event.newValue === 'system')
			)
				setAppearance(event.newValue)
			if (event.key === 'namzu.sidebar-collapsed') setSideCollapsed(event.newValue === 'true')
		}
		window.addEventListener('storage', update)
		return () => window.removeEventListener('storage', update)
	}, [])
	const action = useCallback(
		async (value: WorkspaceAction, options?: { behind?: boolean }) => {
			if (!api.workspaceAction)
				throw new Error('Restart the desktop app to move conversation tabs.')
			// Choosing a tab ends the home-screen start; the choice is the person's.
			if (value.kind === 'activate' || value.kind === 'open' || value.kind === 'reopen')
				setStartAtHome(false)
			const held = value.kind === 'close' && !options?.behind
			try {
				if (value.kind === 'close' && held) {
					localMoves.current.add(value.groupId)
					await controllers.current.get(value.groupId)?.prepare()
				}
				const next = await api.workspaceAction(value)
				accept(next)
				return next
			} finally {
				if (value.kind === 'close' && held) {
					localMoves.current.delete(value.groupId)
					controllers.current.get(value.groupId)?.resume()
				}
			}
		},
		[accept],
	)
	const register = useCallback((id: string, controller: WorkspacePaneController) => {
		controllers.current.set(id, controller)
		return () => {
			if (controllers.current.get(id) === controller) controllers.current.delete(id)
		}
	}, [])
	const prepare = useCallback(async (source: WorkspaceTabDrag) => {
		if (source.windowId !== current.current?.windowId) return // Source window receives its own authenticated preparation event.
		const controller = controllers.current.get(source.groupId)
		if (!controller) throw new Error('This conversation is still opening. Try moving it again.')
		if (!current.current?.outgoingTransfer) localMoves.current.add(source.groupId)
		try {
			await controller.prepare()
		} catch (error) {
			localMoves.current.delete(source.groupId)
			controller.resume()
			throw error
		}
	}, [])
	const cancelTransfer = useCallback(
		async (id: string, failure: unknown) => {
			report(failure)
			try {
				await action({ kind: 'cancel-transfer', transferId: id })
			} catch (error) {
				report(error)
			}
		},
		[action, report],
	)
	useEffect(() => {
		const outgoing = view?.outgoingTransfer
		if (!outgoing || outgoing.prepared || acknowledging.current.has(outgoing.id)) return
		const layout = view.layout.windows.find((item) => item.id === view.windowId)
		const group = workspaceGroups(layout?.root ?? null).find((item) =>
			item.tabs.includes(outgoing.tabId),
		)
		if (!group) return
		acknowledging.current.add(outgoing.id)
		void prepare({ windowId: view.windowId, groupId: group.id, tabId: outgoing.tabId })
			.then(async () => {
				if (!api.workspaceReady) throw new Error('This window cannot prepare a conversation.')
				accept(await api.workspaceReady(outgoing.id))
			})
			.catch((failure) => cancelTransfer(outgoing.id, failure))
			.finally(() => acknowledging.current.delete(outgoing.id))
	}, [view, prepare, accept, cancelTransfer])
	useEffect(() => {
		const outgoing = view?.outgoingTransfer
		for (const [id, controller] of controllers.current) {
			const layout = view?.layout.windows.find((item) => item.id === view.windowId)
			const ownsOutgoing = workspaceGroups(layout?.root ?? null).some(
				(group) => group.id === id && group.tabs.includes(outgoing?.tabId ?? ''),
			)
			if (!ownsOutgoing && !view?.closingWindow && !localMoves.current.has(id)) controller.resume()
		}
	}, [view])
	useEffect(() => {
		const closing = view?.closingWindow
		if (!closing || acknowledging.current.has(closing.id)) return
		acknowledging.current.add(closing.id)
		void Promise.all([...controllers.current.values()].map((controller) => controller.prepare()))
			.then(async () => {
				if (!api.workspaceCloseReady) throw new Error('This window cannot close safely.')
				await api.workspaceCloseReady(closing.id)
			})
			.catch(async (failure) => {
				report(failure)
				try {
					await action({ kind: 'cancel-close', closeId: closing.id })
				} catch (error) {
					report(error)
				}
			})
			.finally(() => acknowledging.current.delete(closing.id))
	}, [view, action, report])
	const ready = useCallback(
		(groupId: string, sessionId: string) => {
			const pending = current.current?.pendingTransfer
			if (
				!pending ||
				!pending.sourcePrepared ||
				pending.tabId !== sessionId ||
				acknowledging.current.has(pending.id)
			)
				return
			if (
				!workspaceGroups(pending.previewRoot).some(
					(group) => group.id === groupId && group.activeTabId === sessionId,
				)
			)
				return
			acknowledging.current.add(pending.id)
			void Promise.resolve()
				.then(async () => {
					if (!api.workspaceReady) throw new Error('This window cannot receive a conversation.')
					accept(await api.workspaceReady(pending.id))
				})
				.catch((failure) => cancelTransfer(pending.id, failure))
				.finally(() => acknowledging.current.delete(pending.id))
		},
		[accept, cancelTransfer],
	)
	// A terminal arrives with nothing to load: it is ready as soon as it is in front.
	useEffect(() => {
		const incoming = view?.pendingTransfer
		if (!incoming || !incoming.sourcePrepared || !isTerminalTabId(incoming.tabId)) return
		const group = workspaceGroups(incoming.previewRoot).find(
			(item) => item.activeTabId === incoming.tabId,
		)
		if (group) ready(group.id, incoming.tabId)
	}, [view, ready])
	const loadFailure = useCallback(
		(sessionId: string, failure: unknown) => {
			const pending = current.current?.pendingTransfer
			if (pending?.tabId === sessionId) void cancelTransfer(pending.id, failure)
		},
		[cancelTransfer],
	)
	const detach = useCallback(
		(groupId: string, tabId: string, bounds?: WorkspaceWindowBounds) => {
			const owner = current.current
			if (!owner) return
			setError('')
			void prepare({ windowId: owner.windowId, groupId, tabId })
				.then(() =>
					action({ kind: 'detach', sourceGroupId: groupId, tabId, ...(bounds ? { bounds } : {}) }),
				)
				.catch(report)
				.finally(() => {
					localMoves.current.delete(groupId)
					if (!current.current?.outgoingTransfer) controllers.current.get(groupId)?.resume()
				})
		},
		[action, prepare, report],
	)
	/** Where a split of this group would go, or what to say when the window has no room for one. */
	const planSplit = useCallback((groupId: string, requested: 'right' | 'bottom') => {
		const owner = current.current
		if (!owner) return undefined
		const canvas = document.querySelector<HTMLElement>('.workspace-canvas')
		const sidebar = document.querySelector<HTMLElement>('[data-app-sidebar]')
		// Below 768 px the sidebar is a drawer over the page: closing it gives the panes no room.
		const docked = !window.matchMedia('(max-width: 767px)').matches
		const sidebarWidth = sideCollapsedRef.current || !docked ? 0 : (sidebar?.offsetWidth ?? 0)
		const available = { width: canvas?.clientWidth ?? 0, height: canvas?.clientHeight ?? 0 }
		let position = requested
		let room = workspaceSplitRoom(available, position, sidebarWidth)
		// Two panes side by side need more width than this window has: stack them, as the canvas
		// does for any side-by-side panes that stop fitting.
		if (position === 'right' && room === 'too-small') {
			const stacked = workspaceSplitRoom(available, 'bottom', sidebarWidth)
			if (stacked === 'fits') {
				position = 'bottom'
				room = stacked
			}
		}
		if (room === 'too-small') {
			return 'This window is too narrow to split. Make it wider, or open a new window.'
		}
		// The canvas has room for two panes, but the pane being split may not: judge the pane itself,
		// as the main process will, so a refusal reads as "too small" and not as a changed workspace.
		const root = owner.layout.windows.find((item) => item.id === owner.windowId)?.root ?? null
		const canvasSize = {
			width:
				(canvas?.clientWidth ?? 0) +
				(room === 'collapse-sidebar' ? (sidebar?.offsetWidth ?? 0) : 0),
			height: canvas?.clientHeight ?? 0,
		}
		if (!workspaceSplitFits(root, groupId, position, canvasSize)) {
			const stacked = workspaceSplitFits(root, groupId, 'bottom', {
				width: canvas?.clientWidth ?? 0,
				height: canvasSize.height,
			})
			if (position === 'right' && stacked) {
				position = 'bottom'
				room = 'fits'
			} else {
				return 'This window is too small to split here. Make it larger, or open a new window.'
			}
		}
		return { position, room, sidebar, canvas }
	}, [])
	const holdsTab = useCallback((groupId: string, tabId: string) => {
		const owner = current.current
		const root = owner?.layout.windows.find((item) => item.id === owner.windowId)?.root ?? null
		return workspaceGroups(root).some((group) => group.id === groupId && group.tabs.includes(tabId))
	}, [])
	/** `sourceGroupId`: the pane that holds the tab, when it is not the one being split. */
	const split = useCallback(
		async (
			groupId: string,
			tabId: string,
			requested: 'right' | 'bottom',
			sourceGroupId = groupId,
			/** The tab is in no pane yet: it joins this one, behind the tab in front, to be split off. */
			joining = false,
		): Promise<boolean> => {
			const owner = current.current
			const plan = planSplit(groupId, requested)
			if (!owner || !plan) return false
			if (typeof plan === 'string') {
				tell(plan)
				return false
			}
			const { position, room, sidebar, canvas } = plan
			// The panes keep a readable width, so a docked sidebar steps aside instead of the page scrolling sideways.
			if (room === 'collapse-sidebar') {
				setSideCollapsed(true)
				try {
					viewState.setItem('namzu.sidebar-collapsed', 'true')
				} catch {
					/* The sidebar stays closed for this window. */
				}
			}
			const width =
				(canvas?.clientWidth ?? 0) + (room === 'collapse-sidebar' ? (sidebar?.offsetWidth ?? 0) : 0)
			try {
				// Saving comes first: a pane that cannot save its draft is left as it was.
				await prepare({ windowId: owner.windowId, groupId: sourceGroupId, tabId })
				if (joining) await action({ kind: 'open', tabId, groupId, keepFront: true })
				await action({
					kind: 'move',
					sourceWindowId: owner.windowId,
					sourceGroupId,
					targetWindowId: owner.windowId,
					targetGroupId: groupId,
					tabId,
					position,
					size: { width, height: canvas?.clientHeight ?? 0 },
				})
				return true
			} catch (failure) {
				report(failure)
				// The host can refuse the split: the tab added for it goes again.
				if (joining && holdsTab(groupId, tabId))
					await action({ kind: 'close', groupId, tabId }).catch(report)
				return false
			} finally {
				localMoves.current.delete(sourceGroupId)
				controllers.current.get(sourceGroupId)?.resume()
			}
		},
		[action, holdsTab, planSplit, prepare, report, tell],
	)
	/**
	 * A sidebar row Cmd-clicked or Alt-clicked: its conversation gets a window of its own, or goes
	 * to the pane on the right. One that is already in a window or in front of a pane comes forward.
	 */
	const openElsewhere = useCallback(
		async (fromGroupId: string, view: ConversationView, where: 'window' | 'right') => {
			const owner = current.current
			if (!owner) return
			setError('')
			const tabId = view.id
			const root = owner.layout.windows.find((item) => item.id === owner.windowId)?.root ?? null
			const groups = workspaceGroups(root)
			const held = groups.find((group) => group.tabs.includes(tabId))
			if (where === 'window' && held) return detach(held.id, tabId)
			const away =
				!held &&
				owner.layout.windows.some((item) =>
					workspaceGroups(item.root).some((group) => group.tabs.includes(tabId)),
				)
			// The pane opens it as it would from a click of its own, so a page over the pane is left
			// and a pane without a strip of tabs keeps only what it shows.
			const show = (groupId: string) => controllers.current.get(groupId)?.show(view)
			try {
				if (where === 'window' || away) {
					await action({ kind: 'open-window', tabId })
					return
				}
				if (held && held.activeTabId === tabId) return show(held.id)
				const origin = groups.find((group) => group.id === fromGroupId) ?? groups[0]
				const groupId = origin?.id ?? fromGroupId
				const beside = rightPane(groupId)
				const right = groups.find((group) => group.id === beside)
				if (right) {
					if (held && held.id !== right.id) {
						await prepare({ windowId: owner.windowId, groupId: held.id, tabId })
						try {
							await action({
								kind: 'move',
								sourceWindowId: owner.windowId,
								sourceGroupId: held.id,
								targetWindowId: owner.windowId,
								targetGroupId: right.id,
								tabId,
								position: 'center',
							})
						} finally {
							localMoves.current.delete(held.id)
							controllers.current.get(held.id)?.resume()
						}
					}
					return show(right.id)
				}
				// With nothing else to keep on the left, the conversation opens where it is.
				if (!origin?.tabs.some((id) => id !== tabId)) return show(groupId)
				// Said before the conversation joins the pane, so a refused split changes nothing.
				const plan = planSplit(groupId, 'right')
				if (typeof plan === 'string') return tell(plan)
				// Picking a conversation ends the home-screen start; a refused split picks nothing.
				setStartAtHome(false)
				await split(groupId, tabId, 'right', held?.id, !held)
			} catch (failure) {
				report(failure)
			}
		},
		[action, detach, planSplit, prepare, report, split, tell],
	)
	const paneFocus = useCallback(
		(groupId: string) => {
			const owner = current.current
			if (!owner || owner.pendingTransfer) return
			const windowLayout = owner.layout.windows.find((item) => item.id === owner.windowId)
			setLocalFocus(groupId)
			if (windowLayout?.root && windowLayout.focusedGroupId !== groupId)
				void action({ kind: 'focus', groupId }).catch(report)
		},
		[action, report],
	)
	const shellState = useCallback((state: { page: string }) => setPage(state.page), [])
	const canonical = view?.layout.windows.find((item) => item.id === view.windowId)
	const pending = view?.pendingTransfer
	const preview =
		canonical && pending?.sourcePrepared ? { ...canonical, root: pending.previewRoot } : canonical
	const groups = workspaceGroups(preview?.root ?? null)
	// A terminal's view lives as long as its tab is in this window; one that left takes its view with it.
	const terminalIdsHere = groups
		.flatMap((group) => group.tabs)
		.filter(isTerminalTabId)
		.join(' ')
	useEffect(() => {
		if (!view) return
		const bridge = terminalApi(api)
		if (!bridge) return
		terminalSessions(bridge).retain(new Set(terminalIdsHere ? terminalIdsHere.split(' ') : []))
	}, [view, terminalIdsHere])
	const incomingGroup = pending && groups.find((group) => group.tabs.includes(pending.tabId))
	const focused =
		incomingGroup?.id ??
		(groups.some((group) => group.id === localFocus) ? localFocus : preview?.focusedGroupId) ??
		view?.homeGroupId
	const activeFrozen =
		!!view?.closingWindow ||
		!!pending ||
		(!!view?.outgoingTransfer &&
			groups.some(
				(group) => group.id === focused && group.tabs.includes(view.outgoingTransfer?.tabId ?? ''),
			))
	const content = (
		<div className="app workspace-host" data-sidebar-collapsed={sideCollapsed} data-page={page}>
			<div className="window-drag-layer" aria-hidden="true" />
			<div ref={setShell} className="workspace-shell" inert={activeFrozen} />
			<div className="workspace-stage">
				{error && (
					<div className="workspace-window-error" role="alert">
						<span>{error}</span>
						<span className="workspace-window-error-actions">
							{retryable && (
								<button
									type="button"
									onClick={() => {
										setError('')
										void refresh().catch(report)
									}}
								>
									Try again
								</button>
							)}
							<button type="button" aria-label="Dismiss error" onClick={() => setError('')}>
								Dismiss
							</button>
						</span>
					</div>
				)}
				{view && preview && (
					<WorkspaceCanvas
						windowLayout={{ ...preview, focusedGroupId: focused ?? null }}
						emptyGroupId={view.homeGroupId}
						onPaneFocus={paneFocus}
						onAction={async (value) => {
							try {
								return await action(value)
							} finally {
								if (
									value.kind === 'move' &&
									(!value.sourceWindowId || value.sourceWindowId === view.windowId)
								) {
									localMoves.current.delete(value.sourceGroupId)
									controllers.current.get(value.sourceGroupId)?.resume()
								}
							}
						}}
						onPrepareMove={prepare}
						onError={report}
						busy={!!view.closingWindow || !!pending || !!view.outgoingTransfer}
						renderPane={(pane) => {
							const remembered = rememberConversation(lastConversation.current.get(pane.id), pane)
							if (remembered) lastConversation.current.set(pane.id, remembered)
							else lastConversation.current.delete(pane.id)
							const parts = splitTerminalGroup(pane, remembered)
							const group = parts.group
							return (
								<App
									group={group}
									terminals={
										api.openTerminal
											? {
													tabs: terminalTabs,
													order: parts.order,
													...(parts.activeTerminalId ? { activeId: parts.activeTerminalId } : {}),
												}
											: undefined
									}
									windowId={view.windowId}
									focused={focused === group.id}
									shell={shell}
									frozen={
										!!view.closingWindow ||
										!!pending ||
										(!!view.outgoingTransfer && group.tabs.includes(view.outgoingTransfer.tabId))
									}
									appearance={appearance}
									startAtHome={startAtHome}
									update={update}
									onAppearanceChange={setAppearance}
									sideCollapsed={sideCollapsed}
									onSideCollapsedChange={setSideCollapsed}
									onShellState={shellState}
									onAction={action}
									registerController={register}
									onReady={ready}
									onLoadFailure={loadFailure}
									onComputerFocus={syncComputerFocus}
									onDetach={detach}
									onSplit={split}
									onOpenElsewhere={openElsewhere}
								/>
							)
						}}
					/>
				)}
			</div>
			{updateState.status === 'installing' && (
				<UpdateDialog
					state={updateState}
					returnFocus={() => document.querySelector<HTMLElement>('.composer-input')}
				/>
			)}
		</div>
	)
	return (
		<EngineDeliveryContext.Provider value={engineDelivery}>
			<EngineUpdatesContext.Provider value={engineUpdates}>{content}</EngineUpdatesContext.Provider>
		</EngineDeliveryContext.Provider>
	)
}
