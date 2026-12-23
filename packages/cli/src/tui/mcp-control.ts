/**
 * `/mcp reconnect | login | enable | disable`: fixing a tool server without leaving the
 * conversation. The switch is the one the app and `namzu mcp` write; the connection is the one this
 * conversation holds. Nothing here approves a server: one waiting for approval stays waiting.
 */

import type { LoadConfigOptions } from '../config/load.js'
import {
	listAllMcpServers,
	pluginConfigFor,
	switchListedMcpServer,
} from '../integrations/mcp/all-servers.js'
import type { McpServerRow } from '../integrations/mcp/server-listing.js'
import type { McpServerSpec } from '../integrations/mcp/servers.js'
import { mcpNeedsSignIn } from '../integrations/mcp/sign-in-need.js'
import { shellWord } from '../integrations/shell-word.js'
import type { AgentSession } from './agent.js'
import { plural } from './person-terms.js'
import {
	type McpControlVerb,
	mcpControlUsage,
	plainToolServerReason,
	toolServerNextStep,
} from './tool-server-rows.js'

/** A browser sign-in is waited for this long. */
const SIGN_IN_MS = 5 * 60_000

export interface McpControlHost {
	readonly cwd: string
	readonly configOptions?: LoadConfigOptions
	/** Servers named on the command line: they stay as Namzu was started. */
	readonly launched: Readonly<Record<string, McpServerSpec>>
	/** Set when this conversation reads no server from the settings files. */
	readonly strict: boolean
	readonly session: Pick<
		AgentSession,
		| 'toolServerDefinitions'
		| 'retryMcpServer'
		| 'retryPluginMcpServer'
		| 'pluginsSettled'
		| 'onMcpSettled'
		| 'mcpStatus'
		| 'pluginMcpStatus'
		| 'mcpConnected'
		| 'mcpFailed'
	>
	say(text: string): void
	/** Takes the switches and settings as they are now into this conversation, saying nothing. */
	applySettings(): void
	/** Whether a reply is being written; the roster of tools changes only between replies. */
	busy(): boolean
	/** Runs a command line after the reply. */
	later(line: string): void
	openBrowser(url: string): void
	/** The sign-ins waiting on a browser, by server name. */
	readonly signIns: Map<string, AbortController>
	/** Aborted when the screen closes. */
	readonly signal: AbortSignal
}

/** Every server of the conversation as it stands, a plugin's remote ones included. */
export function toolServerStatus(
	session: Pick<AgentSession, 'mcpStatus' | 'pluginMcpStatus' | 'mcpConnected' | 'mcpFailed'>,
) {
	const own = session.mcpStatus?.() ?? {
		connected: session.mcpConnected ?? [],
		failed: session.mcpFailed ?? [],
		pending: [],
	}
	const plugins = session.pluginMcpStatus?.()
	return {
		connected: [...own.connected, ...(plugins?.connected ?? [])],
		failed: [...own.failed, ...(plugins?.failed ?? [])],
		pending: [...(own.pending ?? []), ...(plugins?.pending ?? [])],
		waiting: plugins?.waiting ?? [],
		unconfigured: plugins?.unconfigured ?? [],
	}
}

async function rowsOf(host: McpControlHost): Promise<readonly McpServerRow[]> {
	const listing = await listAllMcpServers({
		cwd: host.cwd,
		...(host.configOptions ? { configOptions: host.configOptions } : {}),
		live: { connected: [], failed: [] },
		plugins: pluginConfigFor(host.cwd),
	})
	if (listing.error) host.say(listing.error)
	// One row a name: the one in use before a project's waiting one, the command line's before both.
	const rows = new Map<string, McpServerRow>()
	for (const row of listing.servers) {
		if (!rows.has(row.name) || row.state !== 'waiting') rows.set(row.name, row)
	}
	for (const name of Object.keys(host.launched))
		rows.set(name, { name, origin: 'this-project', state: 'idle', fixed: true })
	return [...rows.values()]
}

const approveWords = (name: string): string =>
	`${name} is waiting for your approval. In your own terminal, run \`namzu mcp approve ${shellWord(name)}\`.`

/** The rows a target names; `all` is every one, unless a server is called that. */
function targeted(rows: readonly McpServerRow[], target: string): readonly McpServerRow[] {
	const named = rows.filter((row) => row.name === target)
	return named.length > 0 || target !== 'all' ? named : rows
}

const unknown = (name: string): string => `There is no tool server named ${name}. /mcp lists them.`

async function switchServers(host: McpControlHost, target: string, on: boolean): Promise<void> {
	if (host.strict) {
		host.say(
			'This conversation uses only the tool servers named when Namzu started, so none can be turned on or off here.',
		)
		return
	}
	const rows = targeted(await rowsOf(host), target)
	if (rows.length === 0) {
		host.say(target === 'all' ? 'No tool server is set up.' : unknown(target))
		return
	}
	const changed: McpServerRow[] = []
	const lines: string[] = []
	for (const row of rows) {
		if (row.fixed) {
			lines.push(
				`${row.name} is set outside your settings, so it can't be turned ${on ? 'on' : 'off'} here.`,
			)
			continue
		}
		if ((row.off !== true) === on) {
			if (target !== 'all') lines.push(`${row.name} is already ${on ? 'on' : 'off'}.`)
			continue
		}
		try {
			await switchListedMcpServer({
				cwd: host.cwd,
				name: row.name,
				origin: row.origin,
				on,
				...(host.configOptions ? { configOptions: host.configOptions } : {}),
			})
			changed.push(row)
			if (!on) host.signIns.get(row.name)?.abort()
		} catch (error) {
			lines.push(`${row.name}: ${error instanceof Error ? error.message : String(error)}`)
		}
	}
	if (changed.length > 0) {
		host.applySettings()
		const names = changed.map((row) => row.name)
		const everywhere = changed.filter((row) => row.everywhere).map((row) => row.name)
		const reach =
			everywhere.length === 0
				? ''
				: everywhere.length === names.length
					? ' in every project'
					: ` (${everywhere.join(', ')} in every project)`
		lines.unshift(
			on
				? `Turned on ${names.join(', ')}${reach}.`
				: `Turned off ${names.join(', ')}${reach}. ${names.length === 1 ? 'Its' : 'Their'} tools are gone from your next message. /mcp enable ${target} turns ${names.length === 1 ? 'it' : 'them'} on again.`,
		)
	}
	if (on) for (const row of changed) if (row.state === 'waiting') lines.push(approveWords(row.name))
	host.say(
		lines.join('\n') ||
			(on ? 'Every tool server is already on.' : 'Every tool server is already off.'),
	)
	if (on && changed.length > 0) {
		const names = changed.filter((row) => row.state !== 'waiting').map((row) => row.name)
		await settled(host, names)
		report(host, names)
	}
}

/** Resolves once none of these is still being reached; each connection has its own deadline. */
async function settled(host: McpControlHost, names: readonly string[]): Promise<void> {
	await host.session.pluginsSettled?.()
	const waiting = () =>
		(host.session.mcpStatus?.().pending ?? []).some((name) => names.includes(name))
	if (!waiting() || !host.session.onMcpSettled) return
	await new Promise<void>((resolve) => {
		const done = () => {
			if (!waiting() || host.signal.aborted) {
				stop?.()
				resolve()
			}
		}
		const stop = host.session.onMcpSettled?.(done)
		host.signal.addEventListener('abort', done, { once: true })
		done()
	})
}

/** One line a server on how it stands now. */
function report(host: McpControlHost, names: readonly string[]): void {
	if (host.signal.aborted) return
	const status = toolServerStatus(host.session)
	const lines = names.map((name) => {
		const connected = status.connected.find((server) => server.name === name)
		if (connected) return `${name}: connected, ${plural(connected.tools.length, 'tool')}.`
		const failed = status.failed.find((server) => server.name === name)
		if (failed)
			return `${name}: not available. ${mcpNeedsSignIn(failed.reason) ? 'It asks you to sign in.' : plainToolServerReason(failed.reason)} ${toolServerNextStep(name, failed.reason)}`
		return `${name}: not connected yet. /mcp shows how it stands.`
	})
	if (lines.length > 0) host.say(lines.join('\n'))
}

async function reconnectServers(host: McpControlHost, target: string): Promise<void> {
	// A server added, changed or switched since it was started is taken as it is now first.
	host.applySettings()
	const rows = await rowsOf(host)
	const held = () => host.session.toolServerDefinitions?.() ?? {}
	const rowFor = (name: string) => rows.find((row) => row.name === name)
	const fromPlugin = (row: McpServerRow | undefined) =>
		row?.origin === 'plugin' && !row.off && row.state !== 'waiting' && row.state !== 'needs-setup'
	const every = () => [
		...Object.keys(held()),
		...rows
			.filter((row) => fromPlugin(row) && !Object.hasOwn(held(), row.name))
			.map((row) => row.name),
	]
	const named = Object.hasOwn(held(), target) || rowFor(target) !== undefined
	const names = target === 'all' && !named ? every() : [target]
	if (names.length === 0) {
		host.say('No tool server is on in this conversation.')
		return
	}
	const tries: Promise<void>[] = []
	const tried: string[] = []
	for (const name of names) {
		const spec = held()[name]
		const row = rowFor(name)
		if (spec && host.session.retryMcpServer) {
			tried.push(name)
			tries.push(host.session.retryMcpServer(name, spec, true))
		} else if (fromPlugin(row) && host.session.retryPluginMcpServer) {
			tried.push(name)
			tries.push(host.session.retryPluginMcpServer(name, true))
		} else if (!row) host.say(unknown(name))
		else if (row.off) host.say(`${name} is turned off. /mcp enable ${name} turns it on.`)
		else if (row.state === 'waiting') host.say(approveWords(name))
		else if (row.state === 'needs-setup') host.say(`${name} needs setting up: ${row.reason ?? ''}`)
		else host.say(`${name} is not part of this conversation. It joins the next one.`)
	}
	if (tried.length === 0) return
	host.say(`Reconnecting ${tried.join(', ')}…`)
	await Promise.all(tries)
	await settled(host, tried)
	report(host, tried)
}

async function signIn(host: McpControlHost, target: string | undefined): Promise<void> {
	const failed = toolServerStatus(host.session).failed.filter((server) =>
		mcpNeedsSignIn(server.reason),
	)
	const name = target ?? (failed.length === 1 ? failed[0]?.name : undefined)
	if (!name) {
		host.say(
			failed.length > 0
				? `${mcpControlUsage('login')}. Asking to sign in: ${failed.map((server) => server.name).join(', ')}.`
				: mcpControlUsage('login'),
		)
		return
	}
	const [{ resolveMcpActionServer, mcpLoginTransport }, { loginMcpServer }, plugin] =
		await Promise.all([
			import('../commands/mcp.js'),
			import('../commands/mcp-oauth-login.js'),
			import('../integrations/mcp/plugin-remote.js'),
		])
	const found = await resolveMcpActionServer(name, host.cwd, host.configOptions)
	const spec = host.launched[name] ?? found.spec
	if (!spec) {
		const row = (await rowsOf(host)).find((entry) => entry.name === name)
		host.say(row?.state === 'waiting' ? approveWords(name) : unknown(name))
		return
	}
	const { resolveNamzuHome } = await import('../integrations/state/home.js')
	if (found.fromPlugin && !plugin.pluginServerApproved(resolveNamzuHome(), found.fromPlugin)) {
		host.say(approveWords(name))
		return
	}
	if (found.off) {
		host.say(`${name} is turned off. /mcp enable ${name} turns it on first.`)
		return
	}
	if (!spec.url || spec.command) {
		host.say(`${name} is a program on this computer, so there is no sign-in for it.`)
		return
	}
	const transport = mcpLoginTransport(name, spec, host.cwd)
	if (typeof transport === 'string') {
		host.say(transport)
		return
	}
	// Asking again starts over: the address of an abandoned attempt would no longer be answered.
	host.signIns.get(name)?.abort()
	const attempt = new AbortController()
	host.signIns.set(name, attempt)
	const signal = AbortSignal.any([host.signal, attempt.signal])
	host.say(`Signing in to ${name}. Namzu waits 5 minutes for your browser.`)
	try {
		await loginMcpServer({
			name,
			endpoint: transport.url,
			...(transport.headers ? { headers: transport.headers } : {}),
			noBrowser: true,
			timeoutMs: SIGN_IN_MS,
			signal,
			openAuthorization: (url) => {
				host.openBrowser(url)
				host.say(
					`Finish signing in to ${name} in your browser. If it did not open:\n${url}\nOn a remote machine, run \`namzu mcp login ${shellWord(name)} --no-browser\` in a terminal there instead.`,
				)
			},
			print: () => {},
		})
	} catch (error) {
		if (signal.aborted) return
		host.say(
			`Could not sign in to ${name}. ${error instanceof Error ? error.message : String(error)} /mcp login ${name} tries again.`,
		)
		return
	} finally {
		if (host.signIns.get(name) === attempt) host.signIns.delete(name)
	}
	if (signal.aborted) return
	host.say(`Signed in to ${name}.`)
	if (host.busy()) host.later(`/mcp reconnect ${name}`)
	else await reconnectServers(host, name)
}

/** Runs one of the verbs. Says every outcome through the host and throws nothing expected. */
export async function runMcpControl(
	host: McpControlHost,
	verb: McpControlVerb,
	target: string | undefined,
): Promise<void> {
	if (verb === 'login') return signIn(host, target)
	if (!target) {
		host.say(mcpControlUsage(verb))
		return
	}
	if (verb === 'reconnect') return reconnectServers(host, target)
	return switchServers(host, target, verb === 'enable')
}
