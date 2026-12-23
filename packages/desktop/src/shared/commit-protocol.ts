/**
 * What the Namzu host says about committing one conversation's changes, read before anything trusts
 * it. The desktop half of `packages/cli/src/commands/desktop-commit.ts`: `namzu/project/commit-preview`
 * says what could be committed, `namzu/project/commit` commits the files the person confirmed,
 * writing a blank message first. Desktop never pushes, amends or skips a hook; that is the host's rule.
 */
export const COMMIT_PREVIEW_METHOD = 'namzu/project/commit-preview'
export const COMMIT_METHOD = 'namzu/project/commit'

export type CommitFileState = 'modified' | 'added' | 'deleted' | 'renamed'

export interface CommitFileView {
	path: string
	state: CommitFileState
	/** Where a renamed file was; it is committed together with the new name. */
	oldPath?: string
	/** What the file held when it was previewed; sent back so a file changed since is refused. */
	fingerprint: string
}

export interface CommitPreviewView {
	/** The conversation's own changed files. */
	files: CommitFileView[]
	/** The folder's other changed files; absent from a host that cannot list them. */
	others?: CommitFileView[]
	/** Changed files the host did not list. */
	unlisted?: number
	/** The host writes a blank message at commit time. */
	writesMessage?: boolean
	/** Changes git sees that this conversation did not make. */
	otherDirty: number
	/** Files left out because their name says they may hold a secret. */
	skippedSecrets: number
	/** Namzu's settings for this computer the conversation changed: never committed from here. */
	skippedLocalSettings?: number
	/** Files staged for removal that are still in the folder, so not offered. */
	keptUntracked?: number
	/** The branch and commit previewed; sent back so a commit on another one is refused. */
	head?: string
	branch: string | null
	detached: boolean
	/** What a commit of the index alone would take; absent when nothing is staged. */
	staged?: {
		files: { path: string; state: CommitFileState; oldPath?: string }[]
		/** Sent back with that commit, which refuses an index that is no longer this one. */
		fingerprint: string
		blocker?: string
		/** Staged files left off the list above; a commit of what is staged takes them too. */
		unlisted?: number
	}
	/** Listed files with a staged part and a further change: committing the file takes both. */
	partly?: string[]
	suggestedMessage: string
	messageSource: 'model' | 'plain'
	/** Why nothing can be committed, when so. */
	blocker?: string
}

export interface CommitRequestView {
	paths: string[]
	message: string
	fingerprints: Record<string, string>
	head?: string
	/** The preview's staged fingerprint: commit the index as it is, and no file by name. */
	staged?: string
}

export interface CommitResultView {
	hash: string
	subject: string
	/** Something about the staging area the person should know. */
	note?: string
}

/** The host answers a commit with the commit, or with why it did not happen, in its own words. */
export type CommitOutcomeView = ({ ok: true } & CommitResultView) | { ok: false; reason: string }

const MAX_FILES = 200
const MAX_TEXT = 4000

const isRecord = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === 'object' && !Array.isArray(value)

function line(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
	const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
	return clean.slice(0, max)
}

const count = (value: unknown): number =>
	typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1e9 ? value : 0

function commitFiles(value: unknown): CommitFileView[] {
	const files: CommitFileView[] = []
	if (!Array.isArray(value)) return files
	for (const item of value.slice(0, MAX_FILES)) {
		if (!isRecord(item)) continue
		const path = line(item.path, 1024)
		const oldPath = line(item.oldPath, 1024)
		const fingerprint = line(item.fingerprint, 128)
		const state = item.state
		if (!path || !fingerprint) continue
		if (state !== 'modified' && state !== 'added' && state !== 'deleted' && state !== 'renamed')
			continue
		files.push({ path, state, ...(oldPath ? { oldPath } : {}), fingerprint })
	}
	return files
}

function stagedPreview(value: unknown): CommitPreviewView['staged'] {
	if (!isRecord(value) || !Array.isArray(value.files)) return undefined
	const fingerprint = line(value.fingerprint, 128)
	if (!fingerprint) return undefined
	const files: NonNullable<CommitPreviewView['staged']>['files'] = []
	for (const item of value.files.slice(0, 2_000)) {
		if (!isRecord(item)) continue
		const path = line(item.path, 1024)
		const oldPath = line(item.oldPath, 1024)
		const state = item.state
		if (!path) continue
		if (state !== 'modified' && state !== 'added' && state !== 'deleted' && state !== 'renamed')
			continue
		files.push({ path, state, ...(oldPath ? { oldPath } : {}) })
	}
	const blocker = line(value.blocker, 300)
	const unlisted = value.files.length - files.length
	return {
		files,
		fingerprint,
		...(blocker ? { blocker } : {}),
		...(unlisted > 0 ? { unlisted } : {}),
	}
}

export function readCommitPreview(value: unknown): CommitPreviewView | undefined {
	if (!isRecord(value) || !Array.isArray(value.files)) return undefined
	const suggestedMessage = line(value.suggestedMessage, MAX_TEXT)
	if (suggestedMessage === undefined) return undefined
	const branch = value.branch === null ? null : (line(value.branch, 255) ?? null)
	const blocker = line(value.blocker, 300)
	const head = line(value.head, 128)
	const staged = stagedPreview(value.staged)
	const partly = Array.isArray(value.partly)
		? value.partly.slice(0, 400).flatMap((item) => line(item, 1024) || [])
		: []
	return {
		...(staged ? { staged } : {}),
		...(partly.length > 0 ? { partly } : {}),
		files: commitFiles(value.files),
		...(Array.isArray(value.others) ? { others: commitFiles(value.others) } : {}),
		...(count(value.unlisted) > 0 ? { unlisted: count(value.unlisted) } : {}),
		...(value.writesMessage === true ? { writesMessage: true } : {}),
		otherDirty: count(value.otherDirty),
		skippedSecrets: count(value.skippedSecrets),
		...(count(value.skippedLocalSettings) > 0
			? { skippedLocalSettings: count(value.skippedLocalSettings) }
			: {}),
		...(count(value.keptUntracked) > 0 ? { keptUntracked: count(value.keptUntracked) } : {}),
		...(head ? { head } : {}),
		branch,
		detached: value.detached === true,
		suggestedMessage,
		messageSource: value.messageSource === 'model' ? 'model' : 'plain',
		...(blocker ? { blocker } : {}),
	}
}

export function readCommitOutcome(value: unknown): CommitOutcomeView | undefined {
	if (!isRecord(value)) return undefined
	if (value.ok === false) {
		const reason = line(value.reason, 2000)?.trim()
		return reason ? { ok: false, reason } : undefined
	}
	if (value.ok !== true) return undefined
	const hash = line(value.hash, 64)
	const subject = line(value.subject, 500)
	// An empty hash is a commit that was made but could not be read back.
	if (hash === undefined || subject === undefined || !/^[0-9a-f]*$/i.test(hash)) return undefined
	const note = line(value.note, 500)
	return { ok: true, hash, subject, ...(note ? { note } : {}) }
}
