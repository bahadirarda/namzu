/** A section the person made. An item is in one section at most; removing it keeps the items. */
export interface SidebarOwnSection {
	id: string
	name: string
	/** Conversation ids. */
	conversations: string[]
	/** Project ids. */
	projects: string[]
	collapsed?: true
}

/** What a section holds. */
export type SidebarItemKind = 'conversations' | 'projects'

export const SECTION_NAME_CHARS = 100
const MAX_SECTIONS = 100

/** What a person arranged in the sidebar by hand. */
export interface SidebarArrangement {
	/** Pinned conversations in the person's order; one not named comes after, in the chosen sort. */
	pinned: string[]
	/** Projects in the person's order, by id; one not named comes after, in the chosen sort. */
	projects: string[]
	/** The person's own sections, in the order they are listed. */
	sections: SidebarOwnSection[]
}

export const EMPTY_SIDEBAR_ARRANGEMENT: SidebarArrangement = {
	pinned: [],
	projects: [],
	sections: [],
}

const MAX_IDS = 16_384

function ids(value: unknown): string[] {
	if (!Array.isArray(value)) return []
	const known = new Set<string>()
	for (const item of value.slice(0, MAX_IDS))
		if (typeof item === 'string' && item && item.length <= 400) known.add(item)
	return [...known]
}

function sections(value: unknown): SidebarOwnSection[] {
	if (!Array.isArray(value)) return []
	const out: SidebarOwnSection[] = []
	const seen = new Set<string>()
	const taken = {
		conversations: new Set<string>(),
		projects: new Set<string>(),
	}
	const own = (kind: SidebarItemKind, input: unknown) =>
		ids(input).filter((id) => !taken[kind].has(id) && taken[kind].add(id))
	for (const item of value.slice(0, MAX_SECTIONS)) {
		if (typeof item !== 'object' || item === null) continue
		const { id, name, conversations, projects, collapsed } = item as Record<string, unknown>
		if (typeof id !== 'string' || !id || id.length > 64 || seen.has(id)) continue
		if (typeof name !== 'string' || !name.trim()) continue
		seen.add(id)
		out.push({
			id,
			name: name.trim().slice(0, SECTION_NAME_CHARS),
			conversations: own('conversations', conversations),
			projects: own('projects', projects),
			...(collapsed === true ? { collapsed: true as const } : {}),
		})
	}
	return out
}

/** A saved or sent arrangement read back; what does not fit is left out. */
export function sidebarArrangementFrom(value: unknown): SidebarArrangement {
	const input =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
	return {
		pinned: ids(input.pinned),
		projects: ids(input.projects),
		sections: sections(input.sections),
	}
}

/** The items named in `order` first, in that order; the others after them, as they were. */
export function inPersonsOrder<T>(
	items: readonly T[],
	order: readonly string[],
	id: (item: T) => string,
): T[] {
	if (order.length === 0) return [...items]
	const at = new Map(order.map((key, index) => [key, index]))
	return items
		.map((item, index) => ({
			item,
			rank: at.get(id(item)) ?? order.length + index,
		}))
		.sort((left, right) => left.rank - right.rank)
		.map(({ item }) => item)
}

/** `order` with `moved` taken out and put back before or after `target`. */
export function movedBeside(
	order: readonly string[],
	moved: string,
	target: string,
	after: boolean,
): string[] {
	if (moved === target || !order.includes(target)) return [...order]
	const rest = order.filter((id) => id !== moved)
	rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, moved)
	return rest
}

export function sectionOf(
	arrangement: SidebarArrangement,
	kind: SidebarItemKind,
	id: string,
): SidebarOwnSection | undefined {
	return arrangement.sections.find((section) => section[kind].includes(id))
}

/** Puts items into one section, taking them out of any other; no section only takes them out. */
export function movedIntoSection(
	arrangement: SidebarArrangement,
	sectionId: string | undefined,
	kind: SidebarItemKind,
	itemIds: readonly string[],
): SidebarArrangement {
	const moved = new Set(itemIds)
	return {
		...arrangement,
		sections: arrangement.sections.map((section) => {
			const rest = section[kind].filter((id) => !moved.has(id))
			return {
				...section,
				[kind]: section.id === sectionId ? [...rest, ...moved] : rest,
			}
		}),
	}
}

/**
 * The rows as listed, with saved ids that are not listed now (an archived project, a row not read
 * yet) left beside their neighbours, so ordering the others does not move them.
 */
export function keptInPlace(listed: readonly string[], saved: readonly string[]): string[] {
	const all = [...listed]
	let before = -1
	for (const id of saved) {
		const at = all.indexOf(id)
		if (at >= 0) before = at
		else all.splice(++before, 0, id)
	}
	return all
}

/** A conversation that got a new id keeps its places. The same arrangement when it held none. */
export function withConversationReplaced(
	arrangement: SidebarArrangement,
	from: string,
	to: string,
): SidebarArrangement {
	if (
		!arrangement.pinned.includes(from) &&
		!arrangement.sections.some((section) => section.conversations.includes(from))
	)
		return arrangement
	const replaced = (ids: string[]) => ids.map((id) => (id === from ? to : id))
	return {
		...arrangement,
		pinned: replaced(arrangement.pinned),
		sections: arrangement.sections.map((section) => ({
			...section,
			conversations: replaced(section.conversations),
		})),
	}
}

/** Whether another section can be made; one past the most kept would be dropped at once. */
export const canAddSection = (arrangement: SidebarArrangement): boolean =>
	arrangement.sections.length < MAX_SECTIONS

export function withNewSection(
	arrangement: SidebarArrangement,
	id: string,
	name: string,
): SidebarArrangement {
	return {
		...arrangement,
		sections: [...arrangement.sections, { id, name, conversations: [], projects: [] }],
	}
}

export function withSection(
	arrangement: SidebarArrangement,
	id: string,
	change: (section: SidebarOwnSection) => SidebarOwnSection,
): SidebarArrangement {
	return {
		...arrangement,
		sections: arrangement.sections.map((section) =>
			section.id === id ? change(section) : section,
		),
	}
}

export function withoutSection(arrangement: SidebarArrangement, id: string): SidebarArrangement {
	return {
		...arrangement,
		sections: arrangement.sections.filter((section) => section.id !== id),
	}
}

export function movedSectionBeside(
	arrangement: SidebarArrangement,
	moved: string,
	target: string,
	after: boolean,
): SidebarArrangement {
	const order = movedBeside(
		arrangement.sections.map((section) => section.id),
		moved,
		target,
		after,
	)
	return {
		...arrangement,
		sections: inPersonsOrder(arrangement.sections, order, (section) => section.id),
	}
}
