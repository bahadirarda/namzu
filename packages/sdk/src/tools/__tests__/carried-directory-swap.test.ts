import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
	carried,
	clearCarried,
	startingDirectory,
	takeGoneDirectory,
} from '../carried-directory.js'

const made: string[] = []
afterEach(() => {
	clearCarried()
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('a carried folder replaced by a link between calls', () => {
	it('is not followed to where the link leads', () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'carried-swap-')))
		made.push(root)
		const base = join(root, 'base')
		const sub = join(root, 'base', 'sub')
		const outside = join(root, 'outside')
		mkdirSync(sub, { recursive: true })
		mkdirSync(outside)
		carried.set('s', { base, cwd: sub })
		expect(startingDirectory('s', base)).toBe(sub)
		renameSync(sub, join(root, 'moved'))
		symlinkSync(outside, sub)
		expect(startingDirectory('s', base)).toBe(base)
		expect(takeGoneDirectory('s')).toEqual({ directory: sub, redirected: true })
	})

	it('says a removed folder is gone, not redirected', () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), 'carried-gone-')))
		made.push(root)
		const sub = join(root, 'sub')
		mkdirSync(sub)
		carried.set('s', { base: root, cwd: sub })
		rmSync(sub, { recursive: true })
		expect(startingDirectory('s', root)).toBe(root)
		expect(takeGoneDirectory('s')).toEqual({ directory: sub, redirected: false })
	})
})
