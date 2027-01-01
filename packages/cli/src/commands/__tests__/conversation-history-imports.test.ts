import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Every module of this program that a module reads, following its imports other than of types. */
function reads(entry: string): string[] {
	const files = new Set([entry])
	for (const file of files) {
		const source = readFileSync(file, 'utf8')
		for (const [, type, from] of source.matchAll(
			/^(?:import|export)\s+(type\s+)?(?:[\w*{][^'"=()]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gmu,
		)) {
			if (type || !from) continue
			const next = join(dirname(file), from.replace(/\.js$/u, '.ts'))
			files.add(next)
		}
	}
	return [...files]
}

describe('the reader of a saved conversation', () => {
	it('loads nothing of the engine that answers with it', () => {
		const commands = join(dirname(fileURLToPath(import.meta.url)), '..')
		const read = reads(join(commands, 'conversation-history.ts')).map((file) => basename(file))
		expect(read).toContain('whole-conversation.ts')
		for (const engine of ['acp.ts', 'desktop-host.ts', 'bin-main.ts'])
			expect(read).not.toContain(engine)
	})
})
