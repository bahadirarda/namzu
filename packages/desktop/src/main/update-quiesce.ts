import { execFile, spawn as nodeSpawn } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, win32 } from 'node:path'

/**
 * Before the versioned layout hands over to its launcher, the app ends what it owns that would
 * keep the launcher from switching: the launcher will not move to a new version while any
 * `Namzu-app.exe` of this install still runs, and two things outlive the window: the engines the
 * app started, and the hidden background schedule service.
 *
 * Only processes whose program is the app of a version folder under this install count, the same
 * rule the launcher uses. Nothing is ended by its file name alone, nothing outside this install is
 * touched, and a process the app did not start is named, never ended.
 */

export type HolderRole = 'service' | 'app'

/** One process that is keeping the switch from happening. A number and a role, never a command line. */
export interface Holder {
	pid: number
	role: HolderRole
}

/** One row of the machine's process list. The command line is read to classify, never kept or shown. */
export interface ProcInfo {
	pid: number
	parentPid: number
	image: string
	commandLine?: string
}

export interface Classified {
	/** Counted by the launcher and ours to end. */
	owned: Holder[]
	/** Counted by the launcher and not ours. */
	foreign: Holder[]
}

const fold = (path: string): string => win32.normalize(path).toLowerCase()

/** `<root>\app-<version>\Namzu-app.exe` and nothing deeper: the launcher's own rule. */
export function isCountedImage(root: string, image: string): boolean {
	const r = fold(root)
	const i = fold(image)
	if (!i.startsWith(`${r}\\`)) return false
	const parts = i.slice(r.length + 1).split('\\')
	return parts.length === 2 && /^app-\d/.test(parts[0] ?? '') && parts[1] === 'namzu-app.exe'
}

const isLauncherImage = (root: string, image: string): boolean =>
	fold(image) === fold(win32.join(root, 'Namzu.exe'))

const daemonMarkers = [
	'--schedule-daemon',
	'schedule service daemon',
	"'schedule', 'service', 'daemon'",
]

/**
 * Splits what the launcher would count into ours and not ours. Ours: a pid the app tracks, a
 * descendant of the app, or the schedule service of this install (its parent is this install's
 * launcher, or its command line is the service's).
 */
export function classify(
	table: readonly ProcInfo[],
	root: string,
	ownPid: number,
	tracked: ReadonlySet<number> = new Set(),
): Classified {
	const byPid = new Map(table.map((p) => [p.pid, p]))
	const descendant = (pid: number): boolean => {
		let at = byPid.get(pid)
		for (let hops = 0; at && hops < 64; hops++) {
			if (at.parentPid === ownPid) return true
			at = byPid.get(at.parentPid)
		}
		return false
	}
	const owned: Holder[] = []
	const foreign: Holder[] = []
	for (const proc of table) {
		if (proc.pid === ownPid || !isCountedImage(root, proc.image)) continue
		// Chromium's own helpers of the live app (renderer, gpu, utility) share its program and end
		// with it; ending them now would crash the windows. They are not what holds the switch.
		if (proc.commandLine?.includes('--type=') && descendant(proc.pid)) continue
		const parent = byPid.get(proc.parentPid)
		const service =
			(parent !== undefined && isLauncherImage(root, parent.image)) ||
			daemonMarkers.some((m) => proc.commandLine?.includes(m))
		if (service) owned.push({ pid: proc.pid, role: 'service' })
		else if (tracked.has(proc.pid) || descendant(proc.pid))
			owned.push({ pid: proc.pid, role: 'app' })
		else foreign.push({ pid: proc.pid, role: 'app' })
	}
	return { owned, foreign }
}

export interface QuiesceDeps {
	root: string
	ownPid: number
	/** Pids the app started and tracks; descendants are found from the process list as well. */
	tracked?: () => ReadonlySet<number>
	table: () => Promise<ProcInfo[]>
	/** Ends one process and its children. */
	kill: (pid: number) => Promise<void>
	sleep: (ms: number) => Promise<void>
	record?: (line: string) => void
	/** How long what we own gets to end on its own. */
	graceMs?: number
	/** How long after it was ended by force. */
	forceMs?: number
	pollMs?: number
	/** Called once, the first time the service is seen and before anything is ended. */
	onServiceSeen?: () => void
}

export interface QuiesceResult {
	/** Still there, by process number and role; empty means the launcher may switch. */
	holders: Holder[]
	killed: number
	/** Time spent waiting, by the injected sleep (no clock is read). */
	waitedMs: number
	/** The background service of this install was running at some point of the step. */
	serviceSeen: boolean
	/** The service was seen and is gone at the end: only then does it need to be started again. */
	serviceEnded: boolean
}

/** The longest the whole step can wait: grace plus force. */
export const quiesceGraceMs = 5_000
export const quiesceForceMs = 5_000

/**
 * Ends what the app owns of the install, bounded: it waits up to the grace period for the owned
 * processes to end on their own, ends the ones left by force, waits up to the force period, then
 * looks once more. What remains is returned for the person to see; nothing is retried here.
 */
export async function quiesceInstall(deps: QuiesceDeps): Promise<QuiesceResult> {
	const poll = deps.pollMs ?? 250
	const read = async (): Promise<Classified> =>
		classify(
			await deps.table().catch(() => []),
			deps.root,
			deps.ownPid,
			deps.tracked?.() ?? new Set(),
		)
	let waited = 0
	let killed = 0
	let serviceSeen = false
	let now = await read()
	const look = (): void => {
		if (now.owned.some((h) => h.role === 'service') && !serviceSeen) {
			serviceSeen = true
			deps.onServiceSeen?.()
		}
	}
	look()
	// Something the app did not start holds the install, so the switch is refused whatever the
	// app ends: the service is left running and the holder is named.
	const outside = (): Holder[] => now.foreign
	const wait = async (limit: number): Promise<void> => {
		let spent = 0
		while (now.owned.length > 0 && now.foreign.length === 0 && spent < limit) {
			await deps.sleep(poll)
			spent += poll
			waited += poll
			now = await read()
			look()
		}
	}
	await wait(deps.graceMs ?? quiesceGraceMs)
	if (now.owned.length > 0 && now.foreign.length === 0) {
		for (const holder of now.owned) {
			try {
				await deps.kill(holder.pid)
				killed++
			} catch {
				// Still listed afterwards, and so reported.
			}
		}
		deps.record?.(`ended ${killed} of ${now.owned.length} processes of this install`)
		await wait(deps.forceMs ?? quiesceForceMs)
	}
	return {
		holders: outside().length > 0 ? outside() : now.owned,
		killed,
		waitedMs: waited,
		serviceSeen,
		serviceEnded: serviceSeen && !now.owned.some((h) => h.role === 'service'),
	}
}

/** The note the launcher reads: while it stands, the background service of this install starts nothing. */
export const handoverNoteName = 'update-handover.json'
/** How long the note holds the service back at most; it is removed at the end of the hand-over. */
export const handoverNoteMs = 120_000

export interface HandoverNote {
	now: number
	/** The service was running: the launcher starts it again once the app is up. */
	service: boolean
	home: string
}

export function writeHandoverNote(root: string, note: HandoverNote): boolean {
	try {
		mkdirSync(join(root, 'logs'), { recursive: true })
		writeFileSync(
			join(root, 'logs', handoverNoteName),
			`${JSON.stringify({ at: note.now, until: note.now + handoverNoteMs, service: note.service, home: note.home })}\n`,
			'utf8',
		)
		return true
	} catch {
		return false
	}
}

export function clearHandoverNote(root: string): void {
	rmSync(join(root, 'logs', handoverNoteName), { force: true })
}

type DetachedSpawn = (program: string, args: string[], cwd: string) => void

const detached: DetachedSpawn = (program, args, cwd) => {
	const child = nodeSpawn(program, args, {
		cwd,
		detached: true,
		stdio: 'ignore',
		windowsHide: true,
	})
	child.once('error', () => undefined)
	child.unref()
}

/** The service again, through this install's launcher (the same start the Windows task makes). */
export function restartService(root: string, home: string, spawn: DetachedSpawn = detached): void {
	try {
		spawn(win32.join(root, 'Namzu.exe'), ['--schedule-daemon', '--home', home], root)
	} catch {
		// The task starts it within five minutes anyway.
	}
}

/** The words for what keeps an update from happening; no command, no file name. */
export function blockedMessage(holders: readonly Holder[]): string {
	const service = holders.some((h) => h.role === 'service')
	const apps = holders.filter((h) => h.role === 'app')
	const parts: string[] = []
	if (service) parts.push('Namzu’s background service was still running and could not be stopped.')
	if (apps.length > 0) {
		const numbers = apps
			.slice(0, 3)
			.map((h) => h.pid)
			.join(', ')
		parts.push(
			`Another copy of Namzu is still open (process number ${numbers}${apps.length > 3 ? ' and more' : ''}).`,
		)
	}
	if (parts.length === 0) return ''
	return `Couldn’t update Namzu. ${parts.join(' ')} Your current version is still in place and nothing was changed. ${
		apps.length > 0 ? 'Close it, then press Try again.' : 'Press Try again.'
	}`
}

/** The note the launcher leaves when its wait ran out; only holders written for an attempt at or after `since`. */
export function readBlockedNote(root: string, since: number): Holder[] {
	try {
		const parsed = JSON.parse(readFileSync(join(root, 'logs', 'update-blocked.json'), 'utf8')) as {
			at?: unknown
			holders?: unknown
		}
		if (typeof parsed.at !== 'number' || parsed.at < since || !Array.isArray(parsed.holders))
			return []
		return parseHolders(parsed.holders)
	} catch {
		return []
	}
}

export function parseHolders(value: unknown): Holder[] {
	if (!Array.isArray(value)) return []
	const found: Holder[] = []
	for (const item of value.slice(0, 16)) {
		const h = item as { pid?: unknown; role?: unknown }
		if (typeof h.pid === 'number' && Number.isInteger(h.pid) && h.pid > 0)
			if (h.role === 'service' || h.role === 'app') found.push({ pid: h.pid, role: h.role })
	}
	return found
}

/** UTF-8 first: the console's own code page would turn a path with Turkish letters into one that matches nothing. */
export const processTableScript =
	'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)`t$($_.ParentProcessId)`t$($_.ExecutablePath)`t$($_.CommandLine)" }'

/** Windows: every process with its parent and program, read once. Anything else answers nothing. */
export function windowsProcessTable(): () => Promise<ProcInfo[]> {
	return () =>
		new Promise((resolve, reject) => {
			if (process.platform !== 'win32') return resolve([])
			execFile(
				'powershell.exe',
				['-NoProfile', '-NonInteractive', '-Command', processTableScript],
				{ timeout: 8_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
				(error, stdout) => {
					if (error) return reject(error)
					resolve(parseProcessTable(stdout))
				},
			)
		})
}

export function parseProcessTable(text: string): ProcInfo[] {
	const rows: ProcInfo[] = []
	for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const [pid, ppid, image, ...rest] = line.split('\t')
		const id = Number.parseInt(pid ?? '', 10)
		if (!Number.isInteger(id) || id <= 0 || !image) continue
		rows.push({
			pid: id,
			parentPid: Number.parseInt(ppid ?? '', 10) || 0,
			image,
			commandLine: rest.join('\t'),
		})
	}
	return rows
}
