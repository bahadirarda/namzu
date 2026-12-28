import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { findDevServers } from './detect.js'

let root: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-detect-'))
})
afterEach(() => removeTempDir(root))

const write = (name: string, text = '') => writeFileSync(join(root, name), text)
const manifest = (scripts: Record<string, unknown>) =>
	write('package.json', JSON.stringify({ scripts }))

describe('finding a project’s development servers from its files', () => {
	it('offers the server scripts in their order, run by the lock file’s package manager', async () => {
		manifest({ build: 'tsc', serve: 'serve dist', dev: 'node server.js' })
		write('pnpm-lock.yaml')
		expect(await findDevServers(root)).toEqual([
			{ name: 'dev', argv: ['pnpm', 'run', 'dev'], port: 3000 },
			{ name: 'serve', argv: ['pnpm', 'run', 'serve'], port: 3000 },
		])
		// yarn's lock comes before pnpm's where both are there.
		write('yarn.lock')
		expect((await findDevServers(root)).map((each) => each.argv[0])).toEqual(['yarn', 'yarn'])
	})

	it('runs npm where there is no lock file of another, and guesses the port by the build tool', async () => {
		manifest({ start: 'vite' })
		write('vite.config.mjs')
		expect(await findDevServers(root)).toEqual([
			{
				name: 'start',
				argv: ['npm', 'run', 'start'],
				port: 5173,
				framework: 'Vite',
			},
		])
		write('next.config.js')
		expect((await findDevServers(root))[0]).toMatchObject({
			port: 3000,
			framework: 'Next.js',
		})
	})

	it('finds nothing where there is nothing to find', async () => {
		expect(await findDevServers(root)).toEqual([])
		write('package.json', 'not json')
		expect(await findDevServers(root)).toEqual([])
		manifest({ build: 'tsc', dev: 7, start: null })
		expect(await findDevServers(root)).toEqual([])
		write('package.json', '[]')
		expect(await findDevServers(root)).toEqual([])
	})
})
