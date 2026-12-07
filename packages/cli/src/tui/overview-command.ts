import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { TeamMemberView } from '../integrations/teams/view.js'
import type { ProjectRef } from '../integrations/threads/overview.js'
import { teamStatusText } from './team-view.js'

/**
 * `/overview` in the terminal: this conversation becomes the Overview of the folder it runs in. A folder
 * is the terminal's project; its id is made from the folder's path so a thread carries the same id in
 * every conversation of that folder. The words are keywords, like `/team`.
 */

export const OVERVIEW_OFF_TEXT =
	'The project overview is off. Turn on "Project overview and threads" in Settings, under Experimental, or run: namzu config set coordinator.enabled true'

export function overviewProjectOf(cwd: string): ProjectRef {
	return {
		id: `folder-${createHash('sha256').update(cwd).digest('hex').slice(0, 12)}`,
		name: basename(cwd) || cwd,
	}
}

export function overviewStartedText(name: string): string {
	return [
		`This conversation is now the Overview of ${name}. Give it one thing or a list: it answers small questions itself and starts a thread for each piece of work.`,
		'/overview threads lists the threads, /overview stop <name> stops one. If you turned the setting on after this conversation began, start a new conversation for the thread tools.',
	].join('\n')
}

export type OverviewCommand =
	| { readonly kind: 'become' }
	| { readonly kind: 'threads' }
	| { readonly kind: 'stop'; readonly name: string }
	| { readonly kind: 'usage'; readonly text: string }

export const OVERVIEW_USAGE = 'Use /overview, /overview threads, or /overview stop <name>.'

/** What `/overview <args>` asks for; keyword grammar, no flags. */
export function parseOverviewCommand(args: string): OverviewCommand {
	const words = args.trim().split(/\s+/u).filter(Boolean)
	if (words.length === 0) return { kind: 'become' }
	const [first, ...rest] = words
	if (first === 'threads' && rest.length === 0) return { kind: 'threads' }
	if (first === 'stop' && rest.length === 1 && rest[0]) return { kind: 'stop', name: rest[0] }
	return { kind: 'usage', text: OVERVIEW_USAGE }
}

/** The threads of the Overview, one line each: name and state. */
export function overviewThreadLines(
	members: readonly TeamMemberView[],
	now: number,
): readonly string[] {
	if (members.length === 0) return ['No threads yet. Ask for some work and it will show up here.']
	const width = Math.max(...members.map((member) => member.name.length))
	return members.map((member) => `${member.name.padEnd(width)}  ${teamStatusText(member, now)}`)
}
