import type { DesktopCommand } from '../shared/protocol.js'
import { type SlashEntry, slashLine } from './composer-menu-model.js'

/**
 * The window's own rows of the "/" menu. Every one is something this window already does, so
 * choosing it never starts a reply. A row whose condition does not hold is left out, never greyed:
 * the caller gives a handler only for the rows that can run right now. The person's own commands
 * and skills are listed after these (`ownRows`).
 */
export type SlashId =
	| 'btw'
	| 'fork'
	| 'compact'
	| 'goal'
	| 'context'
	| 'mcp'
	| 'plugins'
	| 'model'
	| 'effort'
	| 'plan'
	| 'permissions'
	| 'rename'
	| 'export'
	| 'diff'
	| 'review'
	| 'init'
	| 'terminal'
	| 'browser'
	| 'files'
	| 'tasks'
	| 'config'
	| 'theme'
	| 'hooks'
	| 'resume'
	| 'login'
	| 'copy'
	| 'new'
	| 'archive'
	| 'release-notes'
	| 'skills-new'

export interface SlashDefinition extends SlashEntry {
	readonly id: SlashId
	/** Hidden on the new-conversation screen, where there is nothing yet to act on. */
	readonly needsConversation: boolean
	/** Words after the name are the message: they are sent as any message is. */
	readonly sends?: true
}

const def = (
	id: SlashId,
	tooltip: string,
	needsConversation: boolean,
	extra: Pick<SlashEntry, 'aliases' | 'argHint'> = {},
): SlashDefinition => ({ id, name: id, tooltip, needsConversation, ...extra })

/** In the order the menu lists them: the conversation first, then panes, then settings, then housekeeping. */
export const SLASH_DEFINITIONS: readonly SlashDefinition[] = [
	def('btw', 'Open a temporary side conversation', true, {
		aliases: ['side'],
		argHint: '[question]',
	}),
	def('fork', 'Fork this conversation into a new one', true),
	def('compact', 'Summarise the conversation so far to make room', true, {
		argHint: '[what to keep]',
	}),
	def('goal', 'Set a goal to keep working toward', false, { argHint: '[objective]' }),
	def('context', 'See what fills this conversation’s context', true),
	def('mcp', "See this project's connectors", false, { aliases: ['tools'] }),
	def('plugins', 'See and switch plugins', false),
	{ ...def('model', 'Choose the model for the next message', false), takesWords: true },
	def('effort', 'Choose how long the model thinks', false, {
		argHint: '[low, medium, high, extra, max, default]',
	}),
	def('plan', 'Switch to plan mode: Namzu reads and plans, nothing changes', false, {
		argHint: '[what to plan]',
	}),
	def('permissions', 'Choose when Namzu checks with you', false, { aliases: ['mode'] }),
	def('rename', 'Rename this conversation', true, { aliases: ['name'], argHint: '[new title]' }),
	def('export', 'Copy this conversation as Markdown', true),
	def('diff', "Show or hide this conversation's changes", true, { aliases: ['changes'] }),
	{
		...def('review', 'Ask for a review of your changes', false, { argHint: '[instructions]' }),
		sends: true,
	},
	def('init', 'Write an AGENTS.md describing this project to future agents.', false),
	def('terminal', 'Show or hide a terminal in this folder', true),
	def('browser', 'Show or hide the browser', true),
	def('files', "Show or hide the project's files", true),
	def('tasks', 'See what is running in the background', true, { aliases: ['bashes'] }),
	def('config', 'Open Settings', false, { aliases: ['settings'] }),
	def('theme', 'Choose light, dark or follow the system', false),
	def('hooks', 'See what runs by itself in this folder', false),
	def('resume', 'Find an earlier conversation', false),
	def('login', 'Connect a provider or sign in', false),
	def('copy', 'Copy the latest reply', true),
	def('new', 'Start a new conversation', false, { aliases: ['clear'] }),
	def('archive', 'Archive this conversation', true),
	// Spelled as keywords: "/release notes". The id stays a code name, not a spelling.
	{
		...def('release-notes', 'See the version and check for updates', false),
		name: 'release notes',
	},
	// Spelled as keywords too: "/skills new". Nothing is saved without a card the person answers.
	{
		...def(
			'skills-new',
			'Create a skill: Namzu interviews you, then saves it after you confirm',
			false,
			{
				argHint: '[what the skill should do]',
				aliases: ['skill', 'skills'],
			},
		),
		name: 'skills new',
	},
]

/**
 * What a row does with the text after its name. A string it returns goes back in the box (the
 * rest of a "/plan ..." line is for the person to send); nothing returned empties the box.
 */
// biome-ignore lint/suspicious/noConfusingVoidType: a handler that has nothing to give back returns nothing.
export type SlashHandler = (argument: string) => string | undefined | void

export type SlashHandlers = Partial<Record<SlashId, SlashHandler>>

/** What is said as a "/effort" line goes back to the box: the word is no level of this model. */
export function noEffortLevel(word: string, levels: readonly string[] | undefined): string {
	return levels?.length
		? `No effort level is named “${word}”. Use ${levels.join(', ')} or default. Your effort is unchanged.`
		: 'No effort levels are known for this model. Your effort is unchanged.'
}

/** Why a command of the window's cannot run right now, in words. Its row is not listed. */
export type SlashRefusals = Partial<Record<SlashId, string>>

/** What to say for a line that names a command that cannot run now, or null for any other text. */
export function refusedSlash(refusals: SlashRefusals, value: string): string | null {
	const line = slashLine(
		SLASH_DEFINITIONS.filter((definition) => refusals[definition.id]),
		value,
	)
	return line ? (refusals[line.entry.id] ?? null) : null
}

export interface SlashRow extends SlashDefinition {
	readonly run: SlashHandler
}

/**
 * The rows to list: those that have a handler, and on the new-conversation screen only those that
 * need no conversation.
 */
export function slashRows(
	handlers: SlashHandlers,
	options: { newConversation: boolean },
): SlashRow[] {
	const rows: SlashRow[] = []
	for (const definition of SLASH_DEFINITIONS) {
		const run = handlers[definition.id]
		if (!run) continue
		if (options.newConversation && definition.needsConversation) continue
		rows.push({ ...definition, run })
	}
	return rows
}

/** A row of the person's own: choosing it only writes "/name ", and sending that line runs it. */
export interface OwnSlashRow extends SlashEntry {
	readonly own: true
}

const OWN_TAGS: Record<DesktopCommand['source'], string> = {
	user: 'yours',
	project: 'project',
	skill: 'skill',
	plugin: 'plugin',
}

/**
 * The person's commands and skills that can run, without those a window row's name already takes:
 * the window's row is what that line runs.
 */
export function ownRows(
	commands: readonly DesktopCommand[],
	taken: readonly SlashEntry[],
): OwnSlashRow[] {
	const used = new Set(taken.flatMap((row) => [row.name, ...(row.aliases ?? [])]))
	return commands
		.filter((command) => !command.problem && !used.has(command.name))
		.map((command) => ({
			own: true,
			name: command.name,
			tooltip: command.description || 'No description',
			tag: OWN_TAGS[command.source],
			...(command.alias ? { aliases: [command.alias] } : {}),
			...(command.argumentHint ? { argHint: command.argumentHint } : {}),
		}))
}

/** True when the new-conversation screen has rows it left out, so the menu says more come later. */
export function slashRowsHeldBack(handlers: SlashHandlers, newConversation: boolean): boolean {
	return (
		newConversation &&
		SLASH_DEFINITIONS.some((definition) => definition.needsConversation && handlers[definition.id])
	)
}
