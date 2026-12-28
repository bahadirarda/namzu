/**
 * Naming the window in front must cost nothing big: asked for `builtOnly`, the reader of screen
 * areas uses a helper that is already built and never builds or signs one.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { macHelperPaths, macHelperSourceHash, macHelperSourcePath } from '../a11y/macos-helper.js'
import { createMacScreenAreaReader } from '../a11y/macos.js'

let home: string
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'namzu-areas-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** A helper that looks built for this source; nothing ever starts it. */
function built(hash = macHelperSourceHash(readFileSync(macHelperSourcePath(), 'utf8'))): void {
	const paths = macHelperPaths({ NAMZU_HOME: home }, hash)
	mkdirSync(dirname(paths.executable), { recursive: true })
	writeFileSync(paths.executable, '')
	writeFileSync(paths.state, JSON.stringify({ hash: paths.hash, signing: 'identity' }))
}

const reader = () => {
	const ensure = vi.fn()
	return {
		ensure,
		made: createMacScreenAreaReader({
			builtOnly: true,
			env: { NAMZU_HOME: home },
			platform: 'darwin',
			ensure,
		}),
	}
}

describe('the screen area reader that only uses a built helper', () => {
	it('is not there where no helper was built', () => {
		const { made, ensure } = reader()
		expect(made).toBeUndefined()
		expect(ensure).not.toHaveBeenCalled()
	})

	it('is not there for a helper built from other source', () => {
		built('0000000000000000')
		expect(reader().made).toBeUndefined()
	})

	it('is there once one is built, without building anything', async () => {
		built()
		const { made, ensure } = reader()
		expect(made).toBeDefined()
		await made?.close()
		expect(ensure).not.toHaveBeenCalled()
	})
})
