/** The Library: the files conversations produced, as the host lists them. */

/** The engine's read of the receipts in other folders' saved conversations. */
export const LIBRARY_FILES_METHOD = 'namzu/folders/files'

export interface LibraryFileView {
	/** Absolute. */
	path: string
	name: string
	/** The conversation that wrote it last. */
	sessionId: string
	projectId: string
	/** Absent for a chat's own folder, which has no name a person gave it. */
	projectName?: string
	title: string
	archived?: true
	/** When that conversation last wrote it or handed it over. */
	at: string
	/** Where a handed-over path led when it was handed over. */
	real?: string
	size?: number
	modified?: string
	/** Nothing is at that path any more. */
	missing?: true
}

export interface LibraryView {
	files: LibraryFileView[]
	/** Names of the projects whose conversations could not be read. */
	failed: string[]
}

export type LibraryOpenedConversation =
	| { kind: 'conversation'; sessionId: string; projectId: string; title: string; updatedAt: string }
	| { kind: 'archived'; sessionId: string; projectId: string; title: string; updatedAt: string }
	| { kind: 'not-found' }

const text = (value: unknown, max: number): string | undefined =>
	typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined
const time = (value: unknown): string | undefined => {
	const given = text(value, 64)
	return given && Number.isFinite(Date.parse(given)) ? given : undefined
}

/** One file as the engine names it, or nothing for a row that is not one. */
export function readLibraryFile(
	value: unknown,
): Omit<LibraryFileView, 'name' | 'projectId' | 'projectName'> | undefined {
	if (!value || typeof value !== 'object') return undefined
	const row = value as Record<string, unknown>
	const path = text(row.path, 4_096)
	const sessionId = text(row.sessionId, 400)
	const at = time(row.at)
	if (!path || !sessionId || !at) return undefined
	const modified = time(row.modified)
	const real = text(row.real, 4_096)
	return {
		path,
		sessionId,
		at,
		...(real ? { real } : {}),
		title: text(row.title, 4_000) ?? 'Conversation',
		...(row.archived === true ? { archived: true as const } : {}),
		...(typeof row.size === 'number' && row.size >= 0 ? { size: row.size } : {}),
		...(modified ? { modified } : {}),
		...(row.missing === true ? { missing: true as const } : {}),
	}
}
