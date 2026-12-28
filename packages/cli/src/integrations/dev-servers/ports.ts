/**
 * What can be learned about a local port: whether it is taken, who listens on it, whether that
 * process belongs to a command we started, and whether it answers. Everything here only reads.
 * What cannot be read is reported as unknown, never guessed.
 */

import { execFile } from 'node:child_process'
import { connect, createServer } from 'node:net'

const PROBE_TIMEOUT_MS = 2_000
const COMMAND_TIMEOUT_MS = 8_000
const LOOPBACK = ['127.0.0.1', '::1'] as const
/** How far up a process's parents are followed. */
const MAX_PARENTS = 32

export interface Listener {
	readonly pid: number
	readonly name?: string
}

/** `ours`: started by the command. `foreign`: certainly not. `unknown`: it could not be read. */
export type Ownership = 'ours' | 'foreign' | 'unknown'

/** Runs a system program that only reads; undefined when there is no such program or it failed. */
export type ReadCommand = (program: string, args: readonly string[]) => Promise<string | undefined>

const read: ReadCommand = (program, args) =>
	new Promise((resolve) => {
		execFile(
			program,
			[...args],
			{ timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
			(error, stdout) => resolve(error ? undefined : stdout),
		)
	})

function connects(host: string, port: number, withinMs: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect({ host, port })
		const done = (answer: boolean) => {
			socket.destroy()
			resolve(answer)
		}
		socket.setTimeout(withinMs, () => done(false))
		socket.once('connect', () => done(true))
		socket.once('error', () => done(false))
	})
}

/** Whether something listens on the port on this machine's own addresses. */
export async function portTaken(port: number, withinMs = PROBE_TIMEOUT_MS): Promise<boolean> {
	const answers = await Promise.all(LOOPBACK.map((host) => connects(host, port, withinMs)))
	return answers.includes(true)
}

/**
 * Whether the system refuses this machine's own programs the port: binding it is not permitted,
 * which is what a reserved port answers. A port that is merely taken answers differently.
 */
export function portReserved(
	port: number,
	platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
	// macOS refuses a low port on one address and grants it on all of them: that proves nothing.
	if (platform === 'darwin' && port < 1024) return Promise.resolve(false)
	return new Promise((resolve) => {
		const server = createServer()
		server.once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'EACCES'))
		server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)))
	})
}

/** A port nothing listens on, chosen by the system. */
export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer()
		server.once('error', reject)
		server.listen(0, '127.0.0.1', () => {
			const address = server.address()
			const port = typeof address === 'object' && address ? address.port : 0
			server.close(() => (port ? resolve(port) : reject(new Error('No free port.'))))
		})
	})
}

/** Whether a web server answers on the port: any response counts, whatever its status. */
export async function httpAnswers(port: number, secure: boolean): Promise<boolean> {
	const { request } = secure ? await import('node:https') : await import('node:http')
	for (const host of LOOPBACK) {
		const answered = await new Promise<boolean>((resolve) => {
			const call = request(
				{
					host,
					port,
					method: 'HEAD',
					path: '/',
					timeout: PROBE_TIMEOUT_MS,
					// A development server's own certificate; nothing is sent but the request line.
					...(secure ? { rejectUnauthorized: false } : {}),
				},
				(response) => {
					response.resume()
					resolve(true)
				},
			)
			call.once('timeout', () => call.destroy())
			call.once('error', () => resolve(false))
			call.once('close', () => resolve(false))
			call.end()
		})
		if (answered) return true
	}
	return false
}

/** `lsof -Fpc`: a `p<pid>` line, then the `c<name>` of that process. */
export function parseLsof(output: string): Listener[] {
	const found = new Map<number, Listener>()
	let pid: number | undefined
	for (const line of output.split('\n')) {
		if (line.startsWith('p')) {
			pid = Number(line.slice(1))
			if (Number.isInteger(pid) && pid > 0) found.set(pid, { pid })
			else pid = undefined
		} else if (line.startsWith('c') && pid !== undefined) {
			found.set(pid, { pid, name: line.slice(1).trim() })
		}
	}
	return [...found.values()]
}

/** `ss -ltnpH`: `users:(("node",pid=12,fd=19),...)`, absent for a process that may not be read. */
export function parseSs(output: string): Listener[] {
	const found = new Map<number, Listener>()
	for (const match of output.matchAll(/\("([^"]*)",pid=(\d+)/gu)) {
		const pid = Number(match[2])
		found.set(pid, { pid, name: match[1] as string })
	}
	return [...found.values()]
}

/**
 * `netstat -ano`: the lines that listen on the port. A listening line is told by its empty remote
 * address, so the language Windows writes the state in does not matter.
 */
export function parseNetstat(output: string, port: number): number[] {
	const found = new Set<number>()
	for (const line of output.split(/\r?\n/u)) {
		const [protocol, local, remote, ...rest] = line.trim().split(/\s+/u)
		if (protocol !== 'TCP' || local === undefined || !local.endsWith(`:${port}`)) continue
		if (remote !== '0.0.0.0:0' && remote !== '[::]:0') continue
		const pid = Number(rest.at(-1))
		if (Number.isInteger(pid) && pid > 0) found.add(pid)
	}
	return [...found]
}

/** `tasklist /FO CSV /NH`: the image name is the first field. */
export function parseTasklist(output: string): string | undefined {
	return /^"([^"]+)"/u.exec(output.trim())?.[1]
}

/** Who listens on the port; empty when it could not be read. */
export async function listenersOf(
	port: number,
	platform: NodeJS.Platform = process.platform,
	command: ReadCommand = read,
): Promise<readonly Listener[]> {
	if (platform === 'win32') {
		const table = await command('netstat', ['-ano'])
		if (table === undefined) return []
		return Promise.all(
			parseNetstat(table, port).map(async (pid) => {
				const listed = await command('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
				const name = listed === undefined ? undefined : parseTasklist(listed)
				return { pid, ...(name === undefined ? {} : { name }) }
			}),
		)
	}
	const open = await command('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'])
	if (open !== undefined) return parseLsof(open)
	if (platform !== 'linux') return []
	const sockets = await command('ss', ['-ltnpH', `sport = :${port}`])
	return sockets === undefined ? [] : parseSs(sockets)
}

/**
 * Whether process `pid` came from the command whose process is `root`: it, one of its parents, or
 * its process group (off Windows the command leads a group of its own). On Windows a parent may
 * be gone and the chain broken, so there a process is never called foreign.
 */
export async function ownershipOf(
	pid: number,
	root: number,
	platform: NodeJS.Platform = process.platform,
	command: ReadCommand = read,
): Promise<Ownership> {
	let at = pid
	for (let step = 0; step < MAX_PARENTS; step += 1) {
		if (at === root) return 'ours'
		if (platform === 'win32') {
			const answer = await command('powershell.exe', [
				'-NoProfile',
				'-NonInteractive',
				'-Command',
				`(Get-CimInstance Win32_Process -Filter 'ProcessId=${at}').ParentProcessId`,
			])
			const parent = Number(answer?.trim())
			if (!Number.isInteger(parent) || parent <= 4) return 'unknown'
			at = parent
			continue
		}
		const answer = await command('ps', ['-o', 'ppid=,pgid=', '-p', String(at)])
		const [parent, group] = (answer ?? '').trim().split(/\s+/u).map(Number)
		if (!Number.isInteger(parent) || !Number.isInteger(group)) return 'unknown'
		if (group === root) return 'ours'
		if ((parent as number) <= 1) return 'foreign'
		at = parent as number
	}
	return 'unknown'
}

/** The port at the end of a written address: `*:5173`, `127.0.0.1:5173`, `[::1]:5173`. */
const portIn = (address: string): number | undefined => {
	const port = Number(address.slice(address.lastIndexOf(':') + 1))
	return Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined
}

const sorted = (ports: Iterable<number | undefined>): number[] =>
	[...new Set([...ports].filter((port): port is number => port !== undefined))].sort(
		(a, b) => a - b,
	)

/**
 * The ports the command whose process is `root` listens on: those of its process group, and on
 * Windows of it and what it started. Empty where that could not be read.
 */
export async function portsOf(
	root: number,
	platform: NodeJS.Platform = process.platform,
	command: ReadCommand = read,
): Promise<readonly number[]> {
	if (platform === 'win32') return windowsPortsOf(root, command)
	const open = await command('lsof', [
		'-nP',
		'-a',
		'-g',
		String(root),
		'-iTCP',
		'-sTCP:LISTEN',
		'-Fn',
	])
	if (open !== undefined)
		return sorted(
			open.split('\n').flatMap((line) => (line.startsWith('n') ? [portIn(line.trim())] : [])),
		)
	if (platform !== 'linux') return []
	const sockets = await command('ss', ['-ltnpH'])
	const listening = (sockets ?? '').split('\n').flatMap((line) => {
		const port = portIn(line.trim().split(/\s+/u)[3] ?? '')
		return parseSs(line).map(({ pid }) => ({ pid, port }))
	})
	const ours = await Promise.all(
		listening.map(async ({ pid, port }) => {
			const group = await command('ps', ['-o', 'pgid=', '-p', String(pid)])
			return Number(group?.trim()) === root ? port : undefined
		}),
	)
	return sorted(ours)
}

async function windowsPortsOf(root: number, command: ReadCommand): Promise<readonly number[]> {
	const [table, processes] = await Promise.all([
		command('netstat', ['-ano']),
		command('powershell.exe', [
			'-NoProfile',
			'-NonInteractive',
			'-Command',
			'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }',
		]),
	])
	if (table === undefined) return []
	const parents = new Map(
		(processes ?? '').split(/\r?\n/u).map((line) => {
			const [pid, parent] = line.trim().split(/\s+/u).map(Number)
			return [pid as number, parent as number]
		}),
	)
	const started = (pid: number): boolean => {
		let at: number | undefined = pid
		for (let step = 0; step < MAX_PARENTS && at !== undefined && at > 4; step += 1) {
			if (at === root) return true
			at = parents.get(at)
		}
		return false
	}
	return sorted(
		table.split(/\r?\n/u).map((line) => {
			const [protocol, local, remote, ...rest] = line.trim().split(/\s+/u)
			if (protocol !== 'TCP' || (remote !== '0.0.0.0:0' && remote !== '[::]:0')) return undefined
			return started(Number(rest.at(-1))) ? portIn(local ?? '') : undefined
		}),
	)
}
