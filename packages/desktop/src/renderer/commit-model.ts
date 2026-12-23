import type { CommitPreviewView } from '../shared/commit-protocol.js'

export interface CommitButtonInput {
	/** False when it is known that nothing changed; left out when only Git can tell. */
	hasChanges?: boolean
	/** The folder is trusted: git is never run in one that is not. */
	trusted: boolean
	/** The folder is a Git repository (the branch could be read). */
	repository: boolean
	/** A reply is being written: its files are not settled. */
	running: boolean
}

export interface CommitButtonState {
	enabled: boolean
	/** Why it is off, in a sentence; absent when it works. */
	reason?: string
}

/** Whether "Commit changes" works now, and if not, why, in the person's words. */
export function commitButtonState(input: CommitButtonInput): CommitButtonState {
	if (input.hasChanges === false) return { enabled: false, reason: 'Nothing to commit' }
	if (!input.trusted) return { enabled: false, reason: 'Trust this folder to commit in it' }
	if (!input.repository) return { enabled: false, reason: 'Commit needs a Git repository' }
	if (input.running) return { enabled: false, reason: 'Wait for the reply to finish' }
	return { enabled: true }
}

export interface CommitDialogModel {
	paths: string[]
	canCommit: boolean
	/** Why Commit is off while there are files, or undefined. */
	reason?: string
	/** Why this kind of commit cannot be made here at all. */
	blocker?: string
	lines: string[]
}

/** The most files the engine takes in one commit. */
const MAX_COMMIT_FILES = 200

/** What the dialog says and allows, from the preview, the ticked files and the message. */
export function commitDialogModel(
	preview: CommitPreviewView,
	ticked: ReadonlySet<string>,
	message: string,
	mode: 'staged' | 'files' = 'files',
): CommitDialogModel {
	const written = !preview.writesMessage && message.trim() === '' ? 'Write a message.' : undefined
	if (mode === 'staged') {
		const staged = preview.staged
		const blocker = staged ? staged.blocker : 'Nothing is staged.'
		const lines = ['Changes that are not staged stay in your files.']
		const unshown = staged?.unlisted ?? 0
		if (unshown > 0)
			lines.unshift(
				unshown === 1
					? 'The list is not complete: 1 more staged file is not shown and will be committed too.'
					: `The list is not complete: ${unshown} more staged files are not shown and will be committed too.`,
			)
		if (preview.detached) lines.push('You are not on a branch.')
		lines.push('Namzu will not push.')
		const reason = blocker ?? written
		return {
			paths: [],
			canCommit: reason === undefined,
			...(reason ? { reason } : {}),
			...(blocker ? { blocker } : {}),
			lines,
		}
	}
	const paths = [...preview.files, ...(preview.others ?? [])]
		.filter((file) => ticked.has(file.path))
		.map((file) => file.path)
	const lines: string[] = []
	const partly = paths.filter((path) => preview.partly?.includes(path))
	if (partly.length > 0)
		lines.push(
			`${partly.length === 1 ? `${partly[0]} is` : `${partly.length} files are`} only partly staged. Committing the whole file takes the unstaged changes too.`,
		)
	// An engine that lists the other changes shows them unticked; an older one only counts them.
	if (!preview.others && preview.otherDirty > 0)
		lines.push(
			`${preview.otherDirty} other ${preview.otherDirty === 1 ? 'change' : 'changes'} will not be included.`,
		)
	const unlisted = preview.unlisted ?? 0
	if (unlisted > 0)
		lines.push(
			unlisted === 1
				? 'The list is not complete: 1 more changed file is not shown and will not be committed.'
				: `The list is not complete: ${unlisted} more changed files are not shown and will not be committed.`,
		)
	if (preview.skippedSecrets > 0)
		lines.push(
			`${preview.skippedSecrets} ${preview.skippedSecrets === 1 ? 'file' : 'files'} left out: the name suggests it may hold a secret.`,
		)
	const localSettings = preview.skippedLocalSettings ?? 0
	if (localSettings > 0)
		lines.push(
			localSettings === 1
				? 'Namzu’s settings file for this computer is left out: it holds your own answers, not the project’s.'
				: `${localSettings} of Namzu’s settings files for this computer are left out: they hold your own answers, not the project’s.`,
		)
	const kept = preview.keptUntracked ?? 0
	if (kept > 0)
		lines.push(
			`${kept} ${kept === 1 ? 'file is' : 'files are'} staged for removal but still in the folder. Commit that in a terminal.`,
		)
	if (preview.detached) lines.push('You are not on a branch.')
	lines.push('Namzu will not push.')
	const reason = preview.blocker
		? preview.blocker
		: paths.length === 0
			? 'Choose at least one file.'
			: paths.length > MAX_COMMIT_FILES
				? `Choose at most ${MAX_COMMIT_FILES} files.`
				: written
	return {
		paths,
		canCommit: reason === undefined,
		...(reason ? { reason } : {}),
		...(preview.blocker ? { blocker: preview.blocker } : {}),
		lines,
	}
}

/** The files this conversation changed, from its edit receipts, once each. */
export function changedPaths(receipts: readonly { path?: string | undefined }[]): string[] {
	const seen = new Set<string>()
	for (const receipt of receipts) if (receipt.path) seen.add(receipt.path)
	return [...seen]
}
