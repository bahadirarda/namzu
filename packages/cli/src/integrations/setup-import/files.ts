/** Skills and prompt files of another program, copied whole into Namzu's own folders. */

import { randomUUID } from 'node:crypto'
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'

import { parse as parseYaml } from 'yaml'

import { parseSkillMarkdown } from '../../skills/store.js'
import { argumentHoldsSecret, fileHoldsSecret, writesCredential } from './secrets.js'
import { parseToml } from './toml.js'
import type { SetupLeftOut, WriteOutcome } from './types.js'

const MOST_FILES = 400
const MOST_BYTES = 30 * 1024 * 1024

/** Files that exist to hold keys, sign-ins or conversations; they are never read. */
export const KEY_FILE =
	/^(\.env(\..*)?|\.netrc|\.npmrc|id_(rsa|dsa|ecdsa|ed25519)|\.?credentials(\.json)?|auth\.json|secrets?\.(json|ya?ml|toml|env)|.*\.(pem|key|p12|pfx|jsonl))$/i

/** A credential written out in the settings at the head of a skill or prompt file. */
function frontMatterHoldsKey(text: string): boolean {
	const block = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
	if (!block) return false
	if (argumentHoldsSecret(block.split(/\s+/))) return true
	try {
		return writesCredential(parseYaml(block))
	} catch {
		return false
	}
}

async function holdsKey(name: string, text: string): Promise<boolean> {
	if (await fileHoldsSecret(text)) return true
	if (name.toLowerCase().endsWith('.md')) return frontMatterHoldsKey(text)
	const kind = /\.(json|ya?ml|toml)$/i.exec(name)?.[1]?.toLowerCase()
	if (!kind) return false
	try {
		if (kind === 'json') return writesCredential(JSON.parse(text))
		return writesCredential(kind === 'toml' ? parseToml(text) : parseYaml(text))
	} catch {
		return false
	}
}

interface SkillFile {
	readonly path: string
	readonly data: Buffer
	readonly executable: boolean
}

export interface FoundSkill {
	readonly name: string
	/** The name the skill gives itself, which is what it is run by. */
	readonly title: string
	/** What the list shows: the folder's name, and that it runs hooks of its own where it does. */
	readonly listed: string
	readonly files: readonly SkillFile[]
}

/** The names of the folders under `dir` that hold a skill; links to folders count. */
export function skillNames(dir: string): string[] {
	let entries: string[]
	try {
		entries = readdirSync(dir)
	} catch {
		return []
	}
	return entries
		.filter((name) => !name.startsWith('.') && existsSync(join(dir, name, 'SKILL.md')))
		.sort()
}

/**
 * One skill's files. A link that leaves the skill's folder is not followed, and a file that holds
 * a key is not taken; each is named.
 */
export async function readSkill(
	dir: string,
	name: string,
): Promise<{ skill?: FoundSkill; leftOut: SetupLeftOut[] }> {
	const leftOut: SetupLeftOut[] = []
	const files: SkillFile[] = []
	let bytes = 0
	const whole = (reason: string) => ({ leftOut: [{ name, reason }] })
	try {
		const root = realpathSync(join(dir, name))
		const seen = new Set<string>()
		const walk = async (folder: string, under: string): Promise<string | undefined> => {
			if (seen.has(folder)) return undefined
			seen.add(folder)
			for (const entry of readdirSync(folder).sort()) {
				const shown = under ? `${under}/${entry}` : entry
				if (entry === '.git' || entry === 'node_modules' || entry === '.DS_Store') continue
				let path = join(folder, entry)
				if (lstatSync(path).isSymbolicLink()) {
					path = realpathSync(path)
					if (path !== root && !path.startsWith(root + sep)) {
						leftOut.push({ name: `${name}/${shown}`, reason: 'it links outside the skill' })
						continue
					}
				}
				const stat = statSync(path)
				if (stat.isDirectory()) {
					const reason = await walk(path, shown)
					if (reason) return reason
					continue
				}
				if (!stat.isFile()) continue
				// By its own name and by the name of what a link leads to.
				if (KEY_FILE.test(entry) || KEY_FILE.test(basename(path))) {
					leftOut.push({
						name: `${name}/${shown}`,
						reason: 'a file of this name holds keys or conversations',
					})
					continue
				}
				bytes += stat.size
				if (bytes > MOST_BYTES || files.length >= MOST_FILES) return 'it is too large to copy'
				const data = readFileSync(path)
				if (!data.includes(0) && (await holdsKey(entry, data.toString('utf8')))) {
					if (shown === 'SKILL.md') return 'its SKILL.md holds a key or token'
					leftOut.push({ name: `${name}/${shown}`, reason: 'it holds a key or token' })
					continue
				}
				files.push({ path: shown, data, executable: (stat.mode & 0o111) !== 0 })
			}
			return undefined
		}
		const reason = await walk(root, '')
		if (reason) return whole(reason)
	} catch {
		return whole('it could not be read')
	}
	const main = files.find((file) => file.path === 'SKILL.md')
	if (!main) return whole('its SKILL.md cannot be copied')
	let title = name
	let listed = name
	try {
		const parsed = parseSkillMarkdown(main.data.toString('utf8'), 'SKILL.md')
		title = parsed.name ?? name
		if (parsed.hooksSource !== undefined) listed = `${name} (with hooks of its own)`
	} catch {
		// A skill file Namzu cannot read keeps its folder's name, and says so where it is listed.
	}
	return { skill: { name, title, listed, files }, leftOut }
}

/** Puts a skill under `target` in one step; a folder of the same name stays as it is. */
export function writeSkill(target: string, skill: FoundSkill, outcome: WriteOutcome): void {
	const place = join(target, skill.name)
	if (existsSync(place)) {
		outcome.failed(skill.name, 'there is one of this name already')
		return
	}
	const staging = join(target, `.importing-${randomUUID()}`)
	try {
		for (const file of skill.files) {
			const path = join(staging, ...file.path.split('/'))
			mkdirSync(dirname(path), { recursive: true })
			writeFileSync(path, file.data, { flag: 'wx', mode: file.executable ? 0o755 : 0o644 })
		}
		renameSync(staging, place)
		outcome.done(skill.name)
	} catch (error) {
		rmSync(staging, { recursive: true, force: true })
		outcome.failed(skill.name, error instanceof Error ? error.message : 'it could not be copied')
	}
}

export interface FoundPrompt {
	readonly name: string
	readonly text: string
}

export async function readPrompts(
	dir: string,
	held: ReadonlySet<string>,
): Promise<{ prompts: FoundPrompt[]; leftOut: SetupLeftOut[] }> {
	const prompts: FoundPrompt[] = []
	const leftOut: SetupLeftOut[] = []
	let entries: string[]
	try {
		entries = readdirSync(dir).sort()
	} catch {
		return { prompts, leftOut }
	}
	for (const entry of entries) {
		if (!entry.endsWith('.md') || entry.startsWith('.')) continue
		const name = entry.slice(0, -3)
		if (held.has(name)) continue
		try {
			const path = join(dir, entry)
			const stat = statSync(path)
			if (!stat.isFile()) continue
			if (KEY_FILE.test(basename(realpathSync(path)))) {
				leftOut.push({ name, reason: 'it links to a file that holds keys or conversations' })
				continue
			}
			if (stat.size > 1024 * 1024) {
				leftOut.push({ name, reason: 'it is too large to copy' })
				continue
			}
			const text = readFileSync(path, 'utf8')
			if (await holdsKey(entry, text)) leftOut.push({ name, reason: 'it holds a key or token' })
			else prompts.push({ name, text })
		} catch {
			leftOut.push({ name, reason: 'it could not be read' })
		}
	}
	return { prompts, leftOut }
}

export function writePrompt(target: string, prompt: FoundPrompt, outcome: WriteOutcome): void {
	try {
		mkdirSync(target, { recursive: true })
		writeFileSync(join(target, `${prompt.name}.md`), prompt.text, { flag: 'wx' })
		outcome.done(prompt.name)
	} catch (error) {
		outcome.failed(
			prompt.name,
			(error as NodeJS.ErrnoException).code === 'EEXIST'
				? 'there is one of this name already'
				: 'it could not be written',
		)
	}
}
