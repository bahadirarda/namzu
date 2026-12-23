import { execFile, spawn as nodeSpawn } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { handOverEnvironment } from './derived-environment.js'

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

/**
 * `service`: the background schedule service. `app`: something this app started (an engine, a
 * scheduled run, a helper) that did not end. `copy`: a second Desktop of this install that nothing
 * here started; it is closed only when the person asks.
 */
export type HolderRole = 'service' | 'app' | 'copy'

/** What a process is, for the log: counts by kind, never a command line. */
export type HolderKind = 'helper' | 'run' | 'service' | 'copy'

/**
 * One process that is keeping the switch from happening. A number, a role, and what tells it from a
 * later process given the same number; never a command line.
 */
export interface Holder {
	pid: number
	role: HolderRole
	/** When it started, in milliseconds since 1970, and the program it runs. */
	started?: number
	image?: string
	/** Set when ending it was tried and refused (another user, or higher rights): it is the person's to close. */
	refused?: true
}

/** One row of the machine's process list. The command line is read to classify, never kept or shown. */
export interface ProcInfo {
	pid: number
	parentPid: number
	image: string
	commandLine?: string
	started?: number
}

export interface ClassifiedHolder extends Holder {
	kind: HolderKind
}

export interface Classified {
	/** Counted by the launcher and ours to end. */
	owned: ClassifiedHolder[]
	/** Counted by the launcher and not ours: a real second copy. */
	foreign: ClassifiedHolder[]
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

/**
 * Whether a process is the one the person was shown: the same number with the same start time and
 * program. One written down without them is never taken for it: the person is asked again, about
 * what runs now.
 */
function isShown(shown: Holder, now: Holder): boolean {
	return (
		shown.pid === now.pid &&
		shown.started !== undefined &&
		now.started === shown.started &&
		fold(now.image ?? '') === fold(shown.image ?? '')
	)
}

/** What tells a listed process from a later one given its number, when the list says. */
const identityOf = (proc: ProcInfo): { started?: number; image?: string } =>
	proc.started === undefined ? {} : { started: proc.started, image: proc.image }

const isLauncherImage = (root: string, image: string): boolean =>
	fold(image) === fold(win32.join(root, 'Namzu.exe'))

const daemonMarkers = [
	'--schedule-daemon',
	'schedule service daemon',
	"'schedule', 'service', 'daemon'",
]

/** The command lines of what the app starts in its own node mode, apart from the service itself. */
const helperMarkers = ['schedule __fire', 'acp --desktop', 'daemon run']

const runMarker = 'schedule __fire'

/**
 * True for a node-mode process of this install: its command line names a thing the app starts
 * (an engine, a scheduled run, the sign-in runner) or the install's own bundled command line
 * program. A bare app program with none of these is a second Desktop.
 */
export function isHelperCommand(root: string, commandLine: string | undefined): boolean {
	if (!commandLine) return false
	if (helperMarkers.some((m) => commandLine.includes(m))) return true
	const folded = fold(commandLine)
	return folded.includes(`${fold(root)}\\`) && /\\resources\\cli\\/.test(folded)
}

/**
 * Splits what the launcher would count into ours and not ours, by what each process is. Ours: the
 * schedule service of this install, anything the app tracks or started, and a node-mode helper of
 * this install whatever became of its parent. Not ours: a bare app program, a second Desktop.
 * Chromium's helpers of the live app, and of a second copy, are left to their own browser process.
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
	const owned: ClassifiedHolder[] = []
	const foreign: ClassifiedHolder[] = []
	for (const proc of table) {
		if (proc.pid === ownPid || !isCountedImage(root, proc.image)) continue
		if (proc.commandLine?.includes('--type=')) {
			// Chromium's own helpers (renderer, gpu, utility) share the program and end with their
			// browser process: ending them now would crash the windows. Only one whose browser
			// process is gone is left over.
			const parent = byPid.get(proc.parentPid)
			if (descendant(proc.pid) || (parent && isCountedImage(root, parent.image))) continue
			owned.push({ pid: proc.pid, role: 'app', kind: 'helper', ...identityOf(proc) })
			continue
		}
		const parent = byPid.get(proc.parentPid)
		const service =
			(parent !== undefined && isLauncherImage(root, parent.image)) ||
			daemonMarkers.some((m) => proc.commandLine?.includes(m))
		if (service)
			owned.push({ pid: proc.pid, role: 'service', kind: 'service', ...identityOf(proc) })
		else if (isHelperCommand(root, proc.commandLine))
			owned.push({
				pid: proc.pid,
				role: 'app',
				kind: proc.commandLine?.includes(runMarker) ? 'run' : 'helper',
				...identityOf(proc),
			})
		else if (tracked.has(proc.pid) || descendant(proc.pid))
			owned.push({ pid: proc.pid, role: 'app', kind: 'helper', ...identityOf(proc) })
		else foreign.push({ pid: proc.pid, role: 'copy', kind: 'copy', ...identityOf(proc) })
	}
	// What another copy that is still open started is that copy's: it ends with it, on the person's
	// word, and never on its own.
	const copies = new Set(foreign.map((holder) => holder.pid))
	const ofCopy = (pid: number): boolean => {
		const seen = new Set<number>()
		let parent = byPid.get(pid)?.parentPid
		while (parent !== undefined && !seen.has(parent)) {
			if (copies.has(parent)) return true
			seen.add(parent)
			parent = byPid.get(parent)?.parentPid
		}
		return false
	}
	return { owned: owned.filter((holder) => !ofCopy(holder.pid)), foreign }
}

export interface QuiesceDeps {
	root: string
	ownPid: number
	/** Pids the app started and tracks; descendants are found from the process list as well. */
	tracked?: () => ReadonlySet<number>
	table: () => Promise<ProcInfo[]>
	/**
	 * Ends one process and its children, if it is still the one listed. A refusal (another user,
	 * higher rights, or one that cannot be told apart) rejects.
	 */
	kill: (pid: number, listed: Holder) => Promise<void>
	sleep: (ms: number) => Promise<void>
	record?: (line: string) => void
	/** How long what we own gets to end on its own. */
	graceMs?: number
	/** How long after it was ended by force. */
	forceMs?: number
	pollMs?: number
	/** Called once, the first time the service is seen and before anything is ended. */
	onServiceSeen?: () => void
	/** The person chose to close a second copy: it is ended with the rest. */
	closeCopies?: boolean
	/** The copies that choice was about; one opened since is left running and named. */
	covered?: readonly Holder[]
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
	/** What was found at the start, by kind; counts only. */
	kinds: Record<HolderKind, number>
	/** Scheduled runs that were still going and had to be ended: they are recorded as interrupted. */
	runsEnded: number
}

/** The longest the whole step can wait: grace plus force. */
export const quiesceGraceMs = 5_000
export const quiesceForceMs = 5_000

const emptyKinds = (): Record<HolderKind, number> => ({ helper: 0, run: 0, service: 0, copy: 0 })

/**
 * Ends what the app owns of the install, bounded: it waits up to the grace period for the owned
 * processes to end on their own, ends the ones left (their whole tree), waits up to the force
 * period, then looks once more. A second copy is ended only when `closeCopies` says the person
 * asked; otherwise it is named. What remains is returned; nothing is retried here.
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
	let runsEnded = 0
	let serviceSeen = false
	const kinds = emptyKinds()
	const refused = new Set<number>()
	let now = await read()
	for (const proc of [...now.owned, ...now.foreign]) kinds[proc.kind]++
	const look = (): void => {
		if (now.owned.some((h) => h.role === 'service') && !serviceSeen) {
			serviceSeen = true
			deps.onServiceSeen?.()
		}
	}
	look()
	// What this step ends: ours, and a second copy only on the person's word.
	const targets = (): ClassifiedHolder[] =>
		deps.closeCopies
			? [
					...now.owned,
					...now.foreign.filter((h) => deps.covered?.some((shown) => isShown(shown, h)) ?? true),
				]
			: now.owned
	const wait = async (limit: number, among: () => ClassifiedHolder[]): Promise<void> => {
		let spent = 0
		while (among().length > 0 && spent < limit) {
			await deps.sleep(poll)
			spent += poll
			waited += poll
			now = await read()
			look()
		}
	}
	// A second copy is given no grace: the person asked, or it is not touched at all.
	await wait(deps.graceMs ?? quiesceGraceMs, () => now.owned)
	const toEnd = targets()
	if (toEnd.length > 0) {
		for (const holder of toEnd) {
			try {
				await deps.kill(holder.pid, holder)
				killed++
				if (holder.kind === 'run') runsEnded++
			} catch {
				refused.add(holder.pid)
			}
		}
		deps.record?.(`ended ${killed} of ${toEnd.length} processes of this install`)
		await wait(deps.forceMs ?? quiesceForceMs, targets)
	}
	const left: Holder[] = [...now.owned, ...now.foreign].map(({ kind: _kind, ...holder }) => ({
		...holder,
		...(refused.has(holder.pid) ? { refused: true as const } : {}),
	}))
	return {
		holders: left,
		killed,
		waitedMs: waited,
		serviceSeen,
		serviceEnded: serviceSeen && !now.owned.some((h) => h.role === 'service'),
		kinds,
		runsEnded,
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

export const detached: DetachedSpawn = (program, args, cwd) => {
	const child = nodeSpawn(program, args, {
		cwd,
		// The service outlives this version: it carries nothing this app derived for itself.
		env: handOverEnvironment(process.env),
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
	const copies = holders.filter((h) => h.role === 'copy')
	const others = holders.filter((h) => h.role === 'app')
	const list = (items: readonly Holder[]): string =>
		`${items
			.slice(0, 3)
			.map((h) => h.pid)
			.join(', ')}${items.length > 3 ? ' and more' : ''}`
	const parts: string[] = []
	if (service) parts.push('Namzu’s background service was still running and could not be stopped.')
	if (others.length > 0)
		parts.push(`Something Namzu started is still running (process number ${list(others)}).`)
	const closeRefused = copies.some((h) => h.refused)
	if (copies.length > 0)
		parts.push(
			closeRefused
				? `Another copy of Namzu is open (process number ${list(copies)}) and Namzu isn’t allowed to close it.`
				: `Another copy of Namzu is open (process number ${list(copies)}).`,
		)
	if (parts.length === 0) return ''
	const ask =
		copies.length > 0
			? closeRefused
				? 'Close it yourself, then press Try again.'
				: 'Close it and update, or close it yourself and press Try again.'
			: 'Press Try again.'
	return `Couldn’t update Namzu. ${parts.join(' ')} Your current version is still in place and nothing was changed. ${ask}`
}

/** True when the message offers to close the other copy: a copy is left and none refused. */
export function canCloseCopies(holders: readonly Holder[]): boolean {
	const copies = holders.filter((h) => h.role === 'copy')
	return copies.length > 0 && !copies.some((h) => h.refused)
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
		// The launcher cannot tell what holds it: everything it names that is not the service is
		// an app program this install did not start, so it reads as a second copy.
		return parseHolders(parsed.holders).map((h) =>
			h.role === 'app' ? { ...h, role: 'copy' as const } : h,
		)
	} catch {
		return []
	}
}

export function parseHolders(value: unknown): Holder[] {
	if (!Array.isArray(value)) return []
	const found: Holder[] = []
	for (const item of value.slice(0, 16)) {
		const h = item as { pid?: unknown; role?: unknown; started?: unknown; image?: unknown }
		if (typeof h.pid === 'number' && Number.isInteger(h.pid) && h.pid > 0)
			if (h.role === 'service' || h.role === 'app' || h.role === 'copy')
				found.push({
					pid: h.pid,
					role: h.role,
					...((item as { refused?: unknown }).refused === true ? { refused: true as const } : {}),
					...(typeof h.started === 'number' && typeof h.image === 'string'
						? { started: h.started, image: h.image }
						: {}),
				})
	}
	return found
}

/** UTF-8 first: the console's own code page would turn a path with Turkish letters into one that matches nothing. */
export const processTableScript =
	'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId):$(if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks })`t$($_.ParentProcessId)`t$($_.ExecutablePath)`t$($_.CommandLine)" }'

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
					resolve(longImages(parseProcessTable(stdout)))
				},
			)
		})
}

/**
 * A program path spelled with 8.3 short names (`PROGRA~1`) names the same file as the long one but
 * would not match the install root. Only such a row is resolved; one that cannot be resolved is
 * kept as it is, and so is never mistaken for this install.
 */
export function longImages(
	rows: ProcInfo[],
	resolve: (path: string) => string = (p) => realpathSync.native(p),
): ProcInfo[] {
	return rows.map((row) => {
		if (!/~\d/.test(row.image)) return row
		try {
			return { ...row, image: resolve(row.image) }
		} catch {
			return row
		}
	})
}

export function parseProcessTable(text: string): ProcInfo[] {
	const rows: ProcInfo[] = []
	for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
		const [pid, ppid, image, ...rest] = line.split('\t')
		const [number, ticks] = (pid ?? '').split(':')
		const id = Number.parseInt(number ?? '', 10)
		if (!Number.isInteger(id) || id <= 0 || !image) continue
		rows.push({
			// Ticks of 100 ns since year 1, as the system counts them.
			...(Number(ticks) > 0
				? { started: Math.floor(Number(ticks) / 10_000) - 62135596800000 }
				: {}),
			pid: id,
			parentPid: Number.parseInt(ppid ?? '', 10) || 0,
			image,
			commandLine: rest.join('\t'),
		})
	}
	return rows
}
