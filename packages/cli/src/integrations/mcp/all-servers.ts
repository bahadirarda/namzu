import { type LoadConfigOptions, loadConfig, loadConfigWithProvenance } from '../../config/load.js'
import type { PluginConfig } from '../../config/schema.js'
import { resolveNamzuHome } from '../state/home.js'
import {
	type PluginRemoteLive,
	pluginRemoteRows,
	readFolderRemoteServers,
} from './plugin-remote.js'
import { approveShownPluginMcpServers } from './project-approval.js'
import {
	type LiveMcpStatus,
	type McpServerListing,
	type McpServerRow,
	approveListedMcpServers,
	listMcpServers,
} from './server-listing.js'
import { pluginSwitchOf, readMcpSwitches, setMcpServerSwitch } from './switch.js'
import { readUserMcpServers } from './user-config.js'

/**
 * Every tool server this folder knows: the user's own, the project's, and the
 * remote servers of the installed plugins that are on. Reads files only.
 */
export async function listAllMcpServers(options: {
	readonly cwd: string
	readonly live: LiveMcpStatus
	readonly configOptions?: LoadConfigOptions
	readonly plugins: PluginConfig | undefined
	readonly decorate?: Parameters<typeof listMcpServers>[0]['decorate']
}): Promise<McpServerListing> {
	const base = listMcpServers(options)
	const remote = await readFolderRemoteServers({ cwd: options.cwd, plugins: options.plugins })
	if (remote.servers.length === 0) return base
	const live: PluginRemoteLive = {
		connected: options.live.connected,
		failed: options.live.failed.map(({ name, reason }) => ({ name, reason })),
	}
	// A name the person's own settings use is theirs; the plugin's server of that name is not listed.
	const taken = new Set(base.servers.map((row) => row.name))
	const rows = pluginRemoteRows(resolveNamzuHome(), remote.servers, live).filter(
		(row) => !taken.has(row.name),
	)
	const byName = new Map(remote.servers.map((server) => [server.runtimeName, server]))
	const switches = readMcpSwitches(resolveNamzuHome())
	return {
		...base,
		...(switches.problem ? { error: switches.problem.slice(0, 300) } : {}),
		servers: [
			...base.servers,
			...rows.map((listed) => {
				const server = byName.get(listed.name)
				const off = server !== undefined && switches.isOff(...pluginSwitchOf(server))
				const reach: McpServerRow =
					server && !server.folder ? { ...listed, everywhere: true } : listed
				const row: McpServerRow = off
					? { ...reach, off: true, state: listed.state === 'waiting' ? listed.state : 'idle' }
					: reach
				return server?.spec ? (options.decorate?.(row, server.spec) ?? row) : row
			}),
		],
	}
}

/**
 * Turns a listed server on or off. The switch is written for where this folder defines the server,
 * found again here, so a name alone never decides it. Nothing is started or contacted.
 */
export async function switchListedMcpServer(options: {
	/** The project's folder, and only a trusted one: without it just the person's own servers. */
	readonly cwd: string | undefined
	readonly name: string
	readonly origin: McpServerRow['origin']
	readonly on: boolean
}): Promise<void> {
	const { cwd, name, origin, on } = options
	const gone = () => new Error('That connector is no longer set up there. Look at the list again.')
	const home = resolveNamzuHome()
	/** An entry of the person's own file is theirs in every folder, also where a project's hides it. */
	const switchOwn = (): boolean => {
		if (origin !== 'your-config' || !readUserMcpServers().some((server) => server.name === name))
			return false
		setMcpServerSwitch(home, { origin }, name, on)
		return true
	}
	if (cwd === undefined) {
		if (switchOwn()) return
		throw origin === 'your-config' ? gone() : new Error('Trust this folder first.')
	}
	const listing = await listAllMcpServers({
		cwd,
		live: { connected: [], failed: [] },
		plugins: pluginConfigFor(cwd),
	})
	const row = listing.servers.find((entry) => entry.name === name && entry.origin === origin)
	if (!row) {
		if (switchOwn()) return
		throw gone()
	}
	if (row.fixed)
		throw new Error('This connector is set outside your settings, so it can’t be turned off here.')
	if (origin === 'plugin') {
		const remote = await readFolderRemoteServers({ cwd, plugins: pluginConfigFor(cwd) })
		const server = remote.servers.find((entry) => entry.runtimeName === name)
		if (!server) throw gone()
		const [scope, declared] = pluginSwitchOf(server)
		setMcpServerSwitch(home, scope, declared, on)
		return
	}
	// Where the loader found this definition; a `.mcp.json` server still waiting is not in it.
	const scope = loadConfigWithProvenance({ cwd }).toolServers?.scopes[name]
	setMcpServerSwitch(home, scope ?? { origin: 'project-file', folder: cwd }, name, on)
}

/**
 * Approve servers the person was shown waiting: project ones through the folder's list, and a
 * plugin's through the `plugins` section, found again by the name the row carried. A row whose
 * entry changed since it was listed does not match and stays waiting.
 */
export async function approveListedAnyMcpServers(options: {
	readonly cwd: string
	readonly plugins: PluginConfig | undefined
	readonly shown: readonly { readonly name: string; readonly fingerprint: string }[]
}): Promise<readonly string[]> {
	const read = await readFolderRemoteServers({ cwd: options.cwd, plugins: options.plugins })
	// A name the person's own settings or the project use is theirs, as in the list: a row of that
	// name is a project row, never the plugin's.
	const owned = new Set(
		listMcpServers({ cwd: options.cwd, live: { connected: [], failed: [] } }).servers.map(
			(row) => row.name,
		),
	)
	const servers = read.servers.filter((server) => !owned.has(server.runtimeName))
	const byName = new Map(servers.map((server) => [server.runtimeName, server]))
	const projectRows = options.shown.filter((row) => !byName.has(row.name))
	const pluginRows = options.shown.flatMap((row) => {
		const server = byName.get(row.name)
		return server
			? [
					{
						name: row.name,
						pluginId: server.pluginId,
						server: server.server,
						fingerprint: row.fingerprint,
					},
				]
			: []
	})
	const approved: string[] = []
	if (projectRows.length > 0) approved.push(...approveListedMcpServers(options.cwd, projectRows))
	if (pluginRows.length > 0) {
		approveShownPluginMcpServers(resolveNamzuHome(), pluginRows)
		approved.push(...pluginRows.map((row) => row.name))
	}
	return approved
}

/**
 * The folder's `plugins` settings, or nothing when the settings do not read: the list then
 * says so through the project's own entries, and no plugin server is listed or approved on a guess.
 */
export function pluginConfigFor(cwd: string): PluginConfig | undefined {
	try {
		return loadConfig({ cwd }).plugins
	} catch {
		return undefined
	}
}
