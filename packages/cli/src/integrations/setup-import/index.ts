/**
 * Taking over another agent program's setup: what is there that Namzu does not have, listed first,
 * then written where Namzu reads its own when the person says so.
 *
 * Read: the instruction file, skills, tool servers and hooks of Claude Code, and the instructions,
 * tool servers, skills and prompts of the Codex CLI. Sign-ins and conversations are never opened,
 * a value written into a setting is not copied, and nothing that exists is replaced.
 */

import {
	appendFileSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

import { folderConfigFiles } from '../../config/project-files.js'
import { type UserConfigWriteOptions, userConfigPath } from '../../config/user-config.js'
import { canonicalProjectPath } from '../../permissions/canonical-project.js'
import { discoverSkills, projectSkillsDir, skillRoots } from '../../skills/store.js'
import { settingsBaseline, splitProjectMcpServers } from '../mcp/project-approval.js'
import { projectMcpServerNames } from '../mcp/project-file.js'
import type { McpServerSpec } from '../mcp/servers.js'
import { PROJECT_MCP_FILE, readMcpServerFile } from '../mcp/shared-file.js'
import { addUserMcpServer, readUserMcpServers } from '../mcp/user-config.js'
import { resolveNamzuHome } from '../state/home.js'
import { readTrustedDirsAtStateRoot } from '../trust/store.js'
import {
	type FoundSkill,
	KEY_FILE,
	readPrompts,
	readSkill,
	skillNames,
	writePrompt,
	writeSkill,
} from './files.js'
import {
	type FoundHook,
	existingHooks,
	readHooks,
	writeProjectHooks,
	writeUserHooks,
} from './hooks.js'
import { type ServerDialect, convertServer } from './servers.js'
import { type TomlTable, parseToml } from './toml.js'
import type {
	PlannedItem,
	SetupChoice,
	SetupImportResult,
	SetupItem,
	SetupKind,
	SetupLeftOut,
	SetupScope,
	SetupSource,
	WriteOutcome,
} from './types.js'

export type {
	SetupChoice,
	SetupImportResult,
	SetupItem,
	SetupKind,
	SetupLeftOut,
	SetupScope,
	SetupSource,
} from './types.js'

export interface SetupOptions {
	/** The folder whose own setup is wanted as well; the caller has checked that it is trusted. */
	readonly project?: string
	/** Only what belongs to the folder, not the person's own setup. */
	readonly projectOnly?: boolean
	readonly env?: NodeJS.ProcessEnv
}

const MOST_SETTINGS_BYTES = 50 * 1024 * 1024

const isMapping = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)

/** A name that is a link to a file of keys, sign-ins or conversations is not opened. */
function leadsToKeys(path: string): boolean {
	try {
		return KEY_FILE.test(basename(realpathSync(path)))
	} catch {
		return false
	}
}

/** Namzu's own config file when it is a link, which writing would replace with a plain file. */
function linkedConfig(context: Context): boolean {
	try {
		return lstatSync(userConfigPath(context.opts)).isSymbolicLink()
	} catch {
		return false
	}
}

const CONFIG_IS_LINK = 'your config.yaml is a link, which is not written over'

/** A settings file as an object; `problem` when it is there and cannot be read. */
function readSettings(
	path: string,
	parse: (text: string) => unknown = (text) => JSON.parse(text.replace(/^﻿/, '')),
): { value?: Record<string, unknown>; problem?: SetupLeftOut } {
	try {
		if (leadsToKeys(path)) throw new Error('not a settings file')
		const stat = statSync(path)
		if (!stat.isFile()) return {}
		if (stat.size > MOST_SETTINGS_BYTES) throw new Error('too large')
		const value = parse(readFileSync(path, 'utf8'))
		if (!isMapping(value)) throw new Error('not an object')
		return { value }
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
		return { problem: { name: shown(path), reason: 'it could not be read' } }
	}
}

function shown(path: string): string {
	const home = homedir()
	return path === home || path.startsWith(home + sep)
		? `~${path.slice(home.length).replaceAll(sep, '/')}`
		: path
}

function within(path: string, folder: string): boolean {
	const rest = relative(folder, path)
	return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
}

/** True when the file is not there or holds only blank space, so writing loses nothing. */
function blank(path: string): boolean {
	try {
		if (lstatSync(path).isSymbolicLink()) return false
		return readFileSync(path, 'utf8').trim() === ''
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'ENOENT'
	}
}

/** Whether what is at `path`, its links followed, is inside the project folder. */
function inProject(path: string, project: string): boolean {
	try {
		return within(realpathSync(path), realpathSync(project))
	} catch {
		return false
	}
}

/** Whether a folder to be written stays in the project: the part of it that exists decides. */
function writesInside(target: string, project: string): boolean {
	let existing = target
	while (!taken(existing) && dirname(existing) !== existing) existing = dirname(existing)
	return existing === project || inProject(existing, project)
}

/** Exists in any form, a link that leads nowhere included. */
function taken(path: string): boolean {
	try {
		lstatSync(path)
		return true
	} catch {
		return false
	}
}

function item(
	source: SetupSource,
	scope: SetupScope,
	kind: SetupKind,
	names: readonly string[],
	leftOut: readonly SetupLeftOut[],
	target: string,
): SetupItem {
	// Two entries left out alike are said once.
	const once = [...new Map(leftOut.map((row) => [`${row.name}\n${row.reason}`, row])).values()]
	return { id: `${source}:${scope}:${kind}`, source, scope, kind, names, leftOut: once, target }
}

interface Context {
	readonly project?: string
	readonly env: NodeJS.ProcessEnv
	readonly opts: UserConfigWriteOptions
	readonly namzuHome: string
	/** The person's own instructions file as this run wrote it, so a second source adds to it. */
	wroteInstructions?: boolean
}

/** The person's own instructions: a line that names the other program's file, so it stays one file. */
function personalInstructions(context: Context, source: SetupSource, file: string): PlannedItem[] {
	let text: string
	try {
		if (!statSync(file).isFile() || leadsToKeys(file)) return []
		text = readFileSync(file, 'utf8')
	} catch {
		return []
	}
	const target = join(context.namzuHome, 'AGENTS.md')
	if (text.trim() === '' || !blank(target)) return []
	const name = shown(file)
	// A line can only name a file under the home folder; its text is not copied instead.
	if (!within(file, homedir()))
		return [
			{
				item: item(
					source,
					'personal',
					'instructions',
					[],
					[{ name, reason: 'it is outside your home folder, so a line cannot name it' }],
					shown(target),
				),
				write: async () => {},
			},
		]
	return [
		{
			item: item(source, 'personal', 'instructions', [name], [], shown(target)),
			write: async (names, outcome) => {
				if (!names.has(name)) return
				try {
					if (!context.wroteInstructions && !blank(target))
						return outcome.failed(name, 'you have your own instructions file already')
					mkdirSync(context.namzuHome, { recursive: true })
					// Added to the end, so nothing that is there can be lost.
					appendFileSync(target, `@${shown(file).replaceAll(' ', '\\ ')}\n`)
					context.wroteInstructions = true
					outcome.done(name)
				} catch {
					outcome.failed(name, 'it could not be written')
				}
			},
		},
	]
}

/** A folder with `CLAUDE.md` and no `AGENTS.md`: the line that makes the one file read the other. */
function projectInstructions(project: string): PlannedItem[] {
	const target = join(project, 'AGENTS.md')
	if (taken(target)) return []
	const relativeName = ['CLAUDE.md', '.claude/CLAUDE.md'].find((name) => {
		try {
			const path = join(project, name)
			if (leadsToKeys(path)) return false
			// Looked at before it is read: a link out of the project is named, never opened.
			if (!inProject(path, project)) return statSync(path).size > 0
			return readFileSync(path, 'utf8').trim() !== ''
		} catch {
			return false
		}
	})
	if (!relativeName) return []
	const inside = inProject(join(project, relativeName), project)
	const leftOut = inside
		? []
		: [{ name: relativeName, reason: 'it is a link out of the project, which is not followed' }]
	return [
		{
			item: item(
				'claude',
				'project',
				'instructions',
				inside ? [relativeName] : [],
				leftOut,
				'AGENTS.md',
			),
			write: async (names, outcome) => {
				if (!names.has(relativeName)) return
				try {
					writeFileSync(target, `@${relativeName}\n`, { flag: 'wx' })
					outcome.done(relativeName)
				} catch {
					outcome.failed(relativeName, 'AGENTS.md could not be written')
				}
			},
		},
	]
}

async function skills(
	context: Context,
	source: SetupSource,
	scope: SetupScope,
	from: string,
): Promise<PlannedItem[]> {
	const project = scope === 'project' ? context.project : undefined
	const target = project ? projectSkillsDir(project) : join(context.namzuHome, 'skills')
	const held = new Set(
		skillRoots({ cwd: context.project ?? context.namzuHome })
			.filter((root) => context.project !== undefined || !root.tier.includes('project'))
			.flatMap((root) => skillNames(root.dir)),
	)
	// The person's own skills live in the Namzu home of this run, wherever that is.
	for (const name of skillNames(join(context.namzuHome, 'skills'))) held.add(name)
	// A skill can give itself a name its folder does not have.
	for (const skill of discoverSkills({ cwd: context.project ?? context.namzuHome }))
		if (context.project !== undefined || !['project', 'agents-project'].includes(skill.tier))
			held.add(skill.name)
	const found: FoundSkill[] = []
	const leftOut: SetupLeftOut[] = []
	for (const name of skillNames(from)) {
		if (held.has(name) || taken(join(target, name))) continue
		if (project && !inProject(join(from, name), project)) {
			leftOut.push({ name, reason: 'it is a link out of the project, which is not followed' })
			continue
		}
		const read = await readSkill(from, name)
		if (read.skill && held.has(read.skill.title)) continue
		if (read.skill) {
			held.add(read.skill.title)
			found.push(read.skill)
		}
		leftOut.push(...read.leftOut)
	}
	if (found.length === 0 && leftOut.length === 0) return []
	return [
		{
			item: item(
				source,
				scope,
				'skills',
				found.map((skill) => skill.listed),
				leftOut,
				project ? '.namzu/skills' : shown(target),
			),
			write: async (names, outcome) => {
				const wanted = found.filter((skill) => names.has(skill.listed))
				const refuse = (reason: string) => {
					for (const skill of wanted) outcome.failed(skill.name, reason)
				}
				if (project && !writesInside(target, project))
					return refuse('.namzu/skills links out of the project')
				// A skill can carry hooks; the moment approvals began is set before it arrives.
				if (
					project &&
					!settingsBaseline(
						context.namzuHome,
						() => readTrustedDirsAtStateRoot(context.namzuHome),
						true,
					)
				)
					return refuse('Namzu’s approval record cannot be written')
				mkdirSync(target, { recursive: true })
				for (const skill of wanted)
					writeSkill(target, skill, {
						done: () => outcome.done(skill.listed),
						failed: outcome.failed,
					})
			},
		},
	]
}

async function prompts(context: Context, from: string): Promise<PlannedItem[]> {
	const target = join(context.namzuHome, 'commands')
	let held = new Set<string>()
	try {
		held = new Set(
			readdirSync(target)
				.filter((name) => name.endsWith('.md'))
				.map((name) => name.slice(0, -3)),
		)
	} catch {}
	const read = await readPrompts(from, held)
	if (read.prompts.length === 0 && read.leftOut.length === 0) return []
	return [
		{
			item: item(
				'codex',
				'personal',
				'prompts',
				read.prompts.map((prompt) => prompt.name),
				read.leftOut,
				shown(target),
			),
			write: async (names, outcome) => {
				for (const prompt of read.prompts)
					if (names.has(prompt.name)) writePrompt(target, prompt, outcome)
			},
		},
	]
}

/** The names the folder's `.mcp.json` declares, apart into approved and still waiting. */
function sharedServers(
	context: Context,
	project: string,
): { approved: string[]; pending: readonly string[] } {
	try {
		const names = projectMcpServerNames(project)
		if (names.length === 0) return { approved: [], pending: [] }
		// Read as the loader reads it, so an approval given there is recognised here.
		const table = readMcpServerFile(join(project, PROJECT_MCP_FILE), PROJECT_MCP_FILE)
		const split = splitProjectMcpServers(context.namzuHome, project, table)
		return { approved: Object.keys(split.approved), pending: split.pending }
	} catch {
		return { approved: [], pending: [] }
	}
}

/** The names Namzu already has a tool server under. */
function heldServers(context: Context, project: string | undefined): Set<string> {
	const held = new Set<string>()
	const read = (of: () => readonly string[]) => {
		try {
			for (const name of of()) held.add(name)
		} catch {
			// A file of ours that cannot be read says so when it is written to.
		}
	}
	read(() => readUserMcpServers(context.opts).map((server) => server.name))
	if (project !== undefined) {
		read(() => readUserMcpServers({ ...context.opts, project }).map((server) => server.name))
		// A server the folder's own settings declare is not replaced by a private one of its name.
		for (const file of folderConfigFiles(project))
			read(() => {
				const table = readSettings(file.path).value?.mcpServers
				return isMapping(table) ? Object.keys(table) : []
			})
		read(() => sharedServers(context, project).approved)
	}
	return held
}

function servers(
	context: Context,
	source: SetupSource,
	scope: SetupScope,
	declared: unknown,
	dialect: ServerDialect,
	off: ReadonlySet<string>,
	problem?: SetupLeftOut,
): PlannedItem[] {
	const project = scope === 'project' ? context.project : undefined
	const held = heldServers(context, context.project)
	const waiting = new Set(project ? sharedServers(context, project).pending : [])
	const found = new Map<string, McpServerSpec>()
	const leftOut: SetupLeftOut[] = problem ? [problem] : []
	for (const [name, raw] of Object.entries(isMapping(declared) ? declared : {})) {
		if (held.has(name)) continue
		if (waiting.has(name)) {
			leftOut.push({ name, reason: '.mcp.json has one of this name, waiting for your approval' })
			continue
		}
		if (off.has(name)) {
			leftOut.push({ name, reason: 'it is turned off there' })
			continue
		}
		const converted = convertServer(name, raw, dialect)
		if (converted.spec) found.set(name, converted.spec)
		leftOut.push(...converted.leftOut)
	}
	if (found.size === 0 && leftOut.length === 0) return []
	const file = userConfigPath(context.opts)
	return [
		{
			item: item(source, scope, 'mcp', [...found.keys()], leftOut, shown(file)),
			write: async (names, outcome) => {
				for (const [name, spec] of found) {
					if (!names.has(name)) continue
					if (linkedConfig(context)) {
						outcome.failed(name, CONFIG_IS_LINK)
						continue
					}
					try {
						addUserMcpServer(name, spec, { ...context.opts, ...(project ? { project } : {}) })
						outcome.done(name)
					} catch (error) {
						const message = error instanceof Error ? error.message : 'it could not be added'
						outcome.failed(
							name,
							message.includes('already exists') ? 'there is one of this name already' : message,
						)
					}
				}
			},
		},
	]
}

function hookItem(context: Context, scope: SetupScope, files: readonly string[]): PlannedItem[] {
	const project = scope === 'project' ? context.project : undefined
	const held = existingHooks(context.project, context.opts)
	const found: FoundHook[] = []
	const leftOut: SetupLeftOut[] = []
	for (const file of files) {
		if (project && taken(file) && !inProject(file, project)) {
			leftOut.push({
				name: relative(project, file),
				reason: 'it is a link out of the project, which is not followed',
			})
			continue
		}
		const settings = readSettings(file)
		if (settings.problem) leftOut.push(settings.problem)
		if (!settings.value) continue
		const read = readHooks(settings.value, file, held)
		leftOut.push(...read.leftOut)
		for (const hook of read.hooks) {
			for (const one of hook.identities) held.add(one)
			found.push(hook)
		}
	}
	if (found.length === 0 && leftOut.length === 0) return []
	return [
		{
			item: item(
				'claude',
				scope,
				'hooks',
				found.map((hook) => hook.name),
				leftOut,
				project ? '.namzu/settings.local.json' : shown(userConfigPath(context.opts)),
			),
			write: async (names, outcome) => {
				const wanted = found.filter((hook) => names.has(hook.name))
				if (project)
					await writeProjectHooks(project, wanted, context.namzuHome, context.env, outcome)
				else if (linkedConfig(context))
					for (const hook of wanted) outcome.failed(hook.name, CONFIG_IS_LINK)
				else writeUserHooks(wanted, context.opts, outcome)
			},
		},
	]
}

const stringSet = (value: unknown): Set<string> =>
	new Set(Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

/** Claude Code keeps a folder's own servers under the folder's path in its settings file. */
function folderEntry(projects: unknown, project: string): Record<string, unknown> {
	if (!isMapping(projects)) return {}
	const exact = projects[project]
	if (isMapping(exact)) return exact
	const real = (path: string): string | undefined => {
		try {
			return canonicalProjectPath(path)
		} catch {
			// A folder used once and since deleted, or on a drive that is not there.
			return undefined
		}
	}
	const wanted = real(project)
	for (const [path, entry] of Object.entries(projects))
		if (wanted !== undefined && real(path) === wanted && isMapping(entry)) return entry
	return {}
}

async function plan(options: SetupOptions): Promise<{ planned: PlannedItem[]; context: Context }> {
	const env = options.env ?? process.env
	const context: Context = {
		...(options.project ? { project: options.project } : {}),
		env,
		opts: { env },
		namzuHome: resolveNamzuHome({ env }),
	}
	const claude = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
	const claudeState = env.CLAUDE_CONFIG_DIR
		? join(env.CLAUDE_CONFIG_DIR, '.claude.json')
		: join(homedir(), '.claude.json')
	const codex = env.CODEX_HOME || join(homedir(), '.codex')
	const planned: PlannedItem[] = []
	const personal = options.projectOnly !== true
	// A home folder opened as a project has no setup of its own beside the person's.
	const project =
		options.project && canonicalProjectPath(options.project) !== canonicalProjectPath(homedir())
			? options.project
			: undefined
	const state = readSettings(claudeState)

	if (personal) {
		planned.push(...personalInstructions(context, 'claude', join(claude, 'CLAUDE.md')))
		planned.push(...(await skills(context, 'claude', 'personal', join(claude, 'skills'))))
		planned.push(
			...servers(
				context,
				'claude',
				'personal',
				state.value?.mcpServers,
				'claude',
				new Set(),
				state.problem,
			),
		)
		planned.push(...hookItem(context, 'personal', [join(claude, 'settings.json')]))
	}
	if (project) {
		planned.push(...projectInstructions(project))
		planned.push(
			...(await skills(context, 'claude', 'project', join(project, '.claude', 'skills'))),
		)
		const own = folderEntry(state.value?.projects, project)
		planned.push(
			...servers(
				context,
				'claude',
				'project',
				own.mcpServers,
				'claude',
				stringSet(own.disabledMcpServers),
			),
		)
		planned.push(
			...hookItem(context, 'project', [
				join(project, '.claude', 'settings.json'),
				join(project, '.claude', 'settings.local.json'),
			]),
		)
	}
	if (personal) {
		planned.push(...personalInstructions(context, 'codex', join(codex, 'AGENTS.md')))
		const config = readSettings(join(codex, 'config.toml'), (text) => parseToml(text) as TomlTable)
		planned.push(
			...servers(
				context,
				'codex',
				'personal',
				config.value?.mcp_servers,
				'codex',
				new Set(),
				config.problem,
			),
		)
		planned.push(...(await skills(context, 'codex', 'personal', join(codex, 'skills'))))
		planned.push(...(await prompts(context, join(codex, 'prompts'))))
	}
	return { planned, context }
}

/** What there is to take over. Reads only; an empty list is nothing new. */
export async function detectSetup(options: SetupOptions = {}): Promise<SetupItem[]> {
	return (await plan(options)).planned.map((entry) => entry.item)
}

/** Writes what was chosen of what `detectSetup` listed. */
export async function applySetup(
	choices: readonly SetupChoice[],
	options: SetupOptions = {},
): Promise<SetupImportResult> {
	const { planned } = await plan(options)
	const imported: { id: string; names: string[] }[] = []
	const failed: SetupLeftOut[] = []
	for (const entry of planned) {
		const choice = choices.find((one) => one.id === entry.item.id)
		if (!choice) continue
		const names = new Set(choice.names.filter((name) => entry.item.names.includes(name)))
		if (names.size === 0) continue
		const done: string[] = []
		const outcome: WriteOutcome = {
			done: (name) => done.push(name),
			failed: (name, reason) => failed.push({ name, reason }),
		}
		try {
			await entry.write(names, outcome)
		} catch (error) {
			failed.push({
				name: basename(entry.item.target),
				reason: error instanceof Error ? error.message : 'it could not be written',
			})
		}
		if (done.length > 0) imported.push({ id: entry.item.id, names: done })
	}
	return { imported, failed }
}
