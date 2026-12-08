import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

/**
 * A `.nzx` the system handed to the app: a double-click, "Open with", or a path on the command line.
 * The app never adds it by itself; it remembers the one path, brings the window to the front and lets
 * the Extensions page ask the engine to add it, so the person sees the same dialog as for a picked file.
 */

const EXTENSION_FILE = /\.nzx$/i

export interface OpenedFileDeps {
	isFile(path: string): boolean
}

const realDeps: OpenedFileDeps = {
	isFile: (path) => {
		try {
			return statSync(path).isFile()
		} catch {
			return false
		}
	},
}

/** The first `.nzx` an argument list names, as an absolute path; undefined when none is a file. */
export function extensionFileFromArgv(
	argv: readonly string[],
	cwd: string = process.cwd(),
	deps: OpenedFileDeps = realDeps,
): string | undefined {
	for (const arg of argv) {
		if (typeof arg !== 'string' || arg.startsWith('-') || !EXTENSION_FILE.test(arg)) continue
		const full = isAbsolute(arg) ? arg : resolve(cwd, arg)
		if (deps.isFile(full)) return full
	}
	return undefined
}

/** Holds the file the system opened until the page takes it; a later file replaces an earlier one. */
export function createOpenedExtensionFile(deps: OpenedFileDeps = realDeps) {
	let pending: string | undefined
	return {
		/** Remembers `path` when it is a `.nzx` file; true when it did. */
		offer(path: string): boolean {
			if (typeof path !== 'string' || !EXTENSION_FILE.test(path) || !isAbsolute(path)) return false
			if (!deps.isFile(path)) return false
			pending = path
			return true
		},
		has: (): boolean => pending !== undefined,
		/** Hands the path over once. */
		take(): string | undefined {
			const path = pending
			pending = undefined
			return path
		},
	}
}
