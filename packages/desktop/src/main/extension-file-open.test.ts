import { describe, expect, it } from 'vitest'
import { createOpenedExtensionFile, extensionFileFromArgv } from './extension-file-open.js'

const files = new Set(['/home/a/pack.nzx', '/home/a/Other.NZX', '/work/rel.nzx'])
const deps = { isFile: (p: string) => files.has(p) }

describe('extensionFileFromArgv', () => {
	it('finds a package file in the arguments', () => {
		expect(extensionFileFromArgv(['app', '--flag', '/home/a/pack.nzx'], '/', deps)).toBe(
			'/home/a/pack.nzx',
		)
	})
	it('reads the extension in any case and resolves a relative path against the folder', () => {
		expect(extensionFileFromArgv(['/home/a/Other.NZX'], '/', deps)).toBe('/home/a/Other.NZX')
		expect(extensionFileFromArgv(['rel.nzx'], '/work', deps)).toBe('/work/rel.nzx')
	})
	it('ignores other files, flags and files that are not there', () => {
		expect(extensionFileFromArgv(['/home/a/pack.zip', '--x.nzx', '/nope/a.nzx'], '/', deps)).toBe(
			undefined,
		)
	})
})

describe('createOpenedExtensionFile', () => {
	it('holds one path and hands it over once', () => {
		const held = createOpenedExtensionFile(deps)
		expect(held.has()).toBe(false)
		expect(held.offer('/home/a/pack.nzx')).toBe(true)
		expect(held.has()).toBe(true)
		expect(held.take()).toBe('/home/a/pack.nzx')
		expect(held.take()).toBeUndefined()
	})
	it('a later file replaces the earlier one', () => {
		const held = createOpenedExtensionFile(deps)
		held.offer('/home/a/pack.nzx')
		held.offer('/work/rel.nzx')
		expect(held.take()).toBe('/work/rel.nzx')
	})
	it('refuses what is not an absolute path to a .nzx file', () => {
		const held = createOpenedExtensionFile(deps)
		expect(held.offer('pack.nzx')).toBe(false)
		expect(held.offer('/home/a/pack.zip')).toBe(false)
		expect(held.offer('/nope/x.nzx')).toBe(false)
		expect(held.has()).toBe(false)
	})
})
