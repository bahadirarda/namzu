/**
 * The folders a person had remembered for one project: `additionalDirectories` in its local
 * settings file, written by the `/add dir` question and taken back from `/permissions dirs`.
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'

import {
	LOCAL_SETTINGS_FILE,
	ensureLocalConfigIgnored,
	localSettingsTracked,
	logIgnoreOutcome,
	moveLegacyLocalConfigOnce,
	updateLocalSettings,
} from './local-settings.js'

export interface FolderEdit {
	readonly ok: boolean
	/** A whole sentence for the person. */
	readonly message: string
}

const reason = (text: string): string => (text.endsWith('.') ? text.slice(0, -1) : text)

function canonical(cwd: string, entry: string): string {
	const absolute = resolve(cwd, entry)
	try {
		return realpathSync(absolute)
	} catch {
		return absolute
	}
}

/** The list the file holds; the message when it holds something that is not one. */
function listOf(document: Record<string, unknown>): readonly string[] | { readonly error: string } {
	const held = document.additionalDirectories
	if (held === undefined) return []
	if (Array.isArray(held) && held.every((entry) => typeof entry === 'string')) return held
	return {
		error: `${LOCAL_SETTINGS_FILE} has an additionalDirectories value that is not a list of folders.`,
	}
}

/** Add `folder`, a canonical path, to the project's local list. */
export function rememberFolder(cwd: string, folder: string, trusted: boolean): FolderEdit {
	if (!trusted)
		return {
			ok: false,
			message: 'This folder is not trusted, so the folder was not saved to its settings.',
		}
	moveLegacyLocalConfigOnce(cwd)
	if (localSettingsTracked(cwd, { fresh: true }))
		return {
			ok: false,
			message: `Git tracks ${LOCAL_SETTINGS_FILE}, so the folder was not saved there. Take it out of git first (git rm --cached ${LOCAL_SETTINGS_FILE}).`,
		}
	let shutOut = false
	const write = updateLocalSettings(cwd, (document) => {
		const held = listOf(document)
		if ('error' in held) return held
		// An empty list replaces the lists of the other files; one with a folder in it only adds, so
		// writing here would bring those folders back.
		if (document.additionalDirectories !== undefined && held.length === 0) {
			shutOut = true
			return { unchanged: true }
		}
		if (held.some((entry) => canonical(cwd, entry) === folder)) return { unchanged: true }
		return { document: { ...document, additionalDirectories: [...held, folder] } }
	})
	if (write.error !== undefined)
		return { ok: false, message: `Could not save the folder: ${reason(write.error)}.` }
	if (shutOut)
		return {
			ok: false,
			message: `${LOCAL_SETTINGS_FILE} sets additionalDirectories to an empty list, which shuts out the folders of your other settings, so the folder was not saved there.`,
		}
	void ensureLocalConfigIgnored(cwd).then(logIgnoreOutcome)
	return { ok: true, message: `Remembered for this project in ${LOCAL_SETTINGS_FILE}.` }
}

/**
 * Take `folder` out of the project's local list. Undefined when the list does not hold it, or
 * the folder's files are not read at all.
 */
export function forgetFolder(
	cwd: string,
	folder: string,
	trusted: boolean,
): FolderEdit | undefined {
	if (!trusted) return undefined
	moveLegacyLocalConfigOnce(cwd)
	const gone = canonical(cwd, folder)
	let held = false
	const write = updateLocalSettings(cwd, (document) => {
		const list = listOf(document)
		if ('error' in list) return list
		const kept = list.filter((entry) => canonical(cwd, entry) !== gone)
		if (kept.length === list.length) return { unchanged: true }
		held = true
		const { additionalDirectories: _was, ...rest } = document
		return { document: kept.length > 0 ? { ...rest, additionalDirectories: kept } : rest }
	})
	if (write.error !== undefined)
		return {
			ok: false,
			message: `Could not take it out of ${LOCAL_SETTINGS_FILE}: ${reason(write.error)}.`,
		}
	return held ? { ok: true, message: `Removed from ${LOCAL_SETTINGS_FILE}.` } : undefined
}
