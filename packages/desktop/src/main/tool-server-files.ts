import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { ExpectedHostAnswer } from '../shared/expected-host-answer.js'

/** What opens a file or shows it in the file manager; Electron's `shell` in the app. */
export interface ToolServerFilesHost {
	/** Opens a file in the system's default app; an empty answer means it opened. */
	openPath(path: string): Promise<string>
	showItemInFolder(path: string): void
}

/**
 * The log file name for a tool server: its own name and `.log`. A name with a path separator, `..`,
 * a leading dot or any character outside letters, digits, dot, dash and underscore has none. The
 * engine applies the same rule when it writes the file.
 */
export function toolServerLogFileName(name: unknown): string | undefined {
	if (typeof name !== 'string') return undefined
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) || name.includes('..')) return undefined
	return `${name}.log`
}

/** The folder every tool server's log is kept in, under the Namzu home. */
export function toolServerLogDir(namzuHome: string): string {
	return join(namzuHome, 'logs', 'tool-servers')
}

/** The Namzu settings file, where tool servers are kept. */
export function toolServerConfigPath(namzuHome: string): string {
	return join(namzuHome, 'config.yaml')
}

const START_OF_CONFIG = '# Namzu settings. Tool servers go under "mcpServers".\n'

export const NO_LOG_YET = 'No log yet. Start the server once, then try again.'

/**
 * Opens one tool server's log. The window names the server, never a path; the path is built here
 * and checked to stay inside the log folder, and only a plain file is opened.
 */
export async function revealToolServerLog(
	host: ToolServerFilesHost,
	namzuHome: string,
	name: unknown,
): Promise<void> {
	const fileName = toolServerLogFileName(name)
	if (!fileName) throw new ExpectedHostAnswer('This tool server has no log.')
	const dir = resolve(toolServerLogDir(namzuHome))
	const file = resolve(dir, fileName)
	const inside = relative(dir, file)
	if (inside === '' || inside.startsWith('..') || isAbsolute(inside) || inside !== fileName)
		throw new ExpectedHostAnswer('This tool server has no log.')
	let found: Awaited<ReturnType<typeof lstat>>
	try {
		found = await lstat(file)
	} catch {
		throw new ExpectedHostAnswer(NO_LOG_YET)
	}
	if (!found.isFile()) throw new ExpectedHostAnswer(NO_LOG_YET)
	const failure = await host.openPath(file)
	if (failure) throw new ExpectedHostAnswer('The log could not be opened.')
}

/**
 * Shows the settings file in the file manager, creating it first when it is missing so there is a
 * file to show. An existing file is never touched or read.
 */
export async function revealToolServerConfig(
	host: ToolServerFilesHost,
	namzuHome: string,
): Promise<string> {
	const file = toolServerConfigPath(namzuHome)
	try {
		await mkdir(namzuHome, { recursive: true, mode: 0o700 })
		// `wx`: create only; a file that is there stays exactly as it is.
		await writeFile(file, START_OF_CONFIG, { flag: 'wx', mode: 0o600 })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
			throw new ExpectedHostAnswer('The settings file could not be created.')
	}
	host.showItemInFolder(file)
	return file
}
