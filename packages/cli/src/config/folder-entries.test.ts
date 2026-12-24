/** A folder's own hooks and tool servers start only once the person approved them as they read. */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

import { approveFolder } from '../__fixtures__/approve-folder.js'
import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { readFolderEntries, waitingEntriesMessage } from './folder-entries.js'
import { loadConfig } from './load.js'

const roots: string[] = []
afterEach(() => {
	vi.useRealTimers()
	for (const root of roots.splice(0)) removeTempDir(root)
})

function folder(command = 'echo one') {
	const root = mkdtempSync(join(tmpdir(), 'namzu-folder-entries-'))
	roots.push(root)
	const home = join(root, 'home')
	const cwd = join(root, 'project')
	mkdirSync(home)
	mkdirSync(cwd)
	const write = (hook: string, script = 'tickets.js') =>
		writeFileSync(
			join(cwd, 'namzu.config.json'),
			JSON.stringify({
				hooks: { turn_end: [{ command: hook }] },
				mcpServers: { tickets: { command: 'node', args: [script] } },
			}),
		)
	write(command)
	return { home, cwd, env: {}, write }
}

const hookCommands = (options: ReturnType<typeof folder>) =>
	(loadConfig(options).hooks?.turn_end ?? []).map((entry) =>
		'command' in entry ? entry.command : '?',
	)

it('leaves out what nobody approved, and says so to a run with nobody to ask', () => {
	const options = folder()
	expect(hookCommands(options)).toEqual([])
	expect(loadConfig(options).mcpServers).toBeUndefined()
	const entries = readFolderEntries(options)
	expect(entries.map((entry) => [entry.kind, entry.state])).toEqual([
		['hook', 'waiting'],
		['server', 'waiting'],
	])
	expect(waitingEntriesMessage(entries)).toContain('namzu hooks approve')
})

it('runs what was approved, and asks again about an entry that reads differently since', () => {
	const options = approveFolder(folder())
	expect(hookCommands(options)).toEqual(['echo one'])
	expect(Object.keys(loadConfig(options).mcpServers ?? {})).toEqual(['tickets'])

	options.write('echo two')
	expect(hookCommands(options)).toEqual([])
	// The server reads as it did, so its yes still holds.
	expect(Object.keys(loadConfig(options).mcpServers ?? {})).toEqual(['tickets'])
})

it('asks again about a server that runs something else under the name that was approved', () => {
	const options = approveFolder(folder())
	options.write('echo one', 'other.js')

	expect(loadConfig(options).mcpServers).toBeUndefined()
	expect(readFolderEntries(options).map((entry) => [entry.kind, entry.state])).toEqual([
		['hook', 'approved'],
		['server', 'waiting'],
	])
})

it('takes what a folder already trusted held as approved, once', () => {
	const options = folder()
	// The trust list an earlier version left, read for the first time after the files were written.
	mkdirSync(join(options.home, '.namzu'))
	writeFileSync(
		join(options.home, '.namzu', 'trust.json'),
		JSON.stringify({ version: 1, trusted: [realpathSync(options.cwd)] }),
	)
	vi.useFakeTimers({ toFake: ['Date'] })
	vi.setSystemTime(Date.now() + 60_000)
	expect(hookCommands(options)).toEqual(['echo one'])

	options.write('echo two')
	expect(hookCommands(options)).toEqual([])
})
