/**
 * What the "@" list holds besides files: sub-agents, plugins, skills and earlier conversations of
 * the project. The engine reads them (`listMentions`); here they are matched against what was typed
 * and put in one list with the files.
 */
import { useEffect, useRef, useState } from 'react'
import type { DesktopMentions, DesktopNamed } from '../shared/protocol.js'
import type { MentionList, MentionRow } from './composer-mention-list.js'

const AGENTS = 10
/** Conversations listed before anything is typed, and once something is. */
const CONVERSATIONS_EMPTY = 3
const CONVERSATIONS = 8
const PLUGINS_EMPTY = 3
const SKILLS_EMPTY = 2
/** Plugins and skills together for what was typed. */
const BUNDLES = 8
/** Files whose name begins as typed go ahead of the conversations. */
const FILES_AHEAD = 5

/**
 * The names for the folder `of`, read again each time an "@" is started (`start`). The ones already
 * held stay until the new ones come, and before the first answer the files are listed alone.
 */
export function useNamedMentions(
	load: (() => Promise<DesktopMentions>) | undefined,
	of: string,
	start: number | undefined,
): DesktopMentions | undefined {
	const [held, setHeld] = useState<{ of: string; value: DesktopMentions }>()
	// Only the answer to the latest read counts.
	const reads = useRef(0)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the reader is a new function each render; an "@" starting is what reads.
	useEffect(() => {
		if (start === undefined || !load) return
		const read = ++reads.current
		load().then(
			(value) => {
				if (reads.current === read) setHeld({ of, value })
			},
			// What was held may no longer be allowed, so a failed read drops it; the next "@" reads again.
			() => {
				if (reads.current === read) setHeld(undefined)
			},
		)
	}, [start, of])
	return load && held?.of === of ? held.value : undefined
}

/** The row's name with the typed letters marked, where they stand together in it. */
function marked(name: string, query: string): MentionRow['segments'] {
	const at = query ? name.toLowerCase().indexOf(query) : -1
	if (at < 0) return [{ text: name, match: false }]
	return [
		{ text: name.slice(0, at), match: false },
		{ text: name.slice(at, at + query.length), match: true },
		{ text: name.slice(at + query.length), match: false },
	].filter((segment) => segment.text !== '')
}

/** Whether a plugin's or skill's name, or a word of it, begins as typed. */
function begins(name: string, query: string): boolean {
	const lower = name.toLowerCase()
	return (
		lower.startsWith(query) || lower.split(/[\s_\-:.]+/u).some((word) => word.startsWith(query))
	)
}

function namedRows(named: DesktopMentions, typed: string) {
	const query = typed.trim().toLowerCase()
	const row = (
		kind: NonNullable<MentionRow['kind']>,
		label: string,
		name: string,
		detail?: string,
	): MentionRow => ({
		path: label,
		name,
		directory: '',
		folder: false,
		segments: marked(name, query),
		kind,
		...(detail ? { detail } : {}),
	})
	const bundled = (kind: 'plugin' | 'skill', things: readonly DesktopNamed[], empty: number) => {
		const found = query
			? things
					.filter((thing) => begins(thing.name, query))
					// A name that begins with it leads one where a later word does.
					.sort(
						(a, b) =>
							Number(b.name.toLowerCase().startsWith(query)) -
							Number(a.name.toLowerCase().startsWith(query)),
					)
			: things.slice(0, empty)
		return found.map((thing) => row(kind, `${thing.name} (${kind})`, thing.name, thing.description))
	}
	const chats = named.conversations.filter((chat) => {
		const title = chat.title.toLowerCase()
		return title.includes(query) || title.replace(/\s+/gu, '').includes(query)
	})
	const shown = chats.slice(0, query ? CONVERSATIONS : CONVERSATIONS_EMPTY)
	// Two of one title are told apart by their day.
	const twice = (title: string) => chats.filter((chat) => chat.title === title).length > 1
	const plugins = bundled('plugin', named.plugins, PLUGINS_EMPTY)
	const skills = bundled('skill', named.skills, SKILLS_EMPTY)
	return {
		agents: named.agents
			.filter((agent) => agent.name.toLowerCase().includes(query))
			.slice(0, AGENTS)
			.map((agent) => row('agent', `${agent.name} (agent)`, agent.name, agent.description)),
		bundles: query ? [...plugins, ...skills].slice(0, BUNDLES) : [...plugins, ...skills],
		conversations: shown.map((chat) =>
			row(
				'conversation',
				chat.label,
				chat.title,
				twice(chat.title) ? chat.updatedAt.slice(0, 10) : undefined,
			),
		),
	}
}

/** The files' list with the names in it; the files' own list where there is nothing to add. */
export function withNamed(
	files: MentionList,
	named: DesktopMentions | undefined,
	query: string,
): MentionList {
	if (named === undefined || files.kind === 'loading') return files
	const { agents, bundles, conversations } = namedRows(named, query)
	if (agents.length + bundles.length + conversations.length === 0) return files
	const paths = files.kind === 'rows' ? files.rows : []
	const typed = query.trim().toLowerCase()
	const ahead = typed
		? paths.filter((file) => file.name.toLowerCase().startsWith(typed)).slice(0, FILES_AHEAD)
		: []
	const rest = paths.filter((file) => !ahead.includes(file))
	return {
		kind: 'rows',
		rows: typed
			? [...agents, ...bundles, ...ahead, ...conversations, ...rest]
			: [...agents, ...conversations, ...rest, ...bundles],
		...(files.kind === 'rows' && files.note ? { note: files.note } : {}),
	}
}
