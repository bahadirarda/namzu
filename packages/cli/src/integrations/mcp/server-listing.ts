import { isDeepStrictEqual } from 'node:util'

import { customisationLocked } from '../../config/customisation-lock.js'
import {
	type ConfigToolServers,
	type LoadConfigOptions,
	loadConfigWithProvenance,
	pendingProjectMcpServers,
	waitsForApproval,
} from '../../config/load.js'
import { resolveNamzuHome } from '../state/home.js'
import { approveShownMcpServers, fingerprintMcpServer } from './project-approval.js'
import type { FailedMcpServer, McpServerSpec } from './servers.js'
import { readMcpSwitches } from './switch.js'
import { summarizeUserMcpServer } from './user-config.js'

/** Where a tool server is defined, as the person would name it. */
export type McpServerOrigin = 'your-config' | 'this-project' | 'project-file' | 'plugin'

/**
 * What is known about one server right now. `idle` means it is configured and approved and no
 * conversation in this project has started it yet; Namzu starts servers with the first conversation.
 */
export type McpServerState = 'connected' | 'waiting' | 'failed' | 'idle' | 'needs-setup'

export interface McpServerRow {
	readonly name: string
	readonly origin: McpServerOrigin
	readonly state: McpServerState
	/**
	 * Only on origin `your-config`: the profile of the person's file that defines it. Such a server
	 * is not the file's own entry of the same name, which editing or removing would change.
	 */
	readonly profile?: string
	/** The plugin a server comes from, for the source "Plugin <name>". Only on origin `plugin`. */
	readonly plugin?: string
	/** Why a server failed or needs setup, phrased for one line. Only on `failed` and `needs-setup`. */
	readonly reason?: string
	readonly needsAuthorization?: boolean
	readonly hasSignIn?: boolean
	/** What it starts or reaches: a command name or a web origin, never arguments, headers or secrets. */
	readonly detail?: string
	/** Only on `waiting`: what an approval is bound to. It comes back with the approval. */
	readonly fingerprint?: string
	/** The names of the variables (a program) or headers (an address) it is given. Never their values. */
	readonly variables?: readonly string[]
	/** Only on a plugin's `waiting` server: the environment variables its headers will send. */
	readonly sends?: readonly string[]
	/** The person turned it off: nothing starts it until they turn it on. */
	readonly off?: true
	/** Set outside the person's settings (the organisation, this launch): it has no switch. */
	readonly fixed?: true
	/** Its switch is not one folder's: turning it off turns it off in every project. */
	readonly everywhere?: true
}

export interface McpServerListing {
	readonly servers: readonly McpServerRow[]
	/**
	 * Set when the configuration could not be read, and the list is then empty; or when the list of
	 * switches could not be read, and every server is then off.
	 */
	readonly error?: string
}

export interface LiveMcpStatus {
	readonly connected: readonly string[]
	/**
	 * The definition each connected server was started from. A server every conversation holds
	 * under other settings than the ones now is not shown connected: that says nothing of these.
	 */
	readonly connectedAs?: readonly { readonly name: string; readonly spec: McpServerSpec }[]
	/**
	 * `config` is the server's settings as they were when it failed. A failure whose settings have
	 * since changed is not shown: it says nothing about the new settings.
	 */
	readonly failed: readonly (FailedMcpServer & { readonly config?: string })[]
}

const ONE_LINE = /[\r\n\t]+/g
const clip = (value: string, max: number) => value.replace(ONE_LINE, ' ').trim().slice(0, max)

/** The names, never the values, of the variables or headers a server is configured with. */
function variableNamesOf(name: string, spec: unknown): readonly string[] {
	const summary = summarizeUserMcpServer({ name, spec })
	const names = summary.transport === 'http' ? summary.headerNames : summary.envNames
	return [...new Set(names ?? [])].slice(0, 20).map((entry) => clip(entry, 64))
}

function detailOf(name: string, spec: unknown): string | undefined {
	const summary = summarizeUserMcpServer({ name, spec })
	const text = summary.transport === 'http' ? summary.endpoint : summary.command
	return text ? clip(text, 200) : undefined
}

/**
 * Every tool server this project knows, with its state: the user's own, the project's settings,
 * and the project's `.mcp.json` (which waits for approval before it starts). Reads files only;
 * the live status comes from whichever conversations are open in this project.
 */
export function listMcpServers(options: {
	readonly cwd: string
	readonly live: LiveMcpStatus
	readonly configOptions?: LoadConfigOptions
	readonly decorate?: (row: McpServerRow, spec: McpServerSpec) => McpServerRow
}): McpServerListing {
	const { cwd, live } = options
	let effective: Record<string, unknown>
	let declared: Record<string, unknown>
	let pending: readonly string[]
	let servers: ConfigToolServers | undefined
	try {
		const loaded = loadConfigWithProvenance({ ...options.configOptions, cwd })
		servers = loaded.toolServers
		effective = servers?.declared ?? {}
		// Under the managed customisation lock the person's and the project's servers are not used,
		// so none is listed as waiting to start.
		const locked = customisationLocked('servers')
		const split = locked ? { declared: {}, pending: [] } : pendingProjectMcpServers({ cwd })
		declared = split.declared as Record<string, unknown>
		pending = split.pending
	} catch (error) {
		return {
			servers: [],
			error: clip(error instanceof Error ? error.message : 'The settings could not be read.', 300),
		}
	}
	const failures = new Map<string, string>()
	for (const item of live.failed) {
		const now = effective[item.name]
		if (item.config !== undefined && item.config !== JSON.stringify(now ?? null)) continue
		failures.set(item.name, item.reason)
	}
	const connected = new Set(live.connected)
	for (const [name, spec] of Object.entries(effective)) {
		const held = live.connectedAs?.filter((entry) => entry.name === name) ?? []
		if (held.length > 0 && !held.some((entry) => isDeepStrictEqual(entry.spec, spec)))
			connected.delete(name)
	}
	const turnedOff = new Set(servers?.off)
	const rows: McpServerRow[] = []
	for (const [name, spec] of Object.entries(effective)) {
		const detail = detailOf(name, spec)
		const variables = variableNamesOf(name, spec)
		const origin = servers?.origins[name] ?? 'this-project'
		const off = turnedOff.has(name)
		// What an open conversation still holds says nothing about a server that is off.
		const failure = off ? undefined : failures.get(name)
		const scope = servers?.scopes[name]
		const row: McpServerRow = {
			name,
			origin: origin === 'fixed' ? 'this-project' : origin,
			state: failure !== undefined ? 'failed' : !off && connected.has(name) ? 'connected' : 'idle',
			...(failure !== undefined ? { reason: clip(failure, 300) } : {}),
			...(detail ? { detail } : {}),
			...(variables.length > 0 ? { variables } : {}),
			...(off ? { off } : {}),
			...(origin === 'fixed' ? { fixed: true } : {}),
			...(scope?.origin === 'your-config' ? { everywhere: true } : {}),
			...(scope?.origin === 'your-config' && scope.profile !== undefined
				? { profile: scope.profile }
				: {}),
		}
		rows.push(options.decorate?.(row, spec as McpServerSpec) ?? row)
	}
	const switches = readMcpSwitches(resolveNamzuHome())
	for (const name of pending) {
		if (!waitsForApproval(servers, name)) continue
		const detail = detailOf(name, declared[name])
		rows.push({
			name,
			origin: 'project-file',
			state: 'waiting',
			fingerprint: fingerprintMcpServer(declared[name]),
			...(detail ? { detail } : {}),
			...(switches.isOff({ origin: 'project-file', folder: cwd }, name)
				? { off: true as const }
				: {}),
		})
	}
	const problem = servers?.problem
	return { servers: rows, ...(problem ? { error: clip(problem, 300) } : {}) }
}

/**
 * Approve servers the person was shown waiting, through the same record `namzu mcp approve`
 * writes. An entry that changed since it was listed does not match its fingerprint and stays
 * waiting.
 */
export function approveListedMcpServers(
	cwd: string,
	shown: readonly { readonly name: string; readonly fingerprint: string }[],
): readonly string[] {
	return approveShownMcpServers(resolveNamzuHome(), cwd, shown)
}
