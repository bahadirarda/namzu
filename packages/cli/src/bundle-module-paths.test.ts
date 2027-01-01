import { dirname, join, posix, win32 } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The bundle stands each source file's `import.meta.url` where its compiled twin would be. A command
 * line built on Windows answered `--version` with 0.0.0, because the file's name was taken apart as
 * a POSIX one and came through whole.
 */
const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('the place a bundled source file says it is in', () => {
	it('is the same under the dist root whichever system built it', async () => {
		const { originalModulePath } = (await import(
			pathToFileURL(join(pkgDir, 'scripts/bundle-options.mjs')).href
		)) as {
			originalModulePath: (srcDir: string, file: string, paths: typeof posix) => string
		}
		for (const [paths, src] of [
			[posix, '/repo/src'],
			[win32, 'D:\\repo\\src'],
		] as const) {
			const at = (...names: string[]) => originalModulePath(src, paths.join(src, ...names), paths)
			expect(at('version.ts'), paths.sep).toBe('version.js')
			expect(at('integrations', 'analysis', 'host-entry.tsx'), paths.sep).toBe(
				'integrations/analysis/host-entry.js',
			)
		}
	})
})
