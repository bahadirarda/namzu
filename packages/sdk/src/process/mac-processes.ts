import { resolve } from 'node:path'

/**
 * The programs of a command that a signal to its process group does not reach, on macOS.
 *
 * A program that starts a session of its own leaves the group. macOS has no `/proc`, so the
 * two ways there are of finding it are read from `ps`:
 *
 * - its parents: while the chain up to the command's own process is unbroken, it is a
 *   descendant of that process whatever session it is in;
 * - the environment tag, for one whose parent has ended. The system hides the environment of
 *   its own programs (`/bin`, `/usr/bin`), so such a one is not found this way.
 *
 * A program started by a command with `&` that has nothing to do with the command being
 * stopped is neither: its parent chain does not pass through that command, and its tag is
 * another one's.
 */

/** One process as the table lists it. */
export interface ProcessRow {
	readonly pid: number
	readonly ppid: number
	readonly pgid: number
	/** When it started, as `ps` words it: with the pid it says which process this is. */
	readonly started: string
	/** The path of its program. */
	readonly program: string
}

/** The columns {@link parseProcessRows} reads; `LC_ALL=C` fixes how the start time is worded. */
export const PROCESS_TABLE_ARGS = ['-axo', 'pid=,ppid=,pgid=,lstart=,comm='] as const

/** Every process's command line with its environment after it (`-E`), where it may be read. */
export const PROCESS_ENVIRONMENT_ARGS = ['-axEww', '-o', 'pid=,command='] as const

const ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+[\d:]{8}\s+\d{4})\s(.*)$/

export function parseProcessRows(table: string): ProcessRow[] {
	const rows: ProcessRow[] = []
	for (const line of table.split('\n')) {
		const read = ROW.exec(line)
		if (!read) continue
		const [, pid, ppid, pgid, started, program] = read as unknown as string[]
		rows.push({
			pid: Number(pid),
			ppid: Number(ppid),
			pgid: Number(pgid),
			started: started as string,
			program: (program as string).trim(),
		})
	}
	return rows
}

/** The pids whose line holds `entry` (`NAME=value`) as a whole word of its environment. */
export function pidsWithEnvironment(listing: string, entry: string): number[] {
	const pids: number[] = []
	for (const line of listing.split('\n')) {
		if (!line.includes(entry)) continue
		// `ps` writes a newline inside a value as `\012`, so a line is one process.
		if (!`${line} `.includes(` ${entry} `)) continue
		const pid = /^\s*(\d+)\s/.exec(line)?.[1]
		if (pid !== undefined) pids.push(Number(pid))
	}
	return pids
}

/**
 * A program of an application bundle. An application a command opens (`open`) is started by the
 * system with the command's environment, but it is not a program of the command: it stays.
 * The language runtimes that ship as a bundle inside a framework are not applications here, nor
 * are the command-line tools a developer bundle keeps in its `Developer` folder.
 */
function inApplication(program: string): boolean {
	const inside = '.app/Contents/'
	const bundle = program.indexOf(inside)
	if (bundle === -1 || program.slice(0, bundle).includes('.framework/')) return false
	const rest = program.slice(bundle + inside.length)
	return !rest.startsWith('Developer/') || rest.includes(inside)
}

/**
 * Of `rows`, what belongs to one command and is outside its process group.
 *
 * `root` is the command's own process while it runs; once it has ended its pid may be another's,
 * so it is left out. `known` is what an earlier signal to the same command found, by pid and
 * start time: a stop's second signal comes after the parents are gone. `tagged` are the pids
 * whose environment carries the command's tag. `self` is this process: it and what started it
 * are never signalled. `runtime` is the program this process runs as: where that is an
 * application's own executable, a command runs its scripts with it and they are no application.
 */
export function commandPrograms(params: {
	readonly rows: readonly ProcessRow[]
	readonly root?: number
	readonly group: number
	readonly known?: ReadonlyMap<number, string>
	readonly tagged?: readonly number[]
	readonly self: number
	readonly runtime?: string
}): {
	/** Every process found, to be remembered for a later signal. */
	readonly found: Map<number, string>
	/** The ones a signal to the group does not reach. */
	readonly outside: number[]
} {
	const byPid = new Map<number, ProcessRow>()
	const children = new Map<number, ProcessRow[]>()
	for (const row of params.rows) {
		byPid.set(row.pid, row)
		const siblings = children.get(row.ppid)
		if (siblings) siblings.push(row)
		else children.set(row.ppid, [row])
	}
	const own = new Set<number>()
	for (let at = params.self; at > 1 && !own.has(at); at = byPid.get(at)?.ppid ?? 0) own.add(at)

	/** The furthest parent of a process that is neither the system's first nor this one's line. */
	const eldest = (row: ProcessRow): ProcessRow => {
		let at = row
		const seen = new Set<number>()
		while (at.ppid > 1 && !own.has(at.ppid) && !seen.has(at.ppid)) {
			seen.add(at.pid)
			const parent = byPid.get(at.ppid)
			if (!parent) break
			at = parent
		}
		return at
	}

	const queue: ProcessRow[] = []
	if (params.root !== undefined) queue.push(...(children.get(params.root) ?? []))
	for (const [pid, started] of params.known ?? []) {
		const row = byPid.get(pid)
		if (row && row.started === started) queue.push(row)
	}
	for (const pid of params.tagged ?? []) {
		const row = byPid.get(pid)
		if (!row) continue
		const { program } = eldest(row)
		// `ps` words the path as it was started, which may step up out of a folder.
		const ownRuntime = params.runtime !== undefined && resolve(program) === params.runtime
		if (ownRuntime || !inApplication(program)) queue.push(row)
	}

	const found = new Map<number, string>()
	const outside: number[] = []
	for (let index = 0; index < queue.length; index++) {
		const row = queue[index] as ProcessRow
		if (row.pid <= 1 || own.has(row.pid) || found.has(row.pid)) continue
		found.set(row.pid, row.started)
		// The group's leader and members are signalled as the group.
		if (row.pgid !== params.group) outside.push(row.pid)
		queue.push(...(children.get(row.pid) ?? []))
	}
	return { found, outside }
}
