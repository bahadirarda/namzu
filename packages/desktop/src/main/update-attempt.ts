import { execFile } from 'node:child_process'
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { renameResilientSync } from '@namzu/sdk'
import { type Holder, parseHolders } from './update-quiesce.js'

/** What the app writes just before it hands over to the installer, and reads on its next start. */
export interface UpdateAttempt {
	from: string
	to: string
	at: number
	/** Conversations under the Namzu home when the app handed over. */
	sessions?: number
	/** Who kept the switch from happening, when the app itself found out (a number and a role each). */
	holders?: Holder[]
	/** Scheduled runs that were still going and ended for the switch; a count, nothing more. */
	runsEnded?: number
}

export const updateAttemptFile = 'update-attempt.json'

/** Dotted numeric versions; a pre-release suffix is ignored. Negative when `a` is older. */
export function compareVersions(a: string, b: string): number {
	const parts = (value: string): number[] =>
		(value.split(/[-+]/)[0] ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0)
	const left = parts(a)
	const right = parts(b)
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const diff = (left[i] ?? 0) - (right[i] ?? 0)
		if (diff !== 0) return diff
	}
	return 0
}

/** Written atomically; a failure to write never stops the update. */
export function writeUpdateAttempt(dir: string, attempt: UpdateAttempt): boolean {
	try {
		mkdirSync(dir, { recursive: true })
		const file = join(dir, updateAttemptFile)
		const temp = `${file}.tmp`
		writeFileSync(temp, `${JSON.stringify(attempt)}\n`, 'utf8')
		renameResilientSync(temp, file, { cleanup: true })
		return true
	} catch {
		return false
	}
}

export function readUpdateAttempt(dir: string): UpdateAttempt | undefined {
	try {
		const parsed = JSON.parse(
			readFileSync(join(dir, updateAttemptFile), 'utf8'),
		) as Partial<UpdateAttempt>
		if (typeof parsed.from !== 'string' || typeof parsed.to !== 'string') return undefined
		if (typeof parsed.at !== 'number') return undefined
		const holders = parseHolders(parsed.holders)
		return {
			from: parsed.from,
			to: parsed.to,
			at: parsed.at,
			...(typeof parsed.sessions === 'number' ? { sessions: parsed.sessions } : {}),
			...(typeof parsed.runsEnded === 'number' && parsed.runsEnded > 0
				? { runsEnded: Math.floor(parsed.runsEnded) }
				: {}),
			...(holders.length > 0 ? { holders } : {}),
		}
	} catch {
		return undefined
	}
}

/** Best effort: a record that is locked or not ours to remove must not keep the app from starting. */
export function clearUpdateAttempt(dir: string): boolean {
	try {
		rmSync(join(dir, updateAttemptFile), { force: true })
		return true
	} catch {
		return false
	}
}

/** A record of a failed attempt older than this is told no more: the next check starts afresh. */
export const staleAttemptMs = 24 * 60 * 60 * 1000

/**
 * What the last hand-over came to. `failed`: the installer ran (or never ran) and the app is still
 * older than the version it was handed. `done`: the new version is running. `stale`: a failure
 * from more than a day ago, which is cleared instead of shown at every start. `none`: no record.
 */
export function judgeUpdateAttempt(
	attempt: UpdateAttempt | undefined,
	currentVersion: string,
	now: number = Date.now(),
): 'none' | 'failed' | 'done' | 'stale' {
	if (!attempt) return 'none'
	if (compareVersions(currentVersion, attempt.to) >= 0) return 'done'
	return now - attempt.at > staleAttemptMs ? 'stale' : 'failed'
}

/** Conversations kept under `<home>/projects/<folder>/<session>`; a count, never a read of their content. */
export function countSessions(namzuHome: string): number {
	let total = 0
	const projects = join(namzuHome, 'projects')
	try {
		for (const project of readdirSync(projects, { withFileTypes: true })) {
			if (!project.isDirectory()) continue
			try {
				total += readdirSync(join(projects, project.name), { withFileTypes: true }).filter(
					(entry) => entry.isDirectory(),
				).length
			} catch {
				// One unreadable folder does not hide the others.
			}
		}
	} catch {
		return 0
	}
	return total
}

/** Copies (never moves) the small state files beside the attempt, so a later look can compare. */
export function snapshotStateFiles(files: readonly string[], into: string): number {
	let copied = 0
	try {
		mkdirSync(into, { recursive: true })
	} catch {
		return 0
	}
	for (const file of files) {
		try {
			if (!existsSync(file)) continue
			copyFileSync(file, join(into, basename(file)))
			copied++
		} catch {
			// A file that cannot be copied is not worth stopping an update for.
		}
	}
	return copied
}

export interface SurvivorProcess {
	pid: number
	name: string
}

export interface SurvivorSweepOptions {
	/** Processes still running whose program lives under the install's resources folder. */
	list: () => Promise<SurvivorProcess[]>
	kill: (pid: number) => Promise<void>
	sleep: (ms: number) => Promise<void>
	/** How long children get to exit on their own. */
	graceMs?: number
	pollMs?: number
}

export interface SurvivorSweepResult {
	/** Still there after the grace period, by name. */
	survivors: string[]
	killed: string[]
}

/**
 * After our own stop, waits (bounded) for every helper started from the install to exit, then ends
 * what is left. The installer replaces files under the install folder; a helper holding one open
 * is what makes it fail with "Failed to uninstall old application files".
 */
export async function sweepSurvivors(options: SurvivorSweepOptions): Promise<SurvivorSweepResult> {
	const grace = options.graceMs ?? 5_000
	const poll = options.pollMs ?? 250
	let waited = 0
	let alive = await options.list().catch(() => [])
	while (alive.length > 0 && waited < grace) {
		await options.sleep(poll)
		waited += poll
		alive = await options.list().catch(() => [])
	}
	if (alive.length === 0) return { survivors: [], killed: [] }
	const killed: string[] = []
	for (const process of alive) {
		try {
			await options.kill(process.pid)
			killed.push(process.name)
		} catch {
			// Reported as a survivor; the installer's own retry is the last line.
		}
	}
	return { survivors: alive.map((process) => process.name), killed }
}

function run(program: string, args: string[], timeout: number): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(program, args, { timeout, windowsHide: true }, (error, stdout) =>
			error ? reject(error) : resolve(stdout),
		)
	})
}

/** Windows: programs running from `root` other than this one. Nothing is listed elsewhere. */
export function windowsSurvivorList(
	root: string,
	ownPid: number,
): () => Promise<SurvivorProcess[]> {
	return async () => {
		if (process.platform !== 'win32') return []
		const escaped = root.replace(/'/g, "''")
		const script = [
			'Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and',
			`$_.ExecutablePath.StartsWith('${escaped}', [StringComparison]::OrdinalIgnoreCase) -and`,
			`$_.ProcessId -ne ${ownPid} } | ForEach-Object { "$($_.ProcessId)\`t$($_.Name)" }`,
		].join(' ')
		const out = await run(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', script],
			8_000,
		)
		const found: SurvivorProcess[] = []
		for (const line of out.split(/\r?\n/)) {
			const [pid, name] = line.split('\t')
			const id = Number.parseInt(pid ?? '', 10)
			if (Number.isInteger(id) && id > 0 && name) found.push({ pid: id, name })
		}
		return found
	}
}

/** Ends one process and its children. */
export function windowsKill(pid: number): Promise<void> {
	return run('taskkill.exe', ['/F', '/T', '/PID', String(pid)], 8_000).then(() => undefined)
}

/**
 * Run while a handle on the process is held, so its number cannot pass to another one: it is ended
 * only when it still started then and runs that program. Gone, or another process by now, is done;
 * one that cannot be told apart is refused. Every value comes through the environment, never as
 * script text.
 */
export const endListedScript = [
	"$ErrorActionPreference = 'Stop'",
	'$id = [int]$env:NAMZU_END_PID',
	'try { $held = [System.Diagnostics.Process]::GetProcessById($id) } catch [System.ArgumentException] { exit 0 }',
	'$null = $held.Handle',
	"$row = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id)",
	'if (-not $row) { exit 0 }',
	'if (-not $row.ExecutablePath -or -not $row.CreationDate) { exit 1 }',
	'$ticks = $row.CreationDate.ToUniversalTime().Ticks',
	'if ((($ticks - ($ticks % 10000)) / 10000 - 62135596800000) -ne [long]$env:NAMZU_END_STARTED) { exit 0 }',
	'if ([System.IO.Path]::GetFullPath($row.ExecutablePath) -ine [System.IO.Path]::GetFullPath($env:NAMZU_END_IMAGE)) { exit 0 }',
	"& ($env:SystemRoot + '\\System32\\taskkill.exe') /F /T /PID $id | Out-Null",
	'exit $LASTEXITCODE',
].join('; ')

/** Ends one listed process and its children, only if it is still that process. */
export function windowsEndListed(
	pid: number,
	listed: { started?: number; image?: string },
): Promise<void> {
	const { started, image } = listed
	if (started === undefined || !image)
		return Promise.reject(new Error('the process cannot be told apart from a later one'))
	return new Promise((resolve, reject) => {
		execFile(
			'powershell.exe',
			['-NoProfile', '-NonInteractive', '-Command', endListedScript],
			{
				timeout: 15_000,
				windowsHide: true,
				env: {
					...process.env,
					NAMZU_END_PID: String(pid),
					NAMZU_END_STARTED: String(started),
					NAMZU_END_IMAGE: image,
				},
			},
			(error) => (error ? reject(error) : resolve()),
		)
	})
}
