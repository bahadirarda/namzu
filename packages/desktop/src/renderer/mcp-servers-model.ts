import type { UserMcpServerChange, UserMcpServerView } from '../shared/config-lists-protocol.js'
import type { McpServerView, McpServersView } from '../shared/protocol.js'
import {
	type ConnectorDraft,
	HEADER_NAME,
	HEADER_REFERENCE,
	type HeaderDraft,
	connectorChange,
} from './customize-actions-model.js'

const WHERE: Record<McpServerView['origin'], string> = {
	'your-config': 'Your own settings',
	'this-project': 'This project’s settings',
	'project-file': '.mcp.json in this project',
	plugin: 'Plugin',
}

/** What a server with no switch is set by. */
export const SET_OUTSIDE = 'Set by your organisation or this launch'

/** Where a server is set, as the person would name it: a plugin's by its name. */
export function serverSourceLabel(
	server: Pick<McpServerView, 'origin' | 'plugin' | 'profile' | 'fixed'>,
): string {
	if (server.fixed) return SET_OUTSIDE
	if (server.profile) return `Your ${server.profile} profile`
	return server.origin === 'plugin' && server.plugin
		? `Plugin ${server.plugin}`
		: WHERE[server.origin]
}

const STATE: Record<McpServerView['state'], string> = {
	connected: 'Connected',
	waiting: 'Waiting for your approval',
	failed: 'Failed',
	idle: 'Not connected right now',
	'needs-setup': 'Needs setup',
}

/** An ask for the add form, held until a form is there to take it. */
export const ADD_CONNECTOR_EVENT = 'namzu:add-connector'
let addConnectorPending = false

/** Asks for the add form, now or once it is on screen. */
export function requestAddConnector(): void {
	addConnectorPending = true
	if (typeof window !== 'undefined') window.dispatchEvent(new Event(ADD_CONNECTOR_EVENT))
}

/** True once for each ask, so one ask opens one form. */
export function takeAddConnector(): boolean {
	const asked = addConnectorPending
	addConnectorPending = false
	return asked
}

export function mcpRowActions(
	server: Pick<McpServerView, 'state' | 'needsAuthorization' | 'hasSignIn'>,
) {
	// A server still waiting for a yes, or for its setup, is not contacted.
	const reachable = server.state !== 'waiting' && server.state !== 'needs-setup'
	return {
		/** Every server has a log to open: what it printed and why it could not start. */
		logs: true,
		signIn: server.state === 'failed' && server.needsAuthorization === true,
		/** Checking a connection, and trying a broken one again, is one button that is always there. */
		test: reachable,
		signOut: reachable && server.hasSignIn === true,
	}
}

export interface McpServerRowView {
	actions: ReturnType<typeof mcpRowActions>
	name: string
	origin: McpServerView['origin']
	/** The person's profile that defines it, not their file's own entry. */
	profile?: string
	where: string
	state: McpServerView['state']
	stateLabel: string
	/** The command or address, when the engine named one. */
	detail?: string
	/** Why it failed, in the engine's own words. */
	reason?: string
	/** The names of the variables or headers it is given, as one line. Never their values. */
	variables?: string
	/** The person turned it off. */
	off?: boolean
}

export function mcpServerRowView(server: McpServerView): McpServerRowView {
	return {
		actions: mcpRowActions(server),
		name: server.name,
		origin: server.origin,
		...(server.profile ? { profile: server.profile } : {}),
		where: serverSourceLabel(server),
		state: server.state,
		stateLabel:
			server.state === 'failed' && server.needsAuthorization
				? 'Needs sign-in'
				: server.off
					? 'Off'
					: STATE[server.state],
		...(server.off ? { off: true } : {}),
		...(server.detail ? { detail: server.detail } : {}),
		...((server.state === 'failed' || server.state === 'needs-setup') && server.reason
			? { reason: server.reason }
			: {}),
		...(server.variables && server.variables.length > 0
			? { variables: variablesLine(server.variables) }
			: {}),
	}
}

/** The variable or header names a server is given, for one line under it: names only. */
export function variablesLine(names: readonly string[]): string {
	const shown = names.slice(0, 6)
	const more = names.length - shown.length
	return `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/** The words of the log and settings-file buttons. */
export const VIEW_LOGS = 'View logs'
export const EDIT_CONFIG = 'Edit config'
export const NO_TOOL_SERVERS = 'No connectors added'
/** Said when a log or the settings file could not be opened and the engine gave no reason. */
export const LOG_NOT_OPENED = 'The log could not be opened. Try again.'
export const CONFIG_NOT_OPENED = 'The settings file could not be shown. Try again.'

/**
 * The servers waiting on a yes, each with what the approval is bound to. One that is switched off
 * would not start anyway, and is not asked about until it is on.
 */
export function waitingServers(view: McpServersView | undefined) {
	return (view?.servers ?? []).flatMap((server) =>
		server.state === 'waiting' && server.fingerprint && !server.off
			? [{ name: server.name, fingerprint: server.fingerprint }]
			: [],
	)
}

/**
 * What each waiting plugin server will reach and send, one line each: a remote server is not a
 * program, so the approval says which address it contacts and which environment variables go in its headers.
 */
export function pluginWaitingNotes(view: McpServersView | undefined): string[] {
	return (view?.servers ?? [])
		.filter((server) => server.state === 'waiting' && server.origin === 'plugin' && !server.off)
		.map((server) => {
			const reach = server.detail ? ` reaches ${server.detail}` : ' is a remote server'
			const sends =
				server.sends && server.sends.length > 0
					? ` and sends headers read from ${server.sends.join(', ')}`
					: ''
			return `${server.name} (plugin ${server.plugin ?? 'unknown'})${reach}${sends}.`
		})
}

export function approveLabel(count: number): string {
	return count === 1 ? 'Approve this connector' : `Approve these ${count} connectors`
}

/** What the group says under its title: where the list comes from and what can be changed here. */
export function mcpServersNote(projectName: string | undefined): string {
	return `${projectName ? `The connectors for “${projectName}”.` : 'The connectors for the open project.'} You can add, change and remove the ones in your own settings; a project’s own are approved on the Plugins page and changed in the project.`
}

/** What the Tool servers row says while no project is open. */
export const OPEN_A_PROJECT_FOR_SERVERS = 'Open a project to see its connectors.'

/** Said under the form and the list: what is kept and never shown. */
export function variablesNote(file: string | undefined): string {
	return `Variables and headers are edited in the file${file ? `: ${file}` : ''}.`
}

/** What a server in the user's file starts or reaches, for the list: the command, or the address. */
export function userServerDetail(server: UserMcpServerView): string | undefined {
	if (server.kind === 'command') return server.command
	if (server.kind === 'address' && server.origin) return server.origin
	if (server.kind === 'address' && server.url) {
		try {
			return new URL(server.url).origin
		} catch {
			return undefined
		}
	}
	return undefined
}

/** What the person is typing for one server. */
export interface ServerDraft {
	mode: 'add' | 'edit'
	name: string
	kind: 'command' | 'address'
	command: string
	args: string[]
	url: string
	/** An address only, when adding: one header whose value is read from an environment variable. */
	header?: HeaderDraft
}

export const emptyDraft = (): ServerDraft => ({
	mode: 'add',
	name: '',
	kind: 'command',
	command: '',
	args: [],
	url: '',
})

export function draftFor(server: UserMcpServerView): ServerDraft {
	return {
		mode: 'edit',
		name: server.name,
		kind: server.kind === 'address' ? 'address' : 'command',
		command: server.command ?? '',
		args: [...(server.args ?? [])],
		url: server.url ?? '',
	}
}

/** The header to send: only when adding an address, and only once either box holds something. */
function typedHeader(draft: ServerDraft): HeaderDraft | undefined {
	const header = draft.header
	return draft.mode === 'add' &&
		draft.kind === 'address' &&
		header &&
		(header.name.trim() !== '' || header.value.trim() !== '')
		? header
		: undefined
}

/** What is sent: a command with its arguments, or an address, never both. The engine checks the rest. */
export function changeFromDraft(draft: ServerDraft): UserMcpServerChange {
	const header = typedHeader(draft)
	if (header)
		return connectorChange({
			name: draft.name,
			url: draft.url,
			auth: 'header',
			header,
		} satisfies ConnectorDraft)
	return {
		mode: draft.mode,
		name: draft.name.trim(),
		...(draft.kind === 'command'
			? {
					command: draft.command.trim(),
					...(draft.args.length > 0 ? { args: draft.args } : {}),
				}
			: { url: draft.url.trim() }),
	}
}

/** What is missing before anything is sent. The engine refuses a wrong name or address in its own words. */
export function draftMissing(draft: ServerDraft): string | undefined {
	if (draft.name.trim() === '') return 'Name the connector.'
	if (draft.kind === 'command' && draft.command.trim() === '') return 'Enter the command to run.'
	if (draft.kind === 'address' && draft.url.trim() === '') return 'Enter the server’s address.'
	const header = typedHeader(draft)
	if (header) return headerProblem(header)
	return undefined
}

/** What is wrong with a typed header: its value is a reference, so no secret is stored. */
export function headerProblem(header: HeaderDraft): string | undefined {
	if (!HEADER_NAME.test(header.name.trim())) return 'Name the header.'
	if (!HEADER_REFERENCE.test(header.value.trim()))
		return 'A header value is written as an environment reference such as ${EXAMPLE_TOKEN}, so no secret is stored here.'
	return undefined
}

/** The question asked before a server's command is saved, as the dialog words it. */
export function serverConfirmationCopy(message: string) {
	return {
		title: 'Let this connector run a program?',
		description: message,
		confirm: 'Save connector',
		cancel: 'Cancel',
	}
}
