import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { MAX_BYTES, MAX_LINES, type PaneFile, followPaneFile, readPaneFile } from './file.js'

let root: string
let cwd: string
const anyPath = { mayRead: () => null }

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'namzu-pane-')))
	cwd = join(root, 'work')
	mkdirSync(cwd)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('reads a text file of the working folder', async () => {
	writeFileSync(join(cwd, 'a.ts'), 'const a = 1\n')
	expect(await readPaneFile(join(cwd, 'a.ts'), { cwd, ...anyPath })).toEqual({
		text: 'const a = 1\n',
	})
})

it('asks the rules about the path and about where a link leads, and reads neither when they refuse', async () => {
	writeFileSync(join(cwd, '.env'), 'TOKEN=1')
	symlinkSync(join(cwd, '.env'), join(cwd, 'plain.txt'))
	const mayRead = vi.fn((path: string) => (path.endsWith('.env') ? 'refused' : null))
	const refused = { problem: 'A permission rule keeps this session from reading it.' }
	expect(await readPaneFile(join(cwd, '.env'), { cwd, mayRead })).toEqual(refused)
	expect(await readPaneFile(join(cwd, 'plain.txt'), { cwd, mayRead })).toEqual(refused)
	// Nothing is said about whether a refused file is there.
	expect(await readPaneFile(join(cwd, 'no/.env'), { cwd, mayRead })).toEqual(refused)
})

it('does not follow a link out of the working folder', async () => {
	writeFileSync(join(root, 'other.txt'), 'not yours')
	symlinkSync(join(root, 'other.txt'), join(cwd, 'in.txt'))
	expect(await readPaneFile(join(cwd, 'in.txt'), { cwd, ...anyPath })).toEqual({
		problem: 'It is outside the working folder.',
	})
})

it('says why a file is not shown: gone, not text, a folder, too large', async () => {
	const read = (name: string) => readPaneFile(join(cwd, name), { cwd, ...anyPath })
	writeFileSync(join(cwd, 'a.bin'), Buffer.from([1, 0, 2]))
	writeFileSync(join(cwd, 'b.txt'), Buffer.from([0xff, 0xfe, 0x41]))
	writeFileSync(join(cwd, 'big.txt'), Buffer.alloc(MAX_BYTES + 1, 0x61))
	writeFileSync(join(cwd, 'long.txt'), '\n'.repeat(MAX_LINES + 1))
	writeFileSync(join(cwd, 'full.txt'), '\n'.repeat(MAX_LINES))
	mkdirSync(join(cwd, 'dir.d'))
	expect(await read('gone.ts')).toEqual({ problem: 'It is not there any more.' })
	expect(await read('a.bin')).toEqual({ problem: 'It has no text to show here.' })
	expect(await read('b.txt')).toEqual({ problem: 'It has no text to show here.' })
	expect(await read('dir.d')).toEqual({ problem: 'It has no text to show here.' })
	expect(await read('big.txt')).toEqual({ problem: 'It is too large to show here.' })
	expect(await read('long.txt')).toEqual({ problem: 'It is too large to show here.' })
	expect(await read('full.txt')).toEqual({ text: '\n'.repeat(MAX_LINES) })
})

it('reads again at each change, with what the rules say then, and not after it was stopped', async () => {
	const path = join(cwd, 'a.txt')
	writeFileSync(path, 'one')
	const shown: PaneFile[] = []
	let changed: () => void = () => undefined
	let told: () => void = () => undefined
	const next = () =>
		new Promise<void>((resolve) => {
			told = resolve
		})
	let allowed = true
	const stopWatch = vi.fn()
	let seen = next()
	const stop = followPaneFile(
		path,
		{ cwd, mayRead: () => (allowed ? null : 'refused') },
		(file) => {
			shown.push(file)
			told()
		},
		(_path, call) => {
			changed = call
			return stopWatch
		},
	)
	await seen
	writeFileSync(path, 'two')
	seen = next()
	// A save tells of itself several times: that is one more read, not several.
	changed()
	changed()
	changed()
	await seen
	expect(shown).toEqual([{ text: 'one' }, { text: 'two' }])
	allowed = false
	seen = next()
	changed()
	await seen
	expect(shown.at(-1)).toEqual({
		problem: 'A permission rule keeps this session from reading it.',
	})
	stop()
	expect(stopWatch).toHaveBeenCalledOnce()
})

it('hears of a file another one was put in the place of', async () => {
	const path = join(cwd, 'a.txt')
	writeFileSync(path, 'one')
	const stop = await new Promise<() => void>((done) => {
		let replaced = false
		const end = followPaneFile(path, { cwd, ...anyPath }, (file) => {
			if ('text' in file && file.text === 'two') done(end)
			else if (!replaced) {
				replaced = true
				writeFileSync(join(cwd, 'a.txt.new'), 'two')
				renameSync(join(cwd, 'a.txt.new'), path)
			}
		})
	})
	stop()
})
