import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Every module the holder's process reads, following its imports other than of types. */
function imports(entry: string): { files: Set<string>; packages: Set<string> } {
	const files = new Set([entry])
	const packages = new Set<string>()
	for (const file of files) {
		const source = readFileSync(file, 'utf8')
		for (const [, type, from] of source.matchAll(
			/^(?:import|export)\s+(type\s+)?(?:[\w*{][^'"=()]*?\sfrom\s+)?['"]([^'"]+)['"]/gmu,
		)) {
			if (type || !from) continue
			if (from.startsWith('.')) files.add(join(dirname(file), from.replace(/\.js$/u, '.ts')))
			else packages.add(from)
		}
	}
	return { files, packages }
}

describe('the process that holds a conversation', () => {
	it('loads nothing of the engine', () => {
		const entry = join(dirname(fileURLToPath(import.meta.url)), '..', 'holder-entry.ts')
		const { files, packages } = imports(entry)
		expect([...files].some((file) => file.endsWith('pty-binding.ts'))).toBe(true)
		expect([...packages].filter((name) => name.startsWith('@namzu/'))).toEqual([])
	})
})
