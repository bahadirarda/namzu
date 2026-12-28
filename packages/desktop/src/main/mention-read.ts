import type { DesktopMentions, DesktopNamed } from '../shared/protocol.js'

const MAX_ROWS = 200

const text = (item: unknown, limit: number): item is string =>
	typeof item === 'string' && item.length > 0 && item.length <= limit

/** A name as it can stand inside `@"…"`; a damaged one is left out. */
const writable = (item: unknown, limit: number): item is string =>
	text(item, limit) && !/["\n\r]/u.test(item)

function rows(value: unknown): DesktopNamed[] {
	if (!Array.isArray(value)) return []
	return value.slice(0, MAX_ROWS).flatMap((row): DesktopNamed[] => {
		const item = row as Partial<Record<keyof DesktopNamed, unknown>> | null
		if (!item || !writable(item.name, 200)) return []
		return [{ name: item.name, description: text(item.description, 500) ? item.description : '' }]
	})
}

export const NO_MENTIONS: DesktopMentions = {
	agents: [],
	skills: [],
	plugins: [],
	conversations: [],
}

/** The rows of a `namzu/mentions/list` answer that read. */
export function readMentions(value: unknown): DesktopMentions {
	const answer = value as Partial<Record<keyof DesktopMentions, unknown>> | null | undefined
	const conversations = Array.isArray(answer?.conversations) ? answer.conversations : []
	return {
		agents: rows(answer?.agents),
		skills: rows(answer?.skills),
		plugins: rows(answer?.plugins),
		conversations: conversations.slice(0, MAX_ROWS).flatMap((row) => {
			const item = row as { label?: unknown; title?: unknown; updatedAt?: unknown } | null
			if (!item || !writable(item.label, 200) || !text(item.title, 200)) return []
			return [
				{
					label: item.label,
					title: item.title,
					updatedAt: text(item.updatedAt, 40) ? item.updatedAt : '',
				},
			]
		}),
	}
}
