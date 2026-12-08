import { execFile } from 'node:child_process'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/** What the running instance writes when it has seen a second launch; the refused launch reads its time. */
export const secondLaunchAnsweredFile = 'second-launch-answered'

/** How long a refused launch waits for the running instance to answer before it offers to end it. */
export const holderAnswerWaitMs = 5000
/** How long the "not responding" question stays open before the refused launch gives up and exits. */
export const refusedDialogWaitMs = 60_000
const pollMs = 250

/** The running instance's side: note that it answered. Never throws. */
export function noteSecondLaunchAnswered(userData: string, now: number = Date.now()): void {
	try {
		mkdirSync(userData, { recursive: true })
		writeFileSync(join(userData, secondLaunchAnsweredFile), String(now))
	} catch {
		// A launch that cannot be acknowledged falls back to the dialog; nothing else depends on it.
	}
}

export function answeredSince(userData: string, since: number): boolean {
	try {
		return statSync(join(userData, secondLaunchAnsweredFile)).mtimeMs >= since
	} catch {
		return false
	}
}

export interface RefusedLaunchDeps {
	userData: string
	/** Written to desktop.ndjson. */
	record: (
		event: 'second_launch_refused' | 'second_launch_unanswered' | 'old_instance_ended',
	) => void
	now: () => number
	sleep: (ms: number) => Promise<void>
	answered: (since: number) => boolean
	/** True when the person chose to end the old Namzu. */
	askEndOld: () => Promise<boolean>
	/** Other processes of this app run by this user, own process excluded. */
	findOthers: () => Promise<number[]>
	kill: (pid: number) => Promise<void>
	relaunch: () => void
	exit: (code: number) => void
	waitMs?: number
	/**
	 * When this launch began, read before the lock was requested: the running instance may answer
	 * within the first milliseconds, before the refused launch took a time of its own.
	 */
	launchedAt?: number
	/** How long the question may stay open; unanswered, the launch exits and starts nothing. */
	dialogWaitMs?: number
}

/**
 * The launch whose single-instance lock was refused. The running instance shows its window on the
 * second-instance event; if it never says so within a few seconds it is stale or hung, and the
 * person is offered to end it (their click, only processes of this app for this user) and start.
 */
export async function handleRefusedLaunch(deps: RefusedLaunchDeps): Promise<void> {
	const started = Math.min(deps.launchedAt ?? deps.now(), deps.now())
	deps.record('second_launch_refused')
	const waitMs = deps.waitMs ?? holderAnswerWaitMs
	while (deps.now() - started < waitMs) {
		if (deps.answered(started)) {
			deps.exit(0)
			return
		}
		await deps.sleep(pollMs)
	}
	if (deps.answered(started)) {
		deps.exit(0)
		return
	}
	deps.record('second_launch_unanswered')
	const dialogMs = deps.dialogWaitMs ?? refusedDialogWaitMs
	// The question is never left open for good: a copy waiting on it forever is what an update
	// later finds still running.
	const timedOut = Symbol('timed out')
	const answer = await Promise.race([deps.askEndOld(), deps.sleep(dialogMs).then(() => timedOut)])
	if (answer !== true) {
		deps.exit(0)
		return
	}
	const pids = await deps.findOthers()
	// Nothing found to end (or nothing safe to end): starting again would only meet the same lock.
	if (pids.length === 0) {
		deps.exit(0)
		return
	}
	await Promise.all(pids.map((pid) => deps.kill(pid).catch(() => undefined)))
	deps.record('old_instance_ended')
	await deps.sleep(pollMs * 4)
	deps.relaunch()
	deps.exit(0)
}

function run(file: string, args: string[]): Promise<string> {
	return new Promise((resolve) => {
		execFile(file, args, { windowsHide: true, timeout: 10_000 }, (error, stdout) =>
			resolve(error ? '' : String(stdout)),
		)
	})
}

/** Processes started from the same executable file name by this user, except this one. */
export async function findOwnAppProcesses(options: {
	platform: NodeJS.Platform
	execPath: string
	ownPid: number
	/** Windows: DOMAIN\\user as tasklist's USERNAME filter needs it. */
	userName: string
	uid?: number
	/** An unpackaged run is the shared Electron runtime: its image name is not this app's. */
	packaged: boolean
}): Promise<number[]> {
	if (!options.packaged) return []
	const image = basename(options.execPath)
	let out = ''
	if (options.platform === 'win32') {
		if (!options.userName.includes('\\')) return []
		out = await run('tasklist', [
			'/FI',
			`IMAGENAME eq ${image}`,
			'/FI',
			`USERNAME eq ${options.userName}`,
			'/FO',
			'CSV',
			'/NH',
		])
		return out
			.split(/\r?\n/)
			.map((line) => Number.parseInt(line.split('","')[1] ?? '', 10))
			.filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== options.ownPid)
	}
	const uid = options.uid ?? process.getuid?.()
	if (uid === undefined || uid === 0) return []
	out = await run('pgrep', ['-u', String(uid), '-x', image.slice(0, 15)])
	return out
		.split(/\s+/)
		.map((value) => Number.parseInt(value, 10))
		.filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== options.ownPid)
}

export async function killProcess(pid: number, platform: NodeJS.Platform): Promise<void> {
	if (platform === 'win32') {
		await run('taskkill', ['/PID', String(pid), '/T', '/F'])
		return
	}
	try {
		process.kill(pid, 'SIGKILL')
	} catch {
		// Already gone.
	}
}
