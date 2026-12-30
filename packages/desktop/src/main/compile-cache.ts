import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** The `node:module` surface; a test supplies its own. */
export interface CompileCacheModule {
	readonly enableCompileCache?: (directory: string) => unknown
	readonly flushCompileCache?: () => void
}

/** How long after the start the compiled code is written, when the start's own work is over. */
export const COMPILE_CACHE_WRITE_MS = 15_000

/**
 * Keeps V8's compiled code of every module loaded after this call in a folder of `directory` named
 * after the app's version. Node keys it by each module's path and content, so an update never runs
 * old code, but it never removes anything: the folders of other versions go once the cache is
 * written. Node writes it when the process exits; a process that is ended from outside never gets there, so it is also written once
 * the app has been up a while. Never a reason to fail: without it a start is only slower.
 */
export function keepCompiledCode(options: {
	directory: string
	version: string
	module: CompileCacheModule
	setTimer?: (run: () => unknown, ms: number) => { unref?: () => unknown }
}): void {
	const { module: host, directory, version } = options
	const setTimer = options.setTimer ?? ((run: () => unknown, ms: number) => setTimeout(run, ms))
	try {
		if (!host.enableCompileCache) return
		host.enableCompileCache(join(directory, version))
		setTimer(() => {
			try {
				host.flushCompileCache?.()
			} catch {
				// The next start compiles again, as before.
			}
			return removeOtherVersions(directory, version)
		}, COMPILE_CACHE_WRITE_MS).unref?.()
	} catch {
		// The same: nothing here may keep the app from starting.
	}
}

/** What another version compiled is never read again. */
async function removeOtherVersions(directory: string, version: string): Promise<void> {
	try {
		for (const name of await readdir(directory))
			if (name !== version) await rm(join(directory, name), { recursive: true, force: true })
	} catch {
		// What could not be removed is tried again at the next start.
	}
}
