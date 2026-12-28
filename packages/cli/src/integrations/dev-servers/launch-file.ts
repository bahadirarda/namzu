/**
 * `.namzu/launch.json`: how a project's development servers are started.
 *
 * The file is the person's to read and edit, so comments are allowed. A wrong entry is left out
 * with its reason and the others still work. Reading it runs nothing: what an entry says becomes
 * one shell line, which is reviewed like any other before it runs.
 */

import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ShellDialect } from '@namzu/sdk'
import { appendJsoncArrayItem, editJsoncTopMember } from '../../tui/jsonc-edit.js'
import { parseJsonc } from '../../tui/jsonc.js'

export const LAUNCH_FILE = '.namzu/launch.json'
export const DEFAULT_PORT = 3000

const MAX_ENTRIES = 40
const MAX_NAME = 100

export interface DevServerEntry {
	readonly name: string
	/** The program and its arguments. Empty for an entry that only names an address. */
	readonly argv: readonly string[]
	/** The port the server listens on. */
	readonly port: number
	/** Absolute, and inside the project. */
	readonly cwd: string
	readonly env: Readonly<Record<string, string>>
	readonly url?: string
	readonly autoPort?: boolean
}

export interface SkippedEntry {
	readonly name: string
	readonly reason: string
	/**
	 * The entry as it would be, where all that is wrong with it is that its folder is not there:
	 * the application lists it and can say so. It is never run.
	 */
	readonly absent?: DevServerEntry
}

export interface LaunchFile {
	readonly entries: readonly DevServerEntry[]
	readonly skipped: readonly SkippedEntry[]
	readonly autoVerify?: boolean
}

export class LaunchFileError extends Error {}

/** An entry that is sound but for its folder. */
class FolderMissing extends Error {
	constructor(readonly entry: DevServerEntry) {
		super('its "cwd" folder does not exist')
	}
}

/** The file of the project at `root`, or undefined where there is none. */
export async function readLaunchFile(root: string): Promise<LaunchFile | undefined> {
	let text: string
	try {
		text = await readFile(join(root, LAUNCH_FILE), 'utf8')
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code
		if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
		throw new LaunchFileError(`${LAUNCH_FILE} could not be read: ${(error as Error).message}`)
	}
	return parseLaunchFile(text, root)
}

/**
 * Whether changes are to be checked in the browser on their own: yes unless the file says
 * `"autoVerify": false`, which a project without the file does not say.
 */
export async function autoVerifyOf(root: string): Promise<boolean> {
	try {
		const document = parseJsonc(await readFile(join(root, LAUNCH_FILE), 'utf8'))
		return !(isRecord(document) && document.autoVerify === false)
	} catch {
		return true
	}
}

/**
 * Writes `autoVerify` into the project's file, keeping the rest of it as it is. Only the file that
 * is there is changed: none is made, and a link is not followed.
 */
export async function setAutoVerify(root: string, on: boolean): Promise<void> {
	const path = join(root, LAUNCH_FILE)
	const found = await lstat(path)
	if (!found.isFile() || (await realpath(path)) !== join(await realpath(root), LAUNCH_FILE))
		throw new LaunchFileError(`${LAUNCH_FILE} is a link.`)
	const next = editJsoncTopMember(await readFile(path, 'utf8'), 'autoVerify', on)
	const half = `${path}.${process.pid}.tmp`
	try {
		await writeFile(half, next, { flag: 'wx', mode: found.mode & 0o777 })
		await rename(half, path)
	} finally {
		await rm(half, { force: true })
	}
}

/** How an entry could not be added to the project's file. */
export type AddEntryRefusal = 'name-exists' | 'refused' | 'write-failed'

/** A file past this is not one a person writes, and is left alone. */
const MAX_FILE_BYTES = 256 * 1024

/**
 * Adds an entry to the project's file, making the file where there is none and keeping what is in
 * it as it is where there is one. A link, a folder or file outside the project, a name an entry
 * already has, and a file that cannot be changed without rewriting it, are each left as they are.
 */
export async function addLaunchEntry(
	root: string,
	entry: {
		readonly name: string
		readonly argv: readonly string[]
		readonly port: number
	},
): Promise<AddEntryRefusal | undefined> {
	const path = join(root, LAUNCH_FILE)
	const [executable, ...args] = entry.argv
	const written = {
		name: entry.name,
		runtimeExecutable: executable,
		runtimeArgs: args,
		port: entry.port,
	}
	try {
		const real = await realpath(root)
		const folder = join(path, '..')
		await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
			if (error.code !== 'EEXIST') throw error
		})
		if ((await realpath(folder)) !== join(real, LAUNCH_FILE, '..')) return 'refused'
		let found: Awaited<ReturnType<typeof lstat>> | undefined
		try {
			found = await lstat(path)
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
		}
		if (!found) {
			const document = { version: '0.0.1', configurations: [written] }
			// Exclusive: a file that appeared meanwhile is not written over.
			await writeFile(path, `${JSON.stringify(document, null, '\t')}\n`, {
				flag: 'wx',
			})
			return undefined
		}
		if (!found.isFile() || found.size > MAX_FILE_BYTES) return 'refused'
		if ((await realpath(path)) !== join(real, LAUNCH_FILE)) return 'refused'
		const text = await readFile(path, 'utf8')
		let next: string
		try {
			const document = parseJsonc(text)
			const list = isRecord(document) ? document.configurations : undefined
			if (!Array.isArray(list)) return 'refused'
			const wanted = entry.name.toLowerCase()
			const taken = list.some(
				(item) =>
					isRecord(item) &&
					typeof item.name === 'string' &&
					item.name.trim().toLowerCase() === wanted,
			)
			if (taken) return 'name-exists'
			next = appendJsoncArrayItem(text, 'configurations', written)
		} catch {
			return 'refused'
		}
		const half = `${path}.${process.pid}.tmp`
		try {
			await writeFile(half, next, {
				flag: 'wx',
				mode: Number(found.mode) & 0o777,
			})
			await rename(half, path)
		} finally {
			await rm(half, { force: true })
		}
		return undefined
	} catch {
		return 'write-failed'
	}
}

export async function parseLaunchFile(text: string, root: string): Promise<LaunchFile> {
	let document: unknown
	try {
		document = parseJsonc(text)
	} catch (error) {
		throw new LaunchFileError(`${LAUNCH_FILE} is not valid JSON: ${(error as Error).message}`)
	}
	const list = isRecord(document) ? document.configurations : undefined
	if (!isRecord(document) || !Array.isArray(list))
		throw new LaunchFileError(`${LAUNCH_FILE} has no "configurations" list.`)
	const entries: DevServerEntry[] = []
	const skipped: SkippedEntry[] = []
	const names = new Set<string>()
	for (const [index, item] of list.slice(0, MAX_ENTRIES).entries()) {
		const given = isRecord(item) && typeof item.name === 'string' ? item.name.trim() : ''
		const name = given || `entry ${index + 1}`
		try {
			if (!isRecord(item)) throw new Error('it is not an object')
			if (!given) throw new Error('it has no "name"')
			if (given.length > MAX_NAME) throw new Error('its name is too long')
			if (names.has(given)) throw new Error('another entry has this name')
			entries.push(await entryOf(given, item, root))
			names.add(given)
		} catch (error) {
			skipped.push({
				name,
				reason: (error as Error).message,
				...(error instanceof FolderMissing ? { absent: error.entry } : {}),
			})
		}
	}
	for (const item of list.slice(MAX_ENTRIES))
		skipped.push({
			name: isRecord(item) && typeof item.name === 'string' ? item.name : 'an entry',
			reason: `only the first ${MAX_ENTRIES} entries are read`,
		})
	return {
		entries,
		skipped,
		...(typeof document.autoVerify === 'boolean' ? { autoVerify: document.autoVerify } : {}),
	}
}

async function entryOf(
	name: string,
	item: Record<string, unknown>,
	root: string,
): Promise<DevServerEntry> {
	const expand = (value: string) =>
		value.replace(/\$\{(?:workspaceFolder|workspaceRoot)\}/gu, () => root)
	const text = (key: string): string | undefined => {
		const value = item[key]
		if (value === undefined) return undefined
		if (typeof value !== 'string' || value.trim() === '' || /[\0\r\n]/u.test(value))
			throw new Error(`"${key}" must be a line of text`)
		return expand(value)
	}
	const list = (key: string): string[] => {
		const value = item[key]
		if (value === undefined) return []
		if (
			!Array.isArray(value) ||
			!value.every((part) => typeof part === 'string' && !/[\0\r\n]/u.test(part))
		)
			throw new Error(`"${key}" must be a list of texts`)
		return (value as string[]).map(expand)
	}

	const executable = text('runtimeExecutable')
	const program = text('program')
	const runtimeArgs = list('runtimeArgs')
	const args = list('args')
	const runner = executable ?? (program === undefined ? undefined : 'node')
	const argv =
		runner === undefined
			? []
			: [runner, ...runtimeArgs, ...(program === undefined ? [] : [program]), ...args]
	if (runner === undefined && (runtimeArgs.length > 0 || args.length > 0))
		throw new Error('it has arguments but no "runtimeExecutable" or "program"')

	if (
		item.port !== undefined &&
		(typeof item.port !== 'number' || !Number.isInteger(item.port) || !validPort(item.port))
	)
		throw new Error('"port" must be a number from 1 to 65535')
	const declared = item.port as number | undefined

	const env: Record<string, string> = {}
	if (item.env !== undefined) {
		if (!isRecord(item.env)) throw new Error('"env" must be an object')
		for (const [key, value] of Object.entries(item.env)) {
			if (!/^[A-Za-z_]\w*$/u.test(key)) throw new Error(`"${key}" is not a variable name`)
			if (typeof value !== 'string' || /[\0\r\n]/u.test(value))
				throw new Error(`"env.${key}" must be a line of text`)
			env[key] = expand(value)
		}
	}

	if (item.autoPort !== undefined && typeof item.autoPort !== 'boolean')
		throw new Error('"autoPort" must be true or false')

	const url = text('url')
	let address: URL | undefined
	if (url !== undefined) {
		try {
			address = new URL(url)
		} catch {
			throw new Error('"url" is not an address')
		}
		if (address.protocol !== 'http:' && address.protocol !== 'https:')
			throw new Error('"url" must be an http or https address')
		if (address.username !== '' || address.password !== '')
			throw new Error('"url" must not hold a user name or password')
		if (isLocalAddress(url)) {
			if (address.pathname !== '/' || address.search !== '' || address.hash !== '')
				throw new Error('a local "url" names only the host and port')
			if (declared !== undefined && declared !== urlPort(address))
				throw new Error('"url" and "port" name different ports')
		}
	}
	if (runner === undefined && url === undefined && declared === undefined)
		throw new Error('it names no command and no address')

	const { folder: cwd, missing } = await insideRoot(root, text('cwd'))
	const port =
		declared ??
		(address ? urlPort(address) : undefined) ??
		portFrom(env.PORT) ??
		portInArgs(argv) ??
		DEFAULT_PORT

	const entry: DevServerEntry = {
		name,
		argv,
		port,
		cwd,
		env,
		...(url === undefined ? {} : { url }),
		...(typeof item.autoPort === 'boolean' ? { autoPort: item.autoPort } : {}),
	}
	if (missing) throw new FolderMissing(entry)
	return entry
}

/** `cwd` as an absolute folder of the project: a path or a link that leads out of it is refused. */
async function insideRoot(
	root: string,
	cwd: string | undefined,
): Promise<{ readonly folder: string; readonly missing?: true }> {
	const base = resolve(root)
	if (cwd === undefined) return { folder: base }
	const folder = resolve(base, cwd)
	const within = (from: string, to: string) => {
		const below = relative(from, to)
		return below === '' || (below !== '..' && !below.startsWith(`..${sep}`) && !isAbsolute(below))
	}
	if (!within(base, folder)) throw new Error('"cwd" is outside the project')
	const [realBase, real] = await Promise.all([
		realpath(base),
		realpath(folder).catch(() => undefined),
	])
	if (real === undefined) return { folder, missing: true }
	if (!within(realBase, real)) throw new Error('"cwd" is outside the project')
	return { folder }
}

/** The address a server's page is opened at, once it is known which port it really uses. */
export function pageAddress(entry: DevServerEntry, port: number): string {
	if (entry.url === undefined) return `http://localhost:${port}`
	if (port === entry.port || !isLocalAddress(entry.url)) return entry.url
	const address = new URL(entry.url)
	address.port = String(port)
	return address.toString()
}

/** Whether an address is this machine's own. */
export function isLocalAddress(url: string): boolean {
	let host: string
	try {
		host = new URL(url).hostname.toLowerCase()
	} catch {
		return false
	}
	return (
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host === '[::1]' ||
		/^127(?:\.\d{1,3}){3}$/u.test(host)
	)
}

/**
 * The one shell line that starts `entry` on `port`: its folder when that is not the project's,
 * its variables with `PORT` first, then the program. What is reviewed is this line, so a file
 * changed afterwards changes nothing about what runs.
 */
export function commandLine(
	entry: DevServerEntry,
	port: number,
	dialect: ShellDialect,
	root: string,
): string {
	const argv = withPort(entry.argv, port)
	// A server's output is read by a person, in colour: it writes to a file, where a program would
	// leave its colours out. The entry's own wish for them stands.
	const colour: [string, string][] =
		'FORCE_COLOR' in entry.env || 'NO_COLOR' in entry.env ? [] : [['FORCE_COLOR', '1']]
	const variables: [string, string][] = [
		['PORT', String(port)],
		...colour,
		...Object.entries(entry.env).filter(([name]) => name !== 'PORT'),
	]
	const elsewhere = entry.cwd !== resolve(root)
	if (dialect === 'cmd') {
		return [
			...(elsewhere ? [`cd /d ${cmdWord(entry.cwd)}`] : []),
			...variables.map(([name, value]) => `set "${name}=${cmdValue(value)}"`),
			argv.map(cmdWord).join(' '),
		].join('&& ')
	}
	const run = [
		...variables.map(([name, value]) => `${name}=${shWord(value)}`),
		...argv.map((word, at) => (at === 0 && word.includes('=') ? quoted(word) : shWord(word))),
	].join(' ')
	return elsewhere ? `cd -- ${shWord(entry.cwd)} && ${run}` : run
}

const quoted = (word: string): string => `'${word.replace(/'/gu, `'\\''`)}'`

function shWord(word: string): string {
	return /^[\w@%+=:,./-]+$/u.test(word) ? word : quoted(word)
}

// cmd.exe has no quoting that keeps these as they are.
function cmdValue(value: string): string {
	if (/["%]/u.test(value)) throw new LaunchFileError('cmd.exe cannot be given a `"` or a `%`.')
	return value
}

function cmdWord(word: string): string {
	cmdValue(word)
	return /^[\w@+=:,./\\-]+$/u.test(word) ? word : `"${word}"`
}

const PORT_FLAG = /^(?:--port|-p)$/u
const PORT_ASSIGNED = /^(--port=|-p=)(\d+)$/u

/** The port a flag among the arguments names, or a `localhost:port` one of them holds. */
export function portInArgs(argv: readonly string[]): number | undefined {
	for (const at of argv.keys()) {
		const found = portFlagAt(argv, at)
		if (found !== undefined) return found
	}
	for (const word of argv) {
		const found = portFrom(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d+)\b/u.exec(word)?.[1])
		if (found !== undefined) return found
	}
	return undefined
}

/**
 * Whether the entry's server may be started on another port when its own is taken. `autoPort`
 * decides where it is set. Unset, it may only where the new port would reach the server: not where
 * its port is written into a place that is not rewritten (an argument, a variable, a package
 * script), nor where the script that runs cannot be told. Moving one of those would start it on a
 * port it does not use.
 */
export async function mayUseAnotherPort(entry: DevServerEntry): Promise<boolean> {
	if (entry.autoPort !== undefined) return entry.autoPort
	const kept = entry.argv.filter((_word, at) => at > 0 && !isPortValue(entry.argv, at))
	const variables = Object.entries(entry.env).filter(([name]) => name !== 'PORT')
	if (
		// A word with spaces in it is a command line of its own, as after `sh -c`.
		kept.some((word) =>
			/\s/u.test(word) ? pinsPort(word, entry.port) : holdsPort(word, entry.port),
		) ||
		variables.some(([, value]) => holdsPort(value, entry.port))
	)
		return false
	if (entry.argv.some((_word, at) => portFlagAt(entry.argv, at) !== undefined)) return true
	if (managerOf(entry.argv) === undefined) return true
	// An option before the script (`--prefix`, `--filter`, `-C`, `-w`) changes which one runs.
	if (entry.argv[1]?.startsWith('-')) return false
	const name = scriptName(entry.argv)
	if (name === undefined) return true
	const script = await packageScript(entry.cwd, name)
	return script !== undefined && !pinsPort(script, entry.port)
}

/** A port written into a script: a flag or `PORT=` with a number, or a local address with one. */
const FIXED_PORT =
	/(?:^|\s)(?:--port|-p)(?:=|\s+)\d+|\bPORT=\d+|(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d+/u

/**
 * A command that hands over to another script, or to a tool that runs several: which port is used
 * is then set somewhere that is not read here.
 */
const HANDS_OVER =
	/(?:^|[;&|(])\s*(?:(?:cross-env\s+)?(?:[A-Za-z_]\w*=\S*\s+)*)?(?:npm\s+(?:run|run-script|start|restart|-)|(?:yarn|pnpm)\s+(?!(?:exec|dlx|x|create|install|add|i)\b)[^\s;&|]|bun\s+run\s+[^\s./-][^\s./]*(?![^\s;&|)])|node\s+--run\b|(?:run-s|run-p|npm-run-all|concurrently|turbo|nx|lerna)(?![\w.-]))/u

/** `${PORT:-3000}`: the number is only used where no `PORT` is given. */
const PORT_DEFAULT = /\$\{PORT:?-\d+\}/gu

/** Whether the port stands in the text as a number of its own. */
function holdsPort(text: string, port: number): boolean {
	return new RegExp(`(?<!\\d)${port}(?!\\d)`, 'u').test(text.replace(PORT_DEFAULT, ''))
}

/** Whether a command line keeps a server on a port of its own, or may. */
function pinsPort(line: string, port: number): boolean {
	return holdsPort(line, port) || FIXED_PORT.test(line) || HANDS_OVER.test(line)
}

/** The package manager the arguments start with, if they start with one. */
function managerOf(argv: readonly string[]): string | undefined {
	return /(?:^|[\\/])(npm|yarn|pnpm|bun)(?:\.cmd|\.exe)?$/iu.exec(argv[0] ?? '')?.[1]?.toLowerCase()
}

/** The script a package manager is told to run; undefined for any other command. */
function scriptName(argv: readonly string[]): string | undefined {
	const manager = managerOf(argv)
	if (manager === undefined) return undefined
	const [, first, second] = argv
	if (first === 'run' || first === 'run-script') return second
	if (manager === 'npm') return first === 'start' ? 'start' : undefined
	// yarn, pnpm and bun run a script named alone; these words are their own commands.
	if (first === undefined || /^(?:exec|dlx|x|create)$/u.test(first)) return undefined
	return first
}

async function packageScript(folder: string, name: string): Promise<string | undefined> {
	try {
		const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as {
			scripts?: Record<string, unknown>
		}
		const script = manifest.scripts?.[name]
		return typeof script === 'string' ? script : undefined
	} catch {
		return undefined
	}
}

/** The port the flag at `at` names, `--port 1` and `--port=1` alike. */
function portFlagAt(argv: readonly string[], at: number): number | undefined {
	const word = argv[at] as string
	const assigned = PORT_ASSIGNED.exec(word)
	return portFrom(assigned?.[2] ?? (PORT_FLAG.test(word) ? argv[at + 1] : undefined))
}

/** Whether the word at `at` is where a port flag puts its number, so another one can be put there. */
function isPortValue(argv: readonly string[], at: number): boolean {
	const word = argv[at] as string
	return (
		PORT_ASSIGNED.test(word) ||
		(at > 0 && PORT_FLAG.test(argv[at - 1] as string) && /^\d+$/u.test(word))
	)
}

/** The arguments with every port flag naming `port`. */
export function withPort(argv: readonly string[], port: number): string[] {
	return argv.map((word, at) => {
		if (!isPortValue(argv, at)) return word
		const assigned = PORT_ASSIGNED.exec(word)
		return assigned ? `${assigned[1]}${port}` : String(port)
	})
}

const validPort = (port: number): boolean => port >= 1 && port <= 65_535

function portFrom(value: string | undefined): number | undefined {
	if (value === undefined || !/^\d+$/u.test(value)) return undefined
	const port = Number(value)
	return validPort(port) ? port : undefined
}

function urlPort(address: URL): number {
	if (address.port !== '') return Number(address.port)
	return address.protocol === 'https:' ? 443 : 80
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}
