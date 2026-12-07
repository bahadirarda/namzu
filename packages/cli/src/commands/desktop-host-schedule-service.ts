/**
 * Why an installed schedule service is not answering, in words a person reads in Desktop, and a
 * check that its daemon came up after an install. Both read only: the first asks the operating
 * system's own task list for the last result of the task the install made (Windows only today),
 * the second reads the daemon's heartbeat file.
 */

import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { SchedulePaths } from '../schedule/paths.js'
import { serviceState } from '../schedule/service/index.js'
import { readManifest } from '../schedule/service/manifest.js'
import type { ServiceManifest } from '../schedule/service/manifest.js'
import { migrateLegacyWindowsTask } from '../schedule/service/migrate.js'
import { type CommandRunner, runCommand } from '../schedule/service/runner.js'
import { CLI_VERSION } from '../version.js'
import {
	SCHEDULE_HEARTBEAT_FRESH_MS,
	scheduleHeartbeatAt,
	scheduleStandbyAt,
} from './desktop-host-schedule.js'

/** How long an install waits for the daemon's first heartbeat before it reports the service as not starting. */
export const SERVICE_START_WAIT_MS = 15_000
const POLL_MS = 500

/** The supervisor's own words, turned into one plain clause; undefined when they say nothing useful. */
export function plainReason(state: string): string | undefined {
	if (/access was denied/i.test(state)) return 'Windows refused to start it (access denied)'
	if (/program was not found/i.test(state)) return 'Windows could not find the program to start'
	if (/task not found/i.test(state)) return 'Windows has no task for it'
	if (/task is disabled|, disabled/i.test(state)) return 'its Windows task is switched off'
	if (/user was not logged on/i.test(state)) return 'you were not signed in to Windows'
	if (/start folder is not valid/i.test(state)) return 'Windows could not use its start folder'
	return undefined
}

/** Why the installed service is not running, from the supervisor's last result; Windows tasks only. */
export async function serviceReason(
	paths: SchedulePaths,
	run: CommandRunner = runCommand,
	env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
	let manifest: ServiceManifest | undefined
	try {
		manifest = readManifest(paths)
	} catch {
		return undefined
	}
	if (!manifest) return undefined
	if (manifest.platform !== 'windows-task' && manifest.platform !== 'wsl-windows-task')
		return undefined
	try {
		return plainReason(await serviceState({ paths, run, env, version: '' }, manifest))
	} catch {
		return undefined
	}
}

/**
 * True once a daemon (not the app's own scheduler) has written a heartbeat, within the wait; a
 * standby beat (it waits for the app to close) counts. A beat
 * written before `since` is the old daemon's (a removed service leaves its file behind), so it does
 * not count: a repair must not report success on the strength of the daemon it just removed.
 */
export async function daemonCameUp(
	paths: SchedulePaths,
	waitMs = SERVICE_START_WAIT_MS,
	now: () => number = Date.now,
	sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
	since: number = Number.NEGATIVE_INFINITY,
): Promise<boolean> {
	const until = now() + waitMs
	for (;;) {
		// A daemon waiting behind the app's own scheduler has installed fine: its standby beat counts.
		const beats = [
			existsSync(paths.heartbeat) ? scheduleHeartbeatAt(paths) : undefined,
			existsSync(paths.standbyHeartbeat) ? scheduleStandbyAt(paths) : undefined,
		]
		if (
			beats.some(
				(beat) =>
					beat !== undefined &&
					Date.parse(beat) >= since &&
					now() - Date.parse(beat) < SCHEDULE_HEARTBEAT_FRESH_MS,
			)
		)
			return true
		if (now() >= until) return false
		await sleep(POLL_MS)
	}
}

/** Homes already checked by this process: one check per start, whatever opens the schedule first. */
const attempted = new Set<string>()

/**
 * At start (Desktop or CLI): a Windows task that still runs the old PowerShell launch is
 * registered again in the launcher form, then the daemon's heartbeat is checked and the outcome
 * written to the migration log. Nothing happens off Windows or when there is no such task.
 */
export async function migrateLegacyScheduleTask(
	paths: SchedulePaths,
	deps: {
		readonly platform?: NodeJS.Platform
		readonly run?: CommandRunner
		readonly env?: NodeJS.ProcessEnv
		readonly cameUp?: (paths: SchedulePaths, since: number) => Promise<boolean>
	} = {},
): Promise<'none' | 'migrated' | 'migrated-not-answering' | 'failed'> {
	if ((deps.platform ?? process.platform) !== 'win32') return 'none'
	if (attempted.has(paths.home)) return 'none'
	attempted.add(paths.home)
	const startedAt = Date.now()
	const result = await migrateLegacyWindowsTask({
		paths,
		run: deps.run ?? runCommand,
		env: deps.env ?? process.env,
		version: CLI_VERSION,
	})
	if (result.status !== 'migrated') return result.status
	const up = await (
		deps.cameUp ?? ((at, since) => daemonCameUp(at, undefined, undefined, undefined, since))
	)(paths, startedAt)
	try {
		appendFileSync(
			join(paths.daemon, 'launcher-migration.log'),
			`${new Date().toISOString()} heartbeat after the move: ${up ? 'answering' : 'not yet'}\n`,
		)
	} catch {}
	return up ? 'migrated' : 'migrated-not-answering'
}
