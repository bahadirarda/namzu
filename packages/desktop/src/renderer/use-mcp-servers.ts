import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
	ConnectorToolChoice,
	ConnectorToolEffect,
	ConnectorToolsView,
} from '../shared/connector-tools-protocol.js'
import type { DesktopApi, McpServersView } from '../shared/protocol.js'
import { waitingServers } from './mcp-servers-model.js'
import { plainErrorText } from './plain-error.js'
import { PLUGINS_CHANGED_EVENT } from './plugin-create.js'

type Bridge = Pick<
	DesktopApi,
	| 'mcpServers'
	| 'approveMcpServers'
	| 'startMcpSignIn'
	| 'mcpSignInStatus'
	| 'cancelMcpSignIn'
	| 'mcpServerAction'
	| 'connectorTools'
	| 'setConnectorToolChoice'
	| 'setConnectorSkills'
	| 'revealToolServerLog'
	| 'revealToolServerConfig'
>

export interface McpRowActions {
	projectId: string
	start(name: string): Promise<{ attemptId: string; expiresAt: number }>
	status: NonNullable<DesktopApi['mcpSignInStatus']>
	cancel: NonNullable<DesktopApi['cancelMcpSignIn']>
	run(name: string, action: 'test' | 'logout'): Promise<McpServersView | null>
	/** Absent where the engine cannot list a connector's tools. */
	tools?(name: string): Promise<ConnectorToolsView>
	toolChoice?(
		name: string,
		effect: ConnectorToolEffect,
		tools: ConnectorToolChoice[],
	): Promise<void>
	skills?(name: string, on: boolean): Promise<void>
}

export interface McpServersControls {
	rowActions?: McpRowActions
	view?: McpServersView
	loading: boolean
	error?: string
	approving: boolean
	supported: boolean
	/** Approves every waiting server as listed, or only the named one. */
	approve: (only?: string) => Promise<void>
	/** Reads the list again, for after the person's own servers change; resolves with what it read. */
	reload?: () => unknown
	/** Opens one server's log; rejects with a sentence for the person when there is none. */
	viewLogs?: (name: string) => Promise<void>
	/** Shows the settings file in the file manager. */
	editConfig?: () => Promise<void>
}

/** What was last read, and for which project: a list never shows under another project's name. */
export interface McpServersRead {
	projectId: string
	view?: McpServersView
	error?: string
	loading: boolean
}

/** The read that belongs to `projectId`, or nothing yet when the last one was for another project. */
export function readFor(
	read: McpServersRead | undefined,
	projectId: string | undefined,
): McpServersRead | undefined {
	return read && read.projectId === projectId ? read : undefined
}

/**
 * Reads a project's tool servers. Only the newest read may answer. A read for a project other than
 * the one on screen starts empty; a read of the same project (the window coming back into focus)
 * keeps what is shown until the answer replaces it.
 */
export class McpServersReader {
	private latest = 0
	private current: McpServersRead | undefined
	constructor(
		private readonly read: (projectId: string) => Promise<McpServersView | null>,
		private readonly publish: (read: McpServersRead) => void,
	) {}
	load(projectId: string): Promise<McpServersView | undefined> {
		const mine = ++this.latest
		const same = this.current?.projectId === projectId
		this.set({
			projectId,
			loading: true,
			...(same && this.current?.view ? { view: this.current.view } : {}),
		})
		return this.read(projectId).then(
			(next) => {
				if (this.latest === mine)
					this.set({ projectId, loading: false, ...(next ? { view: next } : {}) })
				return next ?? undefined
			},
			(failure) => {
				if (this.latest !== mine) return undefined
				const keep = same && this.current?.view ? { view: this.current.view } : {}
				this.set({
					projectId,
					loading: false,
					error: plainErrorText(failure, 'read the connectors'),
					...keep,
				})
				return undefined
			},
		)
	}
	/** An answer from elsewhere (an approval) replaces what is shown for that project. */
	replace(projectId: string, view: McpServersView | null): void {
		this.latest++
		this.set({ projectId, loading: false, ...(view ? { view } : {}) })
	}
	stop(): void {
		this.latest++
	}
	private set(next: McpServersRead): void {
		this.current = next
		this.publish(next)
	}
}

/** The open project's tool servers, read when the page opens, again when the window regains focus, and after an approval. */
export function useMcpServers(
	api: Bridge | undefined,
	projectId: string | undefined,
): McpServersControls {
	const [stored, setStored] = useState<McpServersRead>()
	const [approveError, setApproveError] = useState<string>()
	const [approving, setApproving] = useState(false)
	const live = useRef(true)
	const supported = Boolean(api?.mcpServers && projectId)
	const read = api?.mcpServers
	const reader = useMemo(
		() => (read ? new McpServersReader((id) => read(id), setStored) : undefined),
		[read],
	)
	useEffect(() => {
		live.current = true
		return () => {
			live.current = false
		}
	}, [])
	useEffect(() => {
		setApproveError(undefined)
		if (!reader || !projectId) return
		reader.load(projectId)
		const refresh = () => reader.load(projectId)
		window.addEventListener('focus', refresh)
		// A plugin turned on, off or removed brings or takes its connectors.
		window.addEventListener(PLUGINS_CHANGED_EVENT, refresh)
		return () => {
			window.removeEventListener('focus', refresh)
			window.removeEventListener(PLUGINS_CHANGED_EVENT, refresh)
			reader.stop()
		}
	}, [reader, projectId])
	const shownRead = readFor(stored, projectId)
	const view = shownRead?.view
	const approve = useCallback(
		async (only?: string) => {
			const shown = waitingServers(view).filter((server) => !only || server.name === only)
			if (!api?.approveMcpServers || !projectId || !reader || shown.length === 0) return
			setApproving(true)
			setApproveError(undefined)
			try {
				const next = await api.approveMcpServers(projectId, shown)
				if (!live.current) return
				reader.replace(projectId, next ?? null)
			} catch (failure) {
				if (live.current) setApproveError(plainErrorText(failure, 'approve the connector'))
			} finally {
				if (live.current) setApproving(false)
			}
		},
		[api, projectId, reader, view],
	)
	const { startMcpSignIn, mcpSignInStatus, cancelMcpSignIn, mcpServerAction } = api ?? {}
	const { connectorTools, setConnectorToolChoice, setConnectorSkills } = api ?? {}
	const rowActions =
		view?.actionsSupported &&
		projectId &&
		startMcpSignIn &&
		mcpSignInStatus &&
		cancelMcpSignIn &&
		mcpServerAction
			? {
					projectId,
					start: (name: string) => startMcpSignIn(projectId, name),
					status: mcpSignInStatus,
					cancel: cancelMcpSignIn,
					run: (name: string, action: 'test' | 'logout') =>
						mcpServerAction(projectId, name, action),
					...(view.toolsSupported && connectorTools && setConnectorToolChoice && setConnectorSkills
						? {
								tools: (name: string) => connectorTools(projectId, name),
								toolChoice: (
									name: string,
									effect: ConnectorToolEffect,
									tools: ConnectorToolChoice[],
								) => setConnectorToolChoice(projectId, name, effect, tools),
								skills: (name: string, on: boolean) => setConnectorSkills(projectId, name, on),
							}
						: {}),
				}
			: undefined
	return {
		rowActions,
		view,
		loading: supported && (shownRead?.loading ?? true),
		error: approveError ?? shownRead?.error,
		approving,
		supported,
		approve,
		reload: () => (reader && projectId ? reader.load(projectId) : undefined),
		...(api?.revealToolServerLog ? { viewLogs: api.revealToolServerLog } : {}),
		...(api?.revealToolServerConfig ? { editConfig: api.revealToolServerConfig } : {}),
	}
}
