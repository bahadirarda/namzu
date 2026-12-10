import type { ProjectView } from '../shared/protocol.js'
import type { ProjectAttention } from './project-row-model.js'

/** What the Projects list and the Projects page can be ordered by. */
export type ProjectKindSort = 'updated' | 'name'
export const PROJECT_KIND_SORTS: readonly { id: ProjectKindSort; label: string }[] = [
	{ id: 'updated', label: 'Recent activity' },
	{ id: 'name', label: 'A to Z' },
]

/**
 * Splits the listed projects into the ones made in the app (`kind: 'project'`) and plain folders.
 * A record that does not say its kind is a folder, as it was before projects existed.
 */
export function splitByKind<T extends Pick<ProjectView, 'kind'>>(
	projects: readonly T[],
): { projects: T[]; folders: T[] } {
	const out = { projects: [] as T[], folders: [] as T[] }
	for (const item of projects) (item.kind === 'project' ? out.projects : out.folders).push(item)
	return out
}

/** The one dot a project row shows, or none: `needs-you` before `working` before `unread`. */
export type ProjectRowState = 'needs-you' | 'working' | 'unread'

export function projectRowState(
	attention: ProjectAttention | undefined,
): ProjectRowState | undefined {
	if (!attention) return undefined
	if (attention.kind === 'waiting' || attention.kind === 'error') return 'needs-you'
	if (attention.kind === 'running') return 'working'
	return 'unread'
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/**
 * Pinned projects first, then the chosen order. `updatedAt` holds the last activity of each
 * project (milliseconds); a project without one counts as oldest. Ties fall back to the name,
 * then the id, so the order never flickers between two refreshes.
 */
export function sortProjects<T extends Pick<ProjectView, 'id' | 'name' | 'path'>>(
	list: readonly T[],
	sort: ProjectKindSort,
	pinned: ReadonlySet<string>,
	updatedAt: ReadonlyMap<string, number> = new Map(),
): T[] {
	const byName = (a: T, b: T) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)
	return [...list].sort((a, b) => {
		const pin = Number(pinned.has(b.path)) - Number(pinned.has(a.path))
		if (pin !== 0) return pin
		if (sort === 'name') return byName(a, b)
		const recent = (updatedAt.get(b.id) ?? 0) - (updatedAt.get(a.id) ?? 0)
		return recent || byName(a, b)
	})
}

function fold(text: string, locale: string): string {
	return text.normalize('NFC').toLocaleLowerCase(locale)
}

/**
 * The projects whose name holds what was typed, ignoring case. Turkish dotted and dotless i
 * match either way ("istanbul" finds "İstanbul" and "ISPARTA" finds "Isparta").
 */
export function filterProjects<T extends Pick<ProjectView, 'name'>>(
	list: readonly T[],
	query: string,
): T[] {
	const needle = query.trim()
	if (needle === '') return [...list]
	const needles = [fold(needle, 'en'), fold(needle, 'tr')]
	return list.filter((item) => {
		const hay = [fold(item.name, 'en'), fold(item.name, 'tr')]
		return needles.some((n) => hay.some((h) => h.includes(n)))
	})
}
