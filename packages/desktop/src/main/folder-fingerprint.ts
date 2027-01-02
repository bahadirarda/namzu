import { type Hash, createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
	CONFIG_FILE,
	CONFIG_SECTIONS,
	PROJECT_SETTINGS_FILE,
	entryKind,
} from './folder-settings.js'

/**
 * A digest of what a folder carries that runs code or widens what may run: the same nine
 * sections of `namzu.config.json` and `.namzu/settings.json` and the `.namzu` trees the CLI's
 * project digest covers
 * (`packages/cli/src/schedule/store/digest.ts`) plus the skills and agents it loads. Desktop cannot import the CLI, so the list
 * is shared with `folder-settings.ts` and a test compares it with the CLI's source.
 *
 * `parts` keeps one hash per piece so a change can be named, not only noticed. A link records its target and
 * the content behind it. A file past what is read (`READ_BYTES`, `READ_FILES`) is compared by its size,
 * modification time and change time, which no write leaves as they were.
 */
export interface FolderFingerprint {
	algo: 'sha256'
	digest: string
	parts: Record<string, string>
}

/**
 * How much of the settings trees is read for one fingerprint, so that a very big folder costs no
 * more at each opening than these. What instructs the model (commands, agents, each `SKILL.md`)
 * has as much again to itself, so that other files never use it up.
 */
const READ_BYTES = 64 * 1024 * 1024
const READ_FILES = 4000
const INSTRUCTION_BYTES = 4 * 1024 * 1024
/** Entries listed at all; a part past them cannot be compared and is reported changed every time. */
const ENTRIES = 100_000
/** A tree with more entries at its top than this is one part, so the stored record stays small. */
const PARTS = 20000
const CONFIG_BYTES = 32 * 1024 * 1024
const TREES = ['commands', 'plugins', 'skills', 'agents'] as const

function sha(text: string | Buffer): string {
	return createHash('sha256').update(text).digest('hex')
}

/**
 * A part that cannot be checked (too many entries, links too deep, a settings file too large). A fresh value each time, so it
 * never equals a stored one and the folder is asked about instead of trusted unseen.
 */
function uncheckable(): string {
	return `uncheckable:${randomUUID()}`
}

/**
 * What a folder with nothing automatic in it reads as. It also stands for a reading that failed:
 * nothing was seen, so whatever the folder turns out to hold has changed since.
 */
export const NOTHING_SEEN: FolderFingerprint = { algo: 'sha256', digest: sha(''), parts: {} }

/** Key order must not matter: an editor that reorders keys is not a change. */
function stable(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
	if (value && typeof value === 'object')
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
			.join(',')}}`
	return JSON.stringify(value) ?? 'null'
}

/** What is left of one fingerprint's limits, and whether the part in hand went past one. */
interface Walk {
	read: { bytes: number; files: number }
	instructions: { bytes: number; files: number }
	seen: number
	over: boolean
}

function newWalk(bytes = READ_BYTES): Walk {
	return {
		read: { bytes, files: READ_FILES },
		instructions: { bytes: READ_BYTES, files: READ_FILES },
		seen: 0,
		over: false,
	}
}

async function hashFile(
	path: string,
	info: { size: number; mtimeMs: number; ctimeMs: number },
	hash: Hash,
	walk: Walk,
	instructs: boolean,
): Promise<void> {
	const left = instructs && info.size <= INSTRUCTION_BYTES ? walk.instructions : walk.read
	if (info.size > left.bytes || left.files <= 0) {
		hash.update(`big:${info.size}:${info.mtimeMs}:${info.ctimeMs}`)
		return
	}
	left.bytes -= info.size
	left.files--
	hash.update(`file:${info.size}:`)
	try {
		await pipeline(createReadStream(path), async (source) => {
			for await (const chunk of source) hash.update(chunk as Buffer)
		})
	} catch {
		hash.update('unreadable')
	}
}

/**
 * Hash one entry by what it holds. A link records where it points and then what is behind
 * it, since the CLI reads through links. `instructs` marks a file the model is told by.
 */
async function hashEntry(
	path: string,
	walk: Walk,
	hash: Hash,
	depth: number,
	instructs = false,
): Promise<void> {
	let info: Awaited<ReturnType<typeof lstat>>
	try {
		info = await lstat(path)
	} catch {
		hash.update('gone')
		return
	}
	if (info.isSymbolicLink()) {
		let target = ''
		try {
			target = await readlink(path)
		} catch {
			// An unreadable link still counts as a link.
		}
		hash.update(`link:${target}:`)
		if (depth >= 8) {
			walk.over = true
			return
		}
		let real: string
		try {
			real = await realpath(path)
		} catch {
			hash.update('dangling')
			return
		}
		await hashEntry(real, walk, hash, depth + 1, instructs)
		return
	}
	if (info.isDirectory()) {
		hash.update('dir{')
		let names: string[]
		try {
			names = (await readdir(path)).sort()
		} catch {
			hash.update('unreadable}')
			return
		}
		for (const name of names) {
			if (name === 'node_modules' || name === '.git') {
				hash.update(`skip:${name}\0`)
				continue
			}
			if (walk.seen++ >= ENTRIES) {
				walk.over = true
				return
			}
			hash.update(`${name}=`)
			const told = instructs || name === 'SKILL.md' || name === 'settings.json'
			await hashEntry(join(path, name), walk, hash, depth, told)
			hash.update('\0')
		}
		hash.update('}')
		return
	}
	if (info.isFile()) {
		await hashFile(path, info, hash, walk, instructs)
		return
	}
	hash.update('other')
}

async function treeParts(
	directory: string,
	prefix: string,
	parts: Record<string, string>,
	walk: Walk,
	instructs = false,
): Promise<void> {
	walk.over = false
	const kind = await entryKind(directory)
	if (kind === undefined) return
	const whole = async () => {
		const hash = createHash('sha256')
		await hashEntry(directory, walk, hash, 0, instructs)
		parts[prefix] = walk.over ? uncheckable() : hash.digest('hex')
	}
	if (kind === 'link') return whole()
	if (kind !== 'directory') return
	let top: string[]
	try {
		top = (await readdir(directory)).sort()
	} catch {
		parts[prefix] = 'unreadable'
		return
	}
	if (top.length > PARTS) return whole()
	for (const name of top) {
		const hash = createHash('sha256')
		walk.over = false
		await hashEntry(join(directory, name), walk, hash, 0, instructs || name === 'SKILL.md')
		parts[`${prefix}/${name}`] = walk.over ? uncheckable() : hash.digest('hex')
	}
}

/**
 * The sections of one shared settings file, as parts under `prefix` (`config` for
 * `namzu.config.json`, `settings` for `.namzu/settings.json`). Nothing is added for a file
 * that is not there, so a folder without the second file keeps the fingerprint it had.
 */
async function configParts(
	path: string,
	prefix: string,
	parts: Record<string, string>,
): Promise<void> {
	const kind = await entryKind(path)
	if (kind !== 'link' && kind !== 'file') return
	// Through a link too: the CLI reads the file it points at.
	const walk = newWalk(CONFIG_BYTES)
	if (kind === 'link') {
		const hash = createHash('sha256')
		await hashEntry(path, walk, hash, 0, true)
		parts[prefix] = walk.over ? uncheckable() : `link:${hash.digest('hex')}`
	}
	try {
		const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '')
		if (Buffer.byteLength(text) > CONFIG_BYTES) parts[prefix] = uncheckable()
		else {
			let parsed: unknown
			try {
				parsed = JSON.parse(text)
			} catch {
				parts[prefix] = `invalid:${sha(text)}`
			}
			if (parsed && typeof parsed === 'object') {
				for (const [key] of CONFIG_SECTIONS) {
					const value = (parsed as Record<string, unknown>)[key]
					if (value === undefined || value === null) continue
					if (typeof value === 'object' && Object.keys(value as object).length === 0) continue
					parts[`${prefix}:${key}`] = sha(stable(value))
				}
			}
		}
	} catch {
		parts[prefix] ??= 'unreadable'
	}
}

export async function folderFingerprint(folder: string): Promise<FolderFingerprint> {
	const parts: Record<string, string> = {}
	await configParts(join(folder, CONFIG_FILE), 'config', parts)
	const state = join(folder, '.namzu')
	// One set of limits for the whole folder: plugins are read before the skills' own files.
	const walk = newWalk()
	if ((await entryKind(state)) === 'link') {
		const hash = createHash('sha256')
		await hashEntry(state, walk, hash, 0)
		parts['.namzu'] = walk.over ? uncheckable() : `link:${hash.digest('hex')}`
	} else {
		// The local settings file is left out on purpose: Namzu writes a remembered answer to it,
		// and a git pull cannot change it, so it is no reason to ask about the folder again.
		await configParts(join(state, 'settings.json'), 'settings', parts)
		for (const tree of TREES)
			await treeParts(
				join(state, tree),
				tree,
				parts,
				walk,
				tree === 'commands' || tree === 'agents',
			)
	}
	// The other two folders a project's skills load from, whose hooks start once the skill is used.
	await treeParts(join(folder, '.agents', 'skills'), 'agents-skills', parts, walk)
	await treeParts(join(folder, 'skills'), 'legacy-skills', parts, walk)
	const digest = sha(
		Object.keys(parts)
			.sort()
			.map((key) => `${key}=${parts[key]}`)
			.join('\n'),
	)
	return { algo: 'sha256', digest, parts }
}

const SECTION_LABEL: Record<string, string> = {
	hooks: 'hooks',
	mcpServers: 'MCP servers',
	plugins: 'plugins',
	permissions: 'permission rules',
	permissionChecks: 'permission checks',
	sandbox: 'sandbox settings',
	web: 'web settings',
	additionalDirectories: 'extra directories',
	profiles: 'profiles',
}

/** The words for a part key, e.g. `config:hooks` reads "hooks", `plugins/a.js` "plugin a.js". */
export function partLabel(key: string): string {
	if (key === 'config') return CONFIG_FILE
	if (key === 'settings') return PROJECT_SETTINGS_FILE
	if (key === '.namzu') return '.namzu'
	if (key.startsWith('config:')) {
		const section = key.slice('config:'.length)
		return SECTION_LABEL[section] ?? section
	}
	if (key.startsWith('settings:')) {
		const section = key.slice('settings:'.length)
		return `${SECTION_LABEL[section] ?? section} in ${PROJECT_SETTINGS_FILE}`
	}
	const slash = key.indexOf('/')
	if (slash < 0) return `.namzu/${key}`
	const head = key.slice(0, slash)
	const kind =
		head === 'agents-skills' || head === 'legacy-skills'
			? 'skill'
			: head === 'plugins'
				? 'plugin'
				: head === 'skills'
					? 'skill'
					: head === 'agents'
						? 'agent'
						: 'command'
	return `${kind} ${key.slice(slash + 1).slice(0, 80)}`
}

/** Sentences-in-pieces naming what differs, in a stable order; empty when nothing does. */
export function fingerprintChanges(
	stored: Pick<FolderFingerprint, 'parts'>,
	now: Pick<FolderFingerprint, 'parts'>,
): string[] {
	const out: string[] = []
	for (const key of [
		...new Set([...Object.keys(stored.parts), ...Object.keys(now.parts)]),
	].sort()) {
		const before = stored.parts[key]
		const after = now.parts[key]
		if (before === after) continue
		out.push(
			`${partLabel(key)} ${before === undefined ? 'added' : after === undefined ? 'removed' : 'changed'}`,
		)
	}
	return out
}

export { SECTION_LABEL }
