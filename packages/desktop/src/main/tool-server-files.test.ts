import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
	NO_LOG_YET,
	revealToolServerConfig,
	revealToolServerLog,
	toolServerLogDir,
	toolServerLogFileName,
} from './tool-server-files.js'

const home = () => mkdtemp(join(tmpdir(), 'namzu-tool-server-files-'))
const host = (open = '') => ({
	openPath: vi.fn<(path: string) => Promise<string>>(async () => open),
	showItemInFolder: vi.fn<(path: string) => void>(),
})

describe('the log name guard', () => {
	it.each(['notes', 'a.b-c_d', 'A1', 'x'.repeat(64)])('accepts %s', (name) => {
		expect(toolServerLogFileName(name)).toBe(`${name}.log`)
	})
	it.each([
		'../x',
		'..',
		'.hidden',
		'a/b',
		'a\\b',
		'/etc/passwd',
		'C:\\x',
		'',
		'a..b',
		'ünicode',
		'x'.repeat(65),
		'a b',
		'a\0b',
		undefined,
		7,
	])('refuses %j', (name) => {
		expect(toolServerLogFileName(name)).toBeUndefined()
	})
})

describe('View logs', () => {
	it('opens the one file under the log folder', async () => {
		const dir = await home()
		await mkdir(toolServerLogDir(dir), { recursive: true })
		const file = join(toolServerLogDir(dir), 'notes.log')
		await writeFile(file, 'x')
		const h = host()
		await revealToolServerLog(h, dir, 'notes')
		expect(h.openPath).toHaveBeenCalledWith(file)
	})
	it('says so when no log has been written yet', async () => {
		const h = host()
		await expect(revealToolServerLog(h, await home(), 'notes')).rejects.toThrow(NO_LOG_YET)
		expect(h.openPath).not.toHaveBeenCalled()
	})
	it('never opens a path outside the folder', async () => {
		const dir = await home()
		const h = host()
		for (const name of ['../config', '/etc/hosts', '..']) {
			await expect(revealToolServerLog(h, dir, name)).rejects.toThrow('has no log')
		}
		expect(h.openPath).not.toHaveBeenCalled()
	})
	it('does not follow a link planted as a log', async () => {
		const dir = await home()
		await mkdir(toolServerLogDir(dir), { recursive: true })
		const target = join(dir, 'secret.txt')
		await writeFile(target, 's')
		await symlink(target, join(toolServerLogDir(dir), 'sneaky.log'))
		const h = host()
		await expect(revealToolServerLog(h, dir, 'sneaky')).rejects.toThrow(NO_LOG_YET)
		expect(h.openPath).not.toHaveBeenCalled()
	})
	it('reports a file the system could not open', async () => {
		const dir = await home()
		await mkdir(toolServerLogDir(dir), { recursive: true })
		await writeFile(join(toolServerLogDir(dir), 'notes.log'), 'x')
		await expect(revealToolServerLog(host('no app'), dir, 'notes')).rejects.toThrow(
			'could not be opened',
		)
	})
})

describe('Edit config', () => {
	it('creates the file once and shows it', async () => {
		const dir = await home()
		const h = host()
		const file = await revealToolServerConfig(h, dir)
		expect(h.showItemInFolder).toHaveBeenCalledWith(file)
		expect(await readFile(file, 'utf8')).toContain('mcpServers')
	})
	it('leaves an existing file exactly as it is', async () => {
		const dir = await home()
		await writeFile(join(dir, 'config.yaml'), 'mcpServers:\n  a:\n    command: x\n')
		const h = host()
		const file = await revealToolServerConfig(h, dir)
		expect(await readFile(file, 'utf8')).toBe('mcpServers:\n  a:\n    command: x\n')
		expect(h.showItemInFolder).toHaveBeenCalledTimes(1)
	})
})
