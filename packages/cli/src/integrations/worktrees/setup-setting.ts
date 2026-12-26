/**
 * The project's setup command for new worktrees, as its settings hold it, and writing the one a
 * person types: into this computer's own settings file for the folder, approved as they saved it.
 */

import { readFileSync } from 'node:fs'
import { answerFolderEntries, readFolderEntries } from '../../config/folder-entries.js'
import { folderConfigFiles } from '../../config/project-files.js'
import {
	ensureLocalConfigIgnored,
	localSettingsPath,
	localSettingsTracked,
	updateLocalSettings,
} from '../../permissions/local-settings.js'
import { WORKTREE_SETUP_EVENT, projectHookEntry } from '../trust/project-entries.js'

export interface FolderSetupCommand {
	/** The command the folder's files give; empty when they give none. */
	readonly command: string
	/** Git tracks this computer's settings file here, so nothing is written to it. */
	readonly tracked?: true
	/** The command has not been approved yet: what an approval names. */
	readonly waiting?: { readonly key: string; readonly fingerprint: string }
}

/** The last of the folder's files that declares one is the one that counts. */
function declared(cwd: string): { command: string; file: string } | undefined {
	let found: { command: string; file: string } | undefined
	for (const file of folderConfigFiles(cwd)) {
		let command: unknown
		try {
			command = (
				JSON.parse(readFileSync(file.path, 'utf8')) as {
					worktrees?: { setupCommand?: unknown }
				}
			).worktrees?.setupCommand
		} catch {
			continue
		}
		if (typeof command === 'string' && command.trim()) found = { command, file: file.path }
	}
	return found
}

function entryOf(cwd: string, file: string) {
	return readFolderEntries({ cwd }).find(
		(entry) => entry.event === WORKTREE_SETUP_EVENT && entry.file === file,
	)
}

export function readFolderSetup(cwd: string): FolderSetupCommand {
	const found = declared(cwd)
	const tracked = localSettingsTracked(cwd, { fresh: true })
	const entry = found ? entryOf(cwd, found.file) : undefined
	// An approval names the command shown here, not what the file holds a read later.
	const shown = found
		? projectHookEntry('settings', found.file, WORKTREE_SETUP_EVENT, {
				type: 'command',
				command: found.command,
			})
		: undefined
	return {
		command: found?.command ?? '',
		...(tracked ? { tracked: true as const } : {}),
		...(shown && entry && !(entry.state === 'approved' && entry.fingerprint === shown.fingerprint)
			? { waiting: { key: shown.key, fingerprint: shown.fingerprint } }
			: {}),
	}
}

/** Saves what the person wrote; empty takes this computer's own command away. */
export async function saveFolderSetup(cwd: string, written: string): Promise<void> {
	const command = written.trim()
	if (localSettingsTracked(cwd, { fresh: true }))
		throw new Error(
			'Git tracks .namzu/settings.local.json in this folder, so Namzu does not write to it.',
		)
	const write = updateLocalSettings(cwd, (document) => {
		const worktrees = {
			...((document.worktrees as Record<string, unknown> | undefined) ?? {}),
		}
		if (command) worktrees.setupCommand = command
		else delete worktrees.setupCommand
		const { worktrees: _, ...rest } = document
		return {
			document: Object.keys(worktrees).length > 0 ? { ...rest, worktrees } : rest,
		}
	})
	if (write.sentence !== undefined || write.error !== undefined)
		throw new Error(write.sentence ?? `The setup command could not be saved: ${write.error}`)
	await ensureLocalConfigIgnored(cwd)
	if (!command) return
	// What they typed and saved is what they approve, not what the file reads a moment later.
	const file = localSettingsPath(cwd)
	const entry = entryOf(cwd, file)
	const saved = projectHookEntry('settings', file, WORKTREE_SETUP_EVENT, {
		type: 'command',
		command,
	})
	if (entry && entry.fingerprint === saved.fingerprint) answerFolderEntries({ cwd }, 'run', [entry])
}
