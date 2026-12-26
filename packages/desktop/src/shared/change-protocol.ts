/**
 * What the Namzu host says about the staged and unstaged halves of a project's changes, and about
 * the writes on them, read before anything trusts it. The desktop half of
 * `packages/cli/src/commands/desktop-host-stage.ts`.
 */
import { checkedPicture } from './picture.js'
import type { ProjectChangeFile, ProjectDiffView } from './protocol.js'

export const INDEX_CHANGES_METHOD = 'namzu/project/index-changes'
export const INDEX_DIFF_METHOD = 'namzu/project/index-diff'
export const CHANGE_METHOD = 'namzu/project/change'

export type ChangeScope = 'unstaged' | 'staged'

export interface IndexChangeFileView extends ProjectChangeFile {
	/** The file as listed; sent back with a write, which refuses one that changed since. */
	fingerprint: string
	/** A repository inside this one. */
	submodule?: true
	conflicted?: true
}

export interface IndexChangesView {
	files: IndexChangeFileView[]
	truncated: boolean
}

/** Where one block of the diff ends, for the buttons drawn under it. */
export interface ChangeHunkView {
	side: 'old' | 'new'
	line: number
}

export interface IndexDiffView extends ProjectDiffView {
	fingerprint: string
	hunks: ChangeHunkView[]
}

/** What takes a revert back. */
export interface ChangeUndoView {
	path: string
	blob: string | null
	kind: 'file' | 'executable' | 'link'
	expect: string
}

export interface ChangeRequestView {
	action: 'stage' | 'unstage' | 'revert' | 'undo'
	path?: string
	fingerprint?: string
	hunk?: number
	undo?: ChangeUndoView
}

export type ChangeOutcomeView =
	| { ok: true; undo?: ChangeUndoView; trash?: true }
	| { ok: false; reason: string }

const MAX_FILES = 2_000
const MAX_HUNKS = 5_000
const MAX_TEXT = 8 * 1024 * 1024
const STATUSES = ['modified', 'added', 'deleted', 'renamed', 'untracked', 'binary'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown, max: number): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= max
const count = (value: unknown): number =>
	typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0

export function readIndexChanges(value: unknown): IndexChangesView | null {
	if (!isRecord(value) || !Array.isArray(value.files)) return null
	const files: IndexChangeFileView[] = []
	for (const item of value.files.slice(0, MAX_FILES)) {
		if (!isRecord(item) || !isText(item.path, 1_024) || !isText(item.fingerprint, 128)) return null
		const status = STATUSES.find((known) => known === item.status)
		if (!status) return null
		files.push({
			path: item.path,
			status,
			added: count(item.added),
			removed: count(item.removed),
			fingerprint: item.fingerprint,
			...(isText(item.oldPath, 1_024) ? { oldPath: item.oldPath } : {}),
			...(item.binary === true ? { binary: true as const } : {}),
			...(item.submodule === true ? { submodule: true as const } : {}),
			...(item.conflicted === true ? { conflicted: true as const } : {}),
		})
	}
	return { files, truncated: value.truncated === true }
}

export function readIndexDiff(value: unknown): IndexDiffView | null {
	if (!isRecord(value) || !isText(value.fingerprint, 128) || !Array.isArray(value.hunks))
		return null
	const side = (text: unknown) =>
		text === null || (typeof text === 'string' && text.length <= MAX_TEXT)
	if (!side(value.before) || !side(value.after)) return null
	const hunks: ChangeHunkView[] = []
	for (const item of value.hunks.slice(0, MAX_HUNKS)) {
		if (!isRecord(item) || (item.side !== 'old' && item.side !== 'new')) return null
		hunks.push({ side: item.side, line: count(item.line) })
	}
	const picture = value.picture === undefined ? undefined : checkedPicture(value.picture)
	if (value.picture !== undefined && !picture) return null
	return {
		before: value.before as string | null,
		after: value.after as string | null,
		binary: value.binary === true,
		truncated: value.truncated === true,
		...(picture ? { picture } : {}),
		fingerprint: value.fingerprint,
		hunks,
	}
}

export function readChangeUndo(value: unknown): ChangeUndoView | undefined {
	if (!isRecord(value) || !isText(value.path, 1_024) || !isText(value.expect, 256)) return undefined
	const kind = value.kind
	if (kind !== 'file' && kind !== 'executable' && kind !== 'link') return undefined
	const blob = value.blob
	if (blob !== null && !(typeof blob === 'string' && /^[0-9a-f]{40,64}$/.test(blob)))
		return undefined
	return { path: value.path, blob, kind, expect: value.expect }
}

export function readChangeOutcome(value: unknown): ChangeOutcomeView | null {
	if (!isRecord(value)) return null
	if (value.ok === false)
		return isText(value.reason, 4_000) ? { ok: false, reason: value.reason } : null
	if (value.ok !== true) return null
	const undo = readChangeUndo(value.undo)
	return {
		ok: true,
		...(undo ? { undo } : {}),
		...(value.trash === true ? { trash: true as const } : {}),
	}
}
