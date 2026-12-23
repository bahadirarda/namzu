import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { win32 } from 'node:path'

/**
 * The name a turn writes into its writer lease: `namzu:<pid>:<turnId>@<place>`.
 *
 * A process id is valid only where it was issued. The place says where: a short token for the
 * machine's host name, its own identity and, on Linux, the process-id namespace. A reader may take a
 * dead process id as proof that the holder is gone only when its own place is the same
 * ({@link holderProcessIsGone}). A holder written before the place existed ends at the turn id and
 * carries no place.
 */

/** The lengths and shape of the place token: the first 12 hex characters of a SHA-256. */
const PLACE_LENGTH = 12
const PLACE_TAIL = new RegExp(`@([0-9a-f]{${PLACE_LENGTH}})$`)
const HOLDER = /^namzu:([0-9]+):([\s\S]+)$/

/** What a place is made from; a seam so a test can say two places apart. */
export interface PlaceSource {
	readonly hostName: string
	/** The target of `/proc/self/ns/pid`, or undefined where it cannot be read. */
	readonly pidNamespace?: string | undefined
	/**
	 * The machine's own identity (`/etc/machine-id`, the hardware UUID on macOS, the machine GUID
	 * on Windows), or undefined where it cannot be read.
	 */
	readonly machineId?: string | undefined
}

/** The token for a host name and an optional process-id namespace identity. */
export function placeOf(source: PlaceSource): string {
	let material = `host:${source.hostName}`
	if (source.pidNamespace) material += `\npidns:${source.pidNamespace}`
	if (source.machineId) material += `\nmachine:${source.machineId}`
	return createHash('sha256').update(material).digest('hex').slice(0, PLACE_LENGTH)
}

function readPidNamespace(): string | undefined {
	try {
		return readlinkSync('/proc/self/ns/pid')
	} catch {
		return undefined
	}
}

function readMachineId(): string | undefined {
	if (process.platform === 'darwin')
		return commandField(
			'/usr/sbin/ioreg',
			['-rd1', '-c', 'IOPlatformExpertDevice'],
			/"IOPlatformUUID"\s*=\s*"([^"]+)"/,
		)
	if (process.platform === 'win32')
		return commandField(
			win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
			['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
			/MachineGuid\s+REG_SZ\s+(\S+)/,
		)
	for (const path of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
		try {
			const id = readFileSync(path, 'utf8').trim()
			if (id !== '') return id
		} catch {
			// try the next, or go without
		}
	}
	return undefined
}

/** One field of a system command's answer; undefined when it cannot be run or does not say. */
function commandField(file: string, args: readonly string[], field: RegExp): string | undefined {
	try {
		const answer = execFileSync(file, args, {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			timeout: 2_000,
			windowsHide: true,
		})
		return field.exec(answer)?.[1]
	} catch {
		return undefined
	}
}

let cachedPlace: string | undefined

/** Where this process's process id is valid. Computed once per process, when first asked. */
export function currentPlace(): string {
	cachedPlace ??= placeOf({
		hostName: hostname(),
		pidNamespace: readPidNamespace(),
		// Elsewhere than Linux a host name is all there is besides the machine's identity, and two
		// computers can share a name. One that cannot say which it is takes a place of this process's
		// own: no holder is then taken for a neighbour's, and every lease lasts its term.
		machineId: readMachineId() ?? (process.platform === 'linux' ? undefined : randomUUID()),
	})
	return cachedPlace
}

/** A turn's holder name. `tail` is the turn id (or, for a whole-session operation, the session id). */
export function turnHolder(tail: string, options: { pid?: number; place?: string } = {}): string {
	return `namzu:${options.pid ?? process.pid}:${tail}@${options.place ?? currentPlace()}`
}

export interface ParsedTurnHolder {
	readonly pid: number
	readonly turnId: string
	/** Absent for a holder written before the place existed. */
	readonly place?: string
}

/** Read a holder name; `null` when it is not a turn-shaped holder (another writer's name). */
export function parseTurnHolder(holder: string): ParsedTurnHolder | null {
	const match = HOLDER.exec(holder)
	if (!match) return null
	const pid = Number(match[1])
	if (!Number.isSafeInteger(pid)) return null
	let turnId = match[2] as string
	let place: string | undefined
	const tail = PLACE_TAIL.exec(turnId)
	if (tail) {
		place = tail[1]
		turnId = turnId.slice(0, turnId.length - tail[0].length)
	}
	if (turnId === '') return null
	return place === undefined ? { pid, turnId } : { pid, turnId, place }
}

/**
 * Whether the process a holder names is provably not running: a turn-shaped name, issued in this
 * place, whose process id no process here has. Nothing else is proof. A holder with no place
 * (written by an older version), one from another place (another machine, a container, a second
 * system sharing the folder), another writer's kind of name, this process's own id, an id some
 * process has again, and one this process may not signal all read as still there, and only the
 * lease's own expiry frees them.
 */
export function holderProcessIsGone(
	holder: string,
	processExists: (pid: number) => boolean = hasProcess,
): boolean {
	const parsed = parseTurnHolder(holder)
	if (!parsed || parsed.place === undefined || parsed.place !== currentPlace()) return false
	if (parsed.pid <= 0 || parsed.pid === process.pid) return false
	return !processExists(parsed.pid)
}

function hasProcess(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		// Only "no such process" is proof. EPERM means it exists and is not ours.
		return (error as NodeJS.ErrnoException).code !== 'ESRCH'
	}
}
