/**
 * What `@` offers besides files: the sub-agents a session can hand work to, the
 * skills and plugins it has, earlier conversations of the project, and the
 * resources its connected tool servers publish. Loaded when a session comes up
 * and again as tool servers connect or the list opens, so the composer never
 * waits on any of them. The desktop engine reads the same names for its `@`
 * list and for the notes a sent message gets.
 */

import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { SessionId } from '@namzu/sdk'

import type { MemoryCliConfig, PluginConfig, SkillsConfig } from '../config/schema.js'
import type { McpResourceListing } from '../integrations/mcp/servers.js'
import { type PluginFileSources, readPluginFileSources } from '../integrations/plugins/files.js'
import {
	type NameableConversation,
	listNameableConversations,
} from '../integrations/sessions/past-conversations.js'
import type { ConversationContext } from '../integrations/sessions/store.js'
import { discoverAgentDefinitions } from '../integrations/subagents/definitions.js'
import { discoverSkills, parseSkillMarkdown, skillStateFields } from '../skills/store.js'
import type { AgentSession } from './agent.js'
import {
	type KnownMentions,
	type MentionExtra,
	type MentionSources,
	agentMention,
} from './mentions.js'

const DESCRIPTION_CHARS = 60
const TITLE_CHARS = 120

/** Agents every session has, by the name the model picks them with. */
const BUILT_IN_AGENTS: readonly { readonly name: string; readonly description: string }[] = [
	{ name: 'explore', description: 'Looks through the code and never edits' },
	{ name: 'plan', description: 'Plans a change step by step and never edits' },
]

function shorten(text: string): string {
	const line = (text.split('\n')[0] ?? '').trim()
	return line.length > DESCRIPTION_CHARS ? `${line.slice(0, DESCRIPTION_CHARS - 1)}…` : line
}

/** A skill, a plugin or an agent a message can name. */
export interface NamedThing {
	readonly name: string
	readonly description: string
}

export interface NamedPlugin extends NamedThing {
	/** The names of its skills, as the model knows them. */
	readonly skills: readonly string[]
}

export interface NamedConversation extends NameableConversation {
	/** What is written after the `@`: `Title (conversation)`. */
	readonly label: string
}

export interface NamedThings {
	readonly skills: readonly NamedThing[]
	readonly plugins: readonly NamedPlugin[]
	readonly conversations: readonly NamedConversation[]
}

const NOTHING_NAMED: NamedThings = { skills: [], plugins: [], conversations: [] }

/** A title as it can stand inside `@"…"`. */
function writable(title: string): string {
	const line = title.replaceAll('"', "'").replace(/\s+/g, ' ').trim()
	return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1)}…` : line
}

/** The label of each conversation; two of one title are told apart by the end of their ids. */
export function labelledConversations(rows: readonly NameableConversation[]): NamedConversation[] {
	const count = new Map<string, number>()
	for (const row of rows) {
		const title = writable(row.title)
		count.set(title, (count.get(title) ?? 0) + 1)
	}
	return rows.map((row) => {
		const title = writable(row.title)
		const which = (count.get(title) ?? 0) > 1 ? ` ${String(row.id).slice(-8)}` : ''
		return { ...row, title, label: `${title} (conversation${which})` }
	})
}

/**
 * The skills a person can name for the model to load: those both may call. One only the person may
 * run cannot be loaded by the model, and stays in the `/` list.
 */
function namableSkills(input: {
	readonly cwd: string
	readonly config?: SkillsConfig
	readonly pluginSkillDirs: NonNullable<AgentSession['pluginSkillDirs']>
}): NamedThing[] {
	const callable = (skill: { invocation?: string; userInvocable?: false }) =>
		(skill.invocation === undefined || skill.invocation === 'both') && skill.userInvocable !== false
	const found = new Map<string, string>()
	const shipped = new Set<string>()
	for (const skill of discoverSkills({
		cwd: input.cwd,
		...(input.config ? { config: input.config } : {}),
	}))
		if (skill.problem === undefined && skill.disabled !== true && callable(skill)) {
			found.set(skill.name, skill.description)
			if (skill.tier === 'system') shipped.add(skill.name)
		}
	for (const source of input.pluginSkillDirs) {
		const path = join(source.dir, 'SKILL.md')
		try {
			const parsed = parseSkillMarkdown(readFileSync(path, 'utf8'), path)
			const name = `${source.plugin}__${parsed.name ?? basename(source.dir)}`
			const overrides = input.config?.overrides ?? {}
			const state = skillStateFields(
				Object.hasOwn(overrides, name) ? overrides[name] : undefined,
				input.config?.disabled?.includes(name) === true,
				{ name, description: '', path, source: 'user', tier: 'user' },
			)
			if (!state.disabled && callable({ ...parsed, ...state }))
				found.set(name, parsed.description ?? '')
		} catch {
			// The session could not load it either, and says so.
		}
	}
	// The person's own lead the ones that come with Namzu: the list shows few before a letter.
	return [...found]
		.map(([name, description]) => ({ name, description }))
		.sort(
			(a, b) =>
				Number(shipped.has(a.name)) - Number(shipped.has(b.name)) || a.name.localeCompare(b.name),
		)
}

/** What can be named in a folder, from what a session holds or what its plugins' files say. */
export async function loadNamedThings(input: {
	readonly cwd: string
	readonly skills?: SkillsConfig
	/** The session's plugins, when there is a session: the ones turned off are left out. */
	readonly plugins?: AgentSession['plugins']
	readonly pluginSkillDirs?: AgentSession['pluginSkillDirs']
	/** The plugins that are on, where no session holds them. */
	readonly pluginNames?: readonly NamedThing[]
	/** Skills the connected tool servers offer. */
	readonly serverSkills?: readonly NamedThing[]
	/** Earlier conversations to offer; left out when the setting about them is off. */
	readonly conversations?: () => Promise<readonly NameableConversation[]>
}): Promise<NamedThings> {
	const listed = input.plugins?.list()
	const off = new Set(
		listed?.filter((plugin) => plugin.status !== 'enabled').map((plugin) => plugin.name),
	)
	const pluginSkillDirs = (input.pluginSkillDirs ?? []).filter((source) => !off.has(source.plugin))
	const skills = namableSkills({
		cwd: input.cwd,
		...(input.skills ? { config: input.skills } : {}),
		pluginSkillDirs,
	})
	const names = new Set(skills.map((skill) => skill.name))
	for (const skill of input.serverSkills ?? []) if (!names.has(skill.name)) skills.push(skill)
	const described = new Map<string, string>(
		listed
			? listed
					.filter((plugin) => plugin.status === 'enabled')
					.map((plugin) => [plugin.name, plugin.description])
			: [
					...pluginSkillDirs.map((source) => [source.plugin, ''] as const),
					...(input.pluginNames ?? []).map((plugin) => [plugin.name, plugin.description] as const),
				],
	)
	const plugins = [...described]
		.map(([name, description]) => ({
			name,
			description,
			skills: skills.map((skill) => skill.name).filter((skill) => skill.startsWith(`${name}__`)),
		}))
		.sort((a, b) => a.name.localeCompare(b.name))
	const conversations = labelledConversations((await input.conversations?.().catch(() => [])) ?? [])
	return { skills, plugins, conversations }
}

/** The names a sent message may use. */
export function knownNames(named: NamedThings): KnownMentions {
	const conversations = new Map<string, { id: string; title: string }>()
	// A title written without the end of an id means the conversation that had it first, so that a
	// later one of the same name does not take the place of the one picked.
	for (const row of [...named.conversations].sort((a, b) => String(b.id).localeCompare(a.id))) {
		const target = { id: String(row.id), title: row.title }
		conversations.set(`${row.title} (conversation)`, target)
		conversations.set(row.label, target)
	}
	return {
		skills: new Set(named.skills.map((skill) => skill.name)),
		plugins: new Map(named.plugins.map((plugin) => [plugin.name, plugin.skills])),
		conversations,
	}
}

/** Every agent by its name, the built in ones included; one defined in a file wins. */
export function namableAgents(defined: readonly NamedThing[]): NamedThing[] {
	const byName = new Map<string, string>()
	for (const agent of [...BUILT_IN_AGENTS, ...defined]) byName.set(agent.name, agent.description)
	return [...byName].map(([name, description]) => ({ name, description }))
}

export function mentionSourcesFrom(
	agents: readonly NamedThing[],
	resources: readonly McpResourceListing[],
	named: NamedThings = NOTHING_NAMED,
): MentionSources {
	const all = namableAgents(agents)
	const extra = (kind: MentionExtra['kind'], label: string, description: string): MentionExtra => ({
		kind,
		label,
		description: shorten(description),
	})
	const extras: MentionExtra[] = [
		...resources.map((resource) =>
			extra(
				'resource',
				`${resource.server}:${resource.uri}`,
				resource.description || resource.name || resource.uri,
			),
		),
		...all.map((agent) => extra('agent', agentMention(agent.name).label, agent.description)),
		...named.plugins.map((plugin) =>
			extra('plugin', `${plugin.name} (plugin)`, plugin.description),
		),
		...named.skills.map((skill) => extra('skill', `${skill.name} (skill)`, skill.description)),
		...named.conversations.map((row) =>
			extra('conversation', row.label, row.updatedAt.slice(0, 10)),
		),
	]
	return {
		extras,
		known: {
			agents: new Set(all.map((agent) => agent.name)),
			servers: new Set(resources.map((resource) => resource.server)),
			...knownNames(named),
		},
	}
}

/** The sub-agents defined in files; a directory of them that cannot be read costs only these. */
export function definedAgents(
	cwd: string,
	pluginAgentDirs?: PluginFileSources['agents'],
): Promise<readonly NamedThing[]> {
	return discoverAgentDefinitions({ cwd, ...(pluginAgentDirs ? { pluginAgentDirs } : {}) })
		.then((found) => found.definitions)
		.catch(() => [])
}

/**
 * The names for the terminal's picker and for what it sends. Agent files and tool servers that
 * cannot be read cost their own rows and nothing else.
 */
export async function loadMentionSources(input: {
	readonly cwd: string
	readonly skills?: SkillsConfig
	readonly session?: Partial<
		Pick<AgentSession, 'mcpResources' | 'mcpSkillMenu' | 'plugins' | 'pluginSkillDirs'>
	>
	/** The setting about past conversations: off, none are offered. */
	readonly memory?: MemoryCliConfig
	/** The settings that say which plugin folders are read, for the sub-agents they bring. */
	readonly plugins?: PluginConfig
	/** The project's saved conversations and the one on screen. */
	readonly history?: () => readonly [ConversationContext | null, SessionId | undefined]
	/**
	 * The person is naming something, so conversations are listed though no session log has been
	 * read yet. Without it they wait: listing them reads every log, which a start does not do.
	 */
	readonly asked?: boolean
	readonly signal?: AbortSignal
}): Promise<MentionSources> {
	const { session } = input
	const [sessions, current] = input.history?.() ?? [null, undefined]
	const off = new Set(
		session?.plugins
			?.list()
			.filter((plugin) => plugin.status !== 'enabled')
			.map((plugin) => plugin.name),
	)
	const [agents, resources, named] = await Promise.all([
		readPluginFileSources({ config: input.plugins, cwd: input.cwd })
			.then((files) => files.agents.filter((source) => !off.has(source.plugin)))
			.catch(() => [])
			.then((dirs) => definedAgents(input.cwd, dirs)),
		session?.mcpResources
			? session.mcpResources.list(input.signal).catch(() => [])
			: Promise.resolve([]),
		loadNamedThings({
			cwd: input.cwd,
			...(input.skills ? { skills: input.skills } : {}),
			...(session?.plugins ? { plugins: session.plugins } : {}),
			...(session?.pluginSkillDirs ? { pluginSkillDirs: session.pluginSkillDirs } : {}),
			...(session?.mcpSkillMenu ? { serverSkills: session.mcpSkillMenu.list() } : {}),
			...(sessions && input.memory?.searchPastConversations !== false
				? {
						// A list that cannot be read costs these rows only, so it is asked for in here.
						conversations: async () =>
							input.asked || !sessions.index.syncPending
								? listNameableConversations(sessions, current)
								: [],
					}
				: {}),
		}).catch(() => NOTHING_NAMED),
	])
	return mentionSourcesFrom(agents, resources, named)
}
