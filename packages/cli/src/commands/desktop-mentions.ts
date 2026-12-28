/**
 * The `@` of the desktop app beyond files: what its list offers, and the notes a sent message gets
 * for the agents, skills, plugins and earlier conversations it names. The names and the notes are
 * the terminal's (`tui/mention-sources.ts`, `tui/mentions.ts`); a message is sent as typed and the
 * notes go beside it.
 */

import type { SessionId } from '@namzu/sdk'

import type { MemoryCliConfig, SkillsConfig } from '../config/schema.js'
import type { PluginFileSources } from '../integrations/plugins/files.js'
import { listNameableConversations } from '../integrations/sessions/past-conversations.js'
import type { ConversationContext } from '../integrations/sessions/store.js'
import type { AgentSession } from '../tui/agent.js'
import {
	type NamedThing,
	type NamedThings,
	definedAgents,
	loadNamedThings,
	mentionSourcesFrom,
} from '../tui/mention-sources.js'
import { namedMentionNotes } from '../tui/mentions.js'

/** What `namzu/mentions/list` answers. */
export interface DesktopMentionList {
	/** The sub-agents defined in files; the built in ones are the model's own to choose. */
	readonly agents: readonly NamedThing[]
	readonly skills: readonly NamedThing[]
	readonly plugins: readonly NamedThing[]
	/** Earlier conversations of the project, newest first; none when the setting about them is off. */
	readonly conversations: readonly {
		readonly label: string
		readonly title: string
		readonly updatedAt: string
	}[]
}

export const NO_DESKTOP_MENTIONS: DesktopMentionList = {
	agents: [],
	skills: [],
	plugins: [],
	conversations: [],
}

const MAX_ROWS = 200
const DESCRIPTION_MAX = 500

/** Where a conversation's names are read from. */
export interface MentionPlace {
	readonly folder: string
	readonly skills?: SkillsConfig
	readonly memory?: MemoryCliConfig
	readonly plugins?: AgentSession['plugins']
	readonly pluginSkillDirs?: AgentSession['pluginSkillDirs']
	/** Where the plugins that are on keep their sub-agents. */
	readonly pluginAgentDirs?: PluginFileSources['agents']
	/** The plugins that are on, where no session holds them. */
	readonly pluginNames?: PluginFileSources['plugins']
	readonly serverSkills?: Pick<NonNullable<AgentSession['mcpSkillMenu']>, 'list'>
	/** The project's saved conversations, and the one the message belongs to. */
	readonly sessions?: ConversationContext
	readonly sessionId?: SessionId
}

async function readPlace(
	place: MentionPlace,
): Promise<{ agents: readonly NamedThing[]; named: NamedThings }> {
	const { sessions } = place
	const [agents, named] = await Promise.all([
		definedAgents(place.folder, place.pluginAgentDirs),
		loadNamedThings({
			cwd: place.folder,
			...(place.skills ? { skills: place.skills } : {}),
			...(place.plugins ? { plugins: place.plugins } : {}),
			...(place.pluginSkillDirs ? { pluginSkillDirs: place.pluginSkillDirs } : {}),
			...(place.pluginNames ? { pluginNames: place.pluginNames } : {}),
			...(place.serverSkills ? { serverSkills: place.serverSkills.list() } : {}),
			...(sessions && place.memory?.searchPastConversations !== false
				? { conversations: () => listNameableConversations(sessions, place.sessionId) }
				: {}),
		}),
	])
	return { agents, named }
}

export async function desktopMentionList(place: MentionPlace): Promise<DesktopMentionList> {
	const { agents, named } = await readPlace(place)
	const rows = (things: readonly NamedThing[]): NamedThing[] =>
		things.slice(0, MAX_ROWS).map(({ name, description }) => ({
			name,
			description: description.slice(0, DESCRIPTION_MAX),
		}))
	return {
		agents: rows(agents),
		skills: rows(named.skills),
		plugins: rows(named.plugins),
		conversations: named.conversations
			.slice(0, MAX_ROWS)
			.map(({ label, title, updatedAt }) => ({ label, title, updatedAt })),
	}
}

/** Whether a message is written in a way that can name anything, so that nothing is read for one that cannot. */
export function mightName(prompt: string): boolean {
	return /@(?:agent-|"[^"\n]+ \((?:agent|skill|plugin|conversation)(?: [^\s)"]+)?\)")/u.test(prompt)
}

/**
 * The notes for a message the person sent, or nothing. A list that cannot be read costs the notes,
 * never the message.
 */
export async function desktopMentionNotes(
	prompt: string,
	pasted: readonly { readonly start: number; readonly end: number }[] | undefined,
	place: () => Promise<MentionPlace>,
): Promise<string | undefined> {
	if (!mightName(prompt)) return undefined
	try {
		const { agents, named } = await readPlace(await place())
		return namedMentionNotes(prompt, pasted, mentionSourcesFrom(agents, [], named).known)
	} catch {
		return undefined
	}
}
