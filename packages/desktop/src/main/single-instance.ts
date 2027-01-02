import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/** What the running instance writes when it has seen a second launch; the refused launch reads its time. */
export const secondLaunchAnsweredFile = 'second-launch-answered'
/** What an instance that is quitting writes, so that a new launch waits for its end. */
export const closingInstanceFile = 'closing-instance'

/** How long a refused launch waits for the running instance to answer before it offers to end it. */
export const holderAnswerWaitMs = 5000
/** How long the "not responding" question stays open before the launch that asks gives up and exits. */
export const refusedDialogWaitMs = 60_000
/** How long a new launch waits for a quit: longer than one takes, its slowest steps are bounded. */
export const closingWorkMs = 30_000
/** From the last thing the app does itself: what is left is the browser engine closing its files. */
export const closingLastMs = 5000
/** A quit still being decided; the launch asks again after this. */
export const closingUndecidedMs = 1000
/**
 * How long a refused launch looks for the answer before it asks for the lock again or gives up. Each
 * time it asks, the running instance is told of a second launch once more.
 */
const askAgainMs = 1000
const pollMs = 250
const closingPollMs = 50

/** The launch that only asks whether to end an old Namzu that does not answer. It never takes the lock. */
export const ASK_END_OLD_FLAG = '--ask-end-old-namzu'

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

/** The quitting instance's side: a launch from now on waits `forMs` at most for this process to end. Never throws. */
export function noteClosing(userData: string, forMs: number, now: number = Date.now()): void {
	try {
		writeFileSync(
			join(userData, closingInstanceFile),
			JSON.stringify({ pid: process.pid, until: now + forMs }),
		)
	} catch {
		// A launch that is not told to wait is refused the lock and asks again.
	}
}

/** The quit did not happen. Never throws. */
export function clearClosing(userData: string): void {
	try {
		rmSync(join(userData, closingInstanceFile), { force: true })
	} catch {
		// It lapses by itself.
	}
}

function processRuns(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM'
	}
}

/** Whether an instance said that it is quitting and its process has not ended yet. */
export function instanceClosing(
	userData: string,
	now: number = Date.now(),
	runs: (pid: number) => boolean = processRuns,
): boolean {
	try {
		const word = JSON.parse(readFileSync(join(userData, closingInstanceFile), 'utf8')) as {
			pid?: unknown
			until?: unknown
		}
		const { pid, until } = word
		if (!Number.isInteger(pid) || typeof until !== 'number') return false
		// A time further off than one can be written was written under another clock.
		if (until <= now || until > now + closingWorkMs) return false
		// This very process has the number of one that ended.
		return pid !== process.pid && runs(pid as number)
	} catch {
		return false
	}
}

/**
 * Before the lock is asked for: a launch right after a quit waits, without a word, until the old
 * process has ended. Waiting here rather than at a refused lock has two reasons. A process that was
 * refused the lock once may never become ready, also when it gets the lock later; and the lock is
 * given back a moment before the old process has closed the profile's files.
 * Answers how long it waited, undefined when there was nothing to wait for.
 */
export async function waitForClosing(deps: {
	closing: () => boolean
	now: () => number
	sleep: (ms: number) => Promise<void>
}): Promise<number | undefined> {
	if (!deps.closing()) return undefined
	const began = deps.now()
	do await deps.sleep(closingPollMs)
	while (deps.closing())
	return deps.now() - began
}

/**
 * Starts the app again, to go on once this process has ended.
 * The runtime's helper for that is woken by a signal on Linux, and ends itself when the signal comes just
 * as it goes to sleep: a process that ends at once then starts nothing. There the new start is made from
 * here and waits for this process as it waits for a quit. The question about an old instance waits for
 * nobody, so it leaves the word of that instance alone.
 */
export function startAgainAfterExit(
	args: string[],
	deps: {
		platform: NodeJS.Platform
		userData: string
		relaunch: (args: string[]) => void
		start: (args: string[]) => void
	},
): void {
	if (deps.platform !== 'linux') {
		deps.relaunch(args)
		return
	}
	if (!args.includes(ASK_END_OLD_FLAG)) noteClosing(deps.userData, closingLastMs)
	deps.start(args)
}

export interface RefusedLaunchDeps {
	/** Written to desktop.ndjson. */
	record: (event: 'second_launch_refused' | 'second_launch_unanswered') => void
	now: () => number
	sleep: (ms: number) => Promise<void>
	answered: (since: number) => boolean
	/** The running instance says that it is quitting. */
	closing: () => boolean
	/** Asks for the lock again; true once the old instance has let go of it. */
	takeLock: () => boolean
	/** Starts the app anew once this process has ended, or only the question about the old one. */
	startAgain: (what: 'app' | 'question') => void
	exit: (code: number) => void
	waitMs?: number
	/**
	 * When this launch began, read before the lock was requested: the running instance may answer
	 * within the first milliseconds, before the refused launch took a time of its own. Only an answer
	 * is measured by it: a request waits for an instance that is busy, and that wait is no silence.
	 */
	launchedAt?: number
}

/**
 * The launch whose single-instance lock was refused. The running instance shows its window on the
 * second-instance event and says so. One that is quitting is waited for, then the app starts anew. One
 * that says nothing within a few seconds is stale or hung, and the person is asked about it.
 * This process may never become ready, so it shows nothing itself: another launch goes on.
 */
export async function handleRefusedLaunch(deps: RefusedLaunchDeps): Promise<void> {
	const started = Math.min(deps.launchedAt ?? deps.now(), deps.now())
	deps.record('second_launch_refused')
	const waitMs = deps.waitMs ?? holderAnswerWaitMs
	let lastWord = deps.now()
	let refused = lastWord
	for (;;) {
		if (deps.answered(started)) return deps.exit(0)
		if (deps.closing()) lastWord = deps.now()
		else if (deps.now() - refused >= askAgainMs) {
			if (deps.now() - lastWord >= waitMs) break
			// Asking again also lets an instance that could not say yet whether it stays answer now.
			if (deps.takeLock()) {
				deps.startAgain('app')
				return deps.exit(0)
			}
			refused = deps.now()
		}
		await deps.sleep(pollMs)
	}
	deps.record('second_launch_unanswered')
	deps.startAgain('question')
	deps.exit(0)
}

export interface EndOldDeps {
	record: (event: 'old_instance_ended') => void
	sleep: (ms: number) => Promise<void>
	/** True when the person chose to end the old Namzu. */
	askEndOld: () => Promise<boolean>
	/** Other processes of this app run by this user, own process excluded. */
	findOthers: () => Promise<number[]>
	kill: (pid: number) => Promise<void>
	/** True when no instance holds the lock any more. */
	takeLock: () => boolean
	startAgain: () => void
	exit: (code: number) => void
	/** How long the question may stay open; unanswered, the launch exits and starts nothing. */
	dialogWaitMs?: number
}

/** Ends an old instance that does not answer (the person's click, only processes of this app for this user) and starts. */
export async function askAboutOldInstance(deps: EndOldDeps): Promise<void> {
	const dialogMs = deps.dialogWaitMs ?? refusedDialogWaitMs
	// The question is never left open for good: a copy waiting on it forever is what an update
	// later finds still running.
	const timedOut = Symbol('timed out')
	const answer = await Promise.race([deps.askEndOld(), deps.sleep(dialogMs).then(() => timedOut)])
	if (answer !== true) return deps.exit(0)
	const pids = await deps.findOthers()
	if (pids.length === 0) {
		// It ended by itself meanwhile, or there is nothing safe to end: then starting again would
		// only meet the same lock.
		if (deps.takeLock()) deps.startAgain()
		return deps.exit(0)
	}
	await Promise.all(pids.map((pid) => deps.kill(pid).catch(() => undefined)))
	deps.record('old_instance_ended')
	await deps.sleep(pollMs * 4)
	deps.startAgain()
	deps.exit(0)
}

function run(file: string, args: string[]): Promise<string> {
	return new Promise((resolve) => {
		execFile(file, args, { windowsHide: true, timeout: 10_000 }, (error, stdout) =>
			resolve(error ? '' : String(stdout)),
		)
	})
}

/** Processes started from the same executable file name by this user, except this one's own. */
export async function findOwnAppProcesses(options: {
	platform: NodeJS.Platform
	execPath: string
	/** This process and those it started: on Windows they share its image name. */
	ownPids: readonly number[]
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
			.filter((pid) => Number.isInteger(pid) && pid > 0 && !options.ownPids.includes(pid))
	}
	const uid = options.uid ?? process.getuid?.()
	if (uid === undefined || uid === 0) return []
	out = await run('pgrep', ['-u', String(uid), '-x', image.slice(0, 15)])
	return out
		.split(/\s+/)
		.map((value) => Number.parseInt(value, 10))
		.filter((pid) => Number.isInteger(pid) && pid > 0 && !options.ownPids.includes(pid))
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
