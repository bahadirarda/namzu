import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { ThreadView } from '../integrations/threads/controller.js'
import type { ProjectRef } from '../integrations/threads/overview.js'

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
		'/overview threads lists the threads; /overview stop, pause, resume or restart <name> acts on one. If you turned the setting on after this conversation began, start a new conversation for the thread tools.',
	].join('\n')
}

export type OverviewCommand =
	| { readonly kind: 'become' }
	| { readonly kind: 'threads' }
	| { readonly kind: 'stop'; readonly name: string }
	| { readonly kind: 'pause'; readonly name: string }
	| { readonly kind: 'resume'; readonly name: string }
	| { readonly kind: 'restart'; readonly name: string }
	| { readonly kind: 'usage'; readonly text: string }

export const OVERVIEW_USAGE =
	'Use /overview, /overview threads, or /overview stop, pause, resume or restart <name>.'

/** What `/overview <args>` asks for; keyword grammar, no flags. */
export function parseOverviewCommand(args: string): OverviewCommand {
	const words = args.trim().split(/\s+/u).filter(Boolean)
	if (words.length === 0) return { kind: 'become' }
	const [first, ...rest] = words
	if (first === 'threads' && rest.length === 0) return { kind: 'threads' }
	if (
		(first === 'stop' || first === 'pause' || first === 'resume' || first === 'restart') &&
		rest.length === 1 &&
		rest[0]
	)
		return { kind: first, name: rest[0] }
	return { kind: 'usage', text: OVERVIEW_USAGE }
}

const STATE_TEXT: Readonly<Record<ThreadView['state'], string>> = {
	queued: 'waiting to start',
	working: 'working',
	'needs-you': 'needs you',
	done: 'done',
	paused: 'paused',
	'waiting-limit': 'waiting for the limit',
	interrupted: 'interrupted',
	failed: 'failed',
	stopped: 'stopped',
}

const tokensText = (tokens: number): string =>
	tokens >= 1_000_000
		? `${(tokens / 1_000_000).toFixed(1)}M tokens`
		: tokens >= 1000
			? `${Math.round(tokens / 1000)}k tokens`
			: `${tokens} tokens`

/** The threads of the Overview, one line each: name, state (with what it waits for) and what it used. Only threads: other teammates are not listed. */
export function overviewThreadLines(threads: readonly ThreadView[]): readonly string[] {
	if (threads.length === 0) return ['No threads yet. Ask for some work and it will show up here.']
	const width = Math.max(...threads.map((thread) => thread.name.length))
	return threads.map((thread) => {
		const cost = thread.usage.costUsd > 0 ? `, $${thread.usage.costUsd.toFixed(2)}` : ''
		const used = thread.usage.tokens > 0 ? `  (${tokensText(thread.usage.tokens)}${cost})` : ''
		return `${thread.name.padEnd(width)}  ${thread.note ?? STATE_TEXT[thread.state]}${used}`
	})
}
