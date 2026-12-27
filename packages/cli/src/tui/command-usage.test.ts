import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import {
	COMMAND_USAGE_KEEP,
	fileCommandUsage,
	readCommandUsage,
	recordCommandUse,
} from './command-usage.js'

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

function file(): { dir: string; path: string } {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-usage-'))
	dirs.push(dir)
	return { dir, path: join(dir, 'command-usage.json') }
}

describe('which commands were used last', () => {
	it('keeps the newest uses only, and adds to what another terminal wrote', () => {
		const { dir, path } = file()
		for (let n = 0; n < COMMAND_USAGE_KEEP; n++) recordCommandUse(path, `c${n}`)
		const one = fileCommandUsage({ persist: () => true, path })
		const two = fileCommandUsage({ persist: () => true, path })
		one.record('from-one')
		two.record('from-two')
		const kept = one.read()
		expect(kept).toHaveLength(COMMAND_USAGE_KEEP)
		expect(kept.slice(-2)).toEqual(['from-one', 'from-two'])
		expect(kept[0]).toBe('c2')
		expect(readdirSync(dir)).toEqual(['command-usage.json'])
	})

	it.each([
		['not JSON', '{"v":1,"recent":["a"'],
		['another version', '{"v":2,"recent":["a"]}'],
		['an entry that is no name', '{"v":1,"recent":["a",7]}'],
		['too large', `{"v":1,"recent":["${'a'.repeat(1024 * 1024)}"]}`],
	])('reads as empty when the file is %s, and is written afresh', (_what, text) => {
		const { path } = file()
		writeFileSync(path, text)
		expect(readCommandUsage(path)).toEqual([])
		recordCommandUse(path, 'help')
		expect(readCommandUsage(path)).toEqual(['help'])
	})

	it('interrupts no command when something else stands at the path', () => {
		const { path } = file()
		mkdirSync(path)
		expect(() => recordCommandUse(path, 'help')).not.toThrow()
		expect(readCommandUsage(path)).toEqual([])
	})

	it('neither reads nor writes the file where no prompt history is kept, and asks once', () => {
		const { path } = file()
		writeFileSync(path, '{"v":1,"recent":["help"]}')
		const persist = vi.fn(() => false)
		const usage = fileCommandUsage({ persist, path })
		expect(usage.read()).toEqual([])
		usage.record('clear')
		expect(readFileSync(path, 'utf8')).toBe('{"v":1,"recent":["help"]}')
		expect(persist).toHaveBeenCalledOnce()
	})
})
