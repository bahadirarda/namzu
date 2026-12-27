/**
 * The first rows of `/memory`: the two memory switches, then the instruction and memory files a
 * person writes by hand, opened in their editor.
 */

import { existsSync } from 'node:fs'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { ReadSettingsOptions } from '../config/desktop-settings.js'
import { findSetting, readSettingRow, settingNote } from '../config/setting-cli.js'
import { LOCAL_INSTRUCTIONS_FILENAME } from '../context/instruction-scope.js'
import { INSTRUCTIONS_FILENAME, instructionSearchPath } from '../context/project.js'
import { isTrusted } from '../integrations/trust/store.js'
import { homePath } from '../tui/person-terms.js'
import { memoryFilePath, projectMemoryFilePath, userFilePath } from './store.js'

export const MEMORY_SWITCHES = ['memory.recall', 'memory.fromConversations'] as const
const SWITCH = 'switch:'
const FILE = 'file:'

export type MemoryRow =
	| { readonly kind: 'switch'; readonly key: (typeof MEMORY_SWITCHES)[number] }
	| { readonly kind: 'file'; readonly path: string }

/** What a chosen value of these rows stands for; undefined for any other row of the list. */
export function memoryRow(value: string): MemoryRow | undefined {
	if (value.startsWith(SWITCH)) {
		const key = MEMORY_SWITCHES.find((one) => one === value.slice(SWITCH.length))
		return key ? { kind: 'switch', key } : undefined
	}
	if (value.startsWith(FILE)) return { kind: 'file', path: value.slice(FILE.length) }
	return undefined
}

/**
 * A memory switch as it stands, and what decides it when the person's own file does not. A folder's
 * files are read only once it is trusted, so what they hold decides nothing before that.
 */
export function memorySwitch(
	key: string,
	cwd: string,
	resolvedProfile?: ReadSettingsOptions['resolvedProfile'],
): { readonly on: boolean; readonly note?: string } {
	const row = readSettingRow(key, { cwd, ...(resolvedProfile ? { resolvedProfile } : {}) })
	const unread = (row.layer === 'project' || row.layer === 'local') && !isTrusted(cwd)
	const value = unread ? row.value : (row.effective ?? row.value)
	const note = unread ? undefined : settingNote(row)
	return { on: (value ?? row.default) !== false, ...(note === undefined ? {} : { note }) }
}

/** The project's notes row; a folder they cannot be placed for loses that row and no other. */
function projectNotes(cwd: string): readonly { readonly label: string; readonly path: string }[] {
	try {
		return [{ label: 'Project memory notes', path: projectMemoryFilePath(cwd) }]
	} catch {
		return []
	}
}

/** The files, strongest scope first; every one in force is listed, one that is not there opens new. */
function memoryFiles(cwd: string): readonly { readonly label: string; readonly path: string }[] {
	const directories = [...instructionSearchPath(cwd)].reverse()
	const found = (name: string) =>
		directories.map((dir) => join(dir, name)).filter((path) => existsSync(path))
	const project = found(INSTRUCTIONS_FILENAME)
	const userHome = dirname(memoryFilePath())
	return [
		{ label: 'Your instructions', path: join(userHome, INSTRUCTIONS_FILENAME) },
		...(project.length > 0
			? project
			: [join(directories.at(-1) ?? cwd, INSTRUCTIONS_FILENAME)]
		).map((path) => ({ label: 'Project instructions', path })),
		...found(LOCAL_INSTRUCTIONS_FILENAME).map((path) => ({
			label: 'Project instructions, local',
			path,
		})),
		...(existsSync(userFilePath()) ? [{ label: 'About you', path: userFilePath() }] : []),
		{ label: 'Your memory notes', path: memoryFilePath() },
		...projectNotes(cwd),
	]
}

export function memoryHeadRows(
	cwd: string,
	resolvedProfile?: ReadSettingsOptions['resolvedProfile'],
): {
	readonly values: readonly string[]
	readonly options: readonly {
		readonly label: string
		readonly description: string
	}[]
} {
	const values: string[] = []
	const options: { label: string; description: string }[] = []
	for (const key of MEMORY_SWITCHES) {
		const setting = findSetting(key)
		if (!setting) continue
		values.push(`${SWITCH}${key}`)
		const now = memorySwitch(key, cwd, resolvedProfile)
		options.push({
			label: `[${now.on ? 'x' : ' '}] ${setting.label}`,
			description: now.note ?? setting.description,
		})
	}
	for (const file of memoryFiles(cwd)) {
		values.push(`${FILE}${file.path}`)
		options.push({
			label: file.label,
			// The mark leads: a long path is cut at the edge, and whether the file is there must show.
			description: `${existsSync(file.path) ? '' : 'new · '}${homePath(file.path)}`,
		})
	}
	return { values, options }
}

/** Make a file that is not there yet; says whether it was made. */
export async function ensureMemoryFile(path: string): Promise<boolean> {
	await mkdir(dirname(path), { recursive: true })
	try {
		await writeFile(path, '', { flag: 'wx' })
		return true
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
		throw error
	}
}

/** Take back a file this screen made, when the editor never opened and nothing was written to it. */
export async function dropUnusedFile(path: string): Promise<void> {
	if ((await stat(path)).size === 0) await rm(path)
}
