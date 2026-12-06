/** Most folders that can be pinned at once; a list longer than this is a damaged file, not a person's. */
export const MAX_PINNED_PROJECTS = 200

/** What `setProjectPinned` is asked: one project and the state it should be in. */
export function parseProjectPinRequest(
	projectId: unknown,
	pinned: unknown,
): { projectId: string; pinned: boolean } {
	if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 400)
		throw new Error('Invalid project.')
	if (typeof pinned !== 'boolean') throw new Error('Invalid pin state.')
	return { projectId, pinned }
}

/** The folders as stored: strings only, no repeats, bounded; anything else is dropped. */
export function normalizePinnedFolders(value: unknown): string[] {
	if (!Array.isArray(value)) return []
	return [
		...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0)),
	].slice(0, MAX_PINNED_PROJECTS)
}
