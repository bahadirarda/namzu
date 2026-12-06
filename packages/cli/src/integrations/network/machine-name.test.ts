import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { MACHINE_NAME_FILE, ensureMachineName } from './machine-name.js'

const homes: string[] = []
const home = () => {
	const dir = mkdtempSync(join(tmpdir(), 'namzu-machine-name-'))
	homes.push(dir)
	return dir
}
afterEach(() => {
	for (const dir of homes.splice(0)) removeTempDir(dir)
})

describe('ensureMachineName', () => {
	it('makes a two-word name on first use and keeps it', () => {
		const dir = home()
		const name = ensureMachineName(dir)
		expect(name).toMatch(/^[a-z]+-[a-z]+$/)
		expect(ensureMachineName(dir)).toBe(name)
		expect(existsSync(join(dir, 'network', MACHINE_NAME_FILE))).toBe(true)
	})

	it('does not use the host name', () => {
		const dir = home()
		ensureMachineName(dir, () => 'quiet-harbor')
		const written = readFileSync(join(dir, 'network', MACHINE_NAME_FILE), 'utf8')
		expect(JSON.parse(written)).toEqual({ v: 1, name: 'quiet-harbor' })
	})

	it('keeps the name the first terminal made when a second asks', () => {
		const dir = home()
		const first = ensureMachineName(dir, () => 'quiet-harbor')
		expect(ensureMachineName(dir, () => 'calm-river')).toBe(first)
	})

	it('makes a new name when the file is unreadable', () => {
		const dir = home()
		ensureMachineName(dir, () => 'quiet-harbor')
		writeFileSync(join(dir, 'network', MACHINE_NAME_FILE), '{not json')
		expect(ensureMachineName(dir, () => 'calm-river')).toBe('calm-river')
	})

	it.skipIf(process.platform === 'win32')('keeps the file private to the owner', () => {
		const dir = home()
		ensureMachineName(dir)
		expect(statSync(join(dir, 'network', MACHINE_NAME_FILE)).mode & 0o777).toBe(0o600)
	})
})
