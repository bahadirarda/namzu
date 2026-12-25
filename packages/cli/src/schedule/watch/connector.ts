/**
 * The real way to listen: connect the one tool server the job names, from
 * the configuration of the job's own folder, and subscribe to its resource.
 * Nothing else the server offers is used, and no tool of it is ever called.
 */

import { loadConfig, loadConfigWithProvenance } from '../../config/load.js'
import type {
	McpServerSpec,
	McpServersConfig,
	connectMcpServers,
} from '../../integrations/mcp/servers.js'
import type { ScheduleJob } from '../types.js'
import type { WatchConnector } from './hub.js'
import { describeServer, serverSpecDigest } from './server.js'

/** How long one read of the watched resource may take before it counts as unreadable. */
export const WATCH_READ_TIMEOUT_MS = 30_000

export interface McpWatchConnectorDependencies {
	/** The tool servers of a folder's effective configuration. */
	readonly servers?: (folder: string) => McpServersConfig | undefined
	readonly connect?: typeof connectMcpServers
}

/** The servers a folder's configuration declares, as a job there would be given them. */
export function folderMcpServers(folder: string): McpServersConfig | undefined {
	return loadConfig({ cwd: folder }).mcpServers as McpServersConfig | undefined
}

/** Whether the folder still defines this server and the person has it switched off. */
function switchedOff(folder: string, name: string): boolean {
	try {
		return loadConfigWithProvenance({ cwd: folder }).toolServers?.off.includes(name) === true
	} catch {
		return false
	}
}

/**
 * The pin a watch would get today, when the server the folder now defines under that name is not the
 * one that was confirmed. Undefined when it is the same one, and when what is there cannot be watched
 * (gone, unreadable, or asking for approval before use), so that such a server is never pinned.
 */
export function movedWatchPin(
	job: ScheduleJob,
	servers: (folder: string) => McpServersConfig | undefined = folderMcpServers,
): ScheduleJob['watch'] | undefined {
	if (job.schedule.kind !== 'watch' || !job.watch) return undefined
	let definition: McpServerSpec | undefined
	try {
		definition = servers(job.folder.canonical)?.[job.schedule.server]
	} catch {
		return undefined
	}
	if (!definition || definition.requireApproval) return undefined
	const serverDigest = serverSpecDigest(definition)
	if (serverDigest === job.watch.serverDigest) return undefined
	return { serverDigest, serverSummary: describeServer(definition) }
}

export function mcpWatchConnector(deps: McpWatchConnectorDependencies = {}): WatchConnector {
	const servers = deps.servers ?? folderMcpServers
	/** The server this job may listen to as things stand, or why it may not. */
	const allowedFor = (job: ScheduleJob): { definition: McpServerSpec } | { reason: string } => {
		const spec = job.schedule.kind === 'watch' ? job.schedule : undefined
		const confirmed = job.watch
		if (!spec || !confirmed) return { reason: 'the job is not a watch' }
		let definition: McpServerSpec | undefined
		try {
			definition = servers(job.folder.canonical)?.[spec.server]
		} catch (error) {
			return {
				reason: `the folder's configuration could not be read: ${error instanceof Error ? error.message : String(error)}`,
			}
		}
		if (!definition) {
			return {
				reason:
					!deps.servers && switchedOff(job.folder.canonical, spec.server)
						? `the tool server "${spec.server}" is turned off; turn it on to watch it again`
						: `the tool server "${spec.server}" is no longer configured for ${job.folder.canonical}`,
			}
		}
		if (serverSpecDigest(definition) !== confirmed.serverDigest) {
			return {
				reason: `the tool server "${spec.server}" is not the one that was confirmed (its definition changed); run namzu schedule confirm ${job.name} to confirm it again`,
			}
		}
		return { definition }
	}
	const refusedFor = (job: ScheduleJob): string | undefined => {
		const now = allowedFor(job)
		return 'reason' in now ? now.reason : undefined
	}
	return {
		refused: refusedFor,
		async open(job: ScheduleJob, hooks) {
			const spec = job.schedule.kind === 'watch' ? job.schedule : undefined
			if (!spec || !job.watch) return { ok: false, reason: 'the job is not a watch' }
			const refused = () => refusedFor(job)
			const now = allowedFor(job)
			if ('reason' in now) return { ok: false, reason: now.reason }
			const { definition } = now
			// Loaded when a watch opens, not when the command line starts.
			const connect =
				deps.connect ?? (await import('../../integrations/mcp/servers.js')).connectMcpServers
			const connection = await connect({ [spec.server]: definition }, { cwd: job.folder.canonical })
			const failed = connection.failed.find((entry) => entry.name === spec.server)
			if (failed) {
				await connection.close().catch(() => {})
				return {
					ok: false,
					reason: `the tool server "${spec.server}" is unavailable: ${failed.reason}`,
				}
			}
			// Switched off, removed or changed while it was being reached, or while its resources were
			// being listed: nothing is subscribed.
			const watching = await connection.watchResource(
				spec.server,
				spec.uri,
				hooks,
				undefined,
				refused,
			)
			if (!watching.ok) {
				await connection.close().catch(() => {})
				return { ok: false, reason: watching.reason }
			}
			return {
				ok: true,
				handle: {
					refused,
					read: async () => {
						try {
							// A server that never answers must not hold the watch: a read has a deadline.
							return await connection.readResource(
								spec.server,
								spec.uri,
								AbortSignal.timeout(WATCH_READ_TIMEOUT_MS),
								refused,
							)
						} catch {
							return null
						}
					},
					stop: async () => {
						await watching.stop().catch(() => {})
						await connection.close().catch(() => {})
					},
				},
			}
		},
	}
}
