import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	LaunchFileError,
	addLaunchEntry,
	commandLine,
	mayUseAnotherPort,
	pageAddress,
	parseLaunchFile,
	readLaunchFile,
	withPort,
} from './launch-file.js'

const dirs: string[] = []
afterEach(() => {
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

async function project(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), 'namzu-launch-'))
	dirs.push(root)
	return root
}

const file = (configurations: unknown[], more = {}) =>
	JSON.stringify({ version: '0.0.1', ...more, configurations })

describe('the launch file', () => {
	it('is read with its comments, and a project without one has none', async () => {
		const root = await project()
		expect(await readLaunchFile(root)).toBeUndefined()
		const parsed = await parseLaunchFile(
			`{
	// the site
	"autoVerify": false,
	"configurations": [
		{ "name": "web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": 4000 }, /* one */
	],
}`,
			root,
		)
		expect(parsed.autoVerify).toBe(false)
		expect(parsed.skipped).toEqual([])
		expect(parsed.entries).toEqual([
			{ name: 'web', argv: ['npm', 'run', 'dev'], port: 4000, cwd: root, env: {} },
		])
	})

	it('runs `program` with node and takes the port from the entry, the address or the arguments', async () => {
		const root = await project()
		const { entries } = await parseLaunchFile(
			file([
				{ name: 'a', program: 'server.js', runtimeArgs: ['--inspect'], args: ['--port', '4100'] },
				{ name: 'b', runtimeExecutable: 'x', url: 'http://localhost:4200' },
				{ name: 'c', runtimeExecutable: 'x', env: { PORT: '4300' } },
				{ name: 'd', runtimeExecutable: 'x' },
				{ name: 'e', url: 'https://example.test/app' },
			]),
			root,
		)
		expect(entries.map((entry) => [entry.name, entry.argv, entry.port])).toEqual([
			['a', ['node', '--inspect', 'server.js', '--port', '4100'], 4100],
			['b', ['x'], 4200],
			['c', ['x'], 4300],
			['d', ['x'], 3000],
			['e', [], 443],
		])
	})

	it('leaves a wrong entry out with its reason and keeps the others', async () => {
		const root = await project()
		const outside = await project()
		await mkdir(join(root, 'web'))
		await symlink(outside, join(root, 'linked'))
		const { entries, skipped } = await parseLaunchFile(
			file([
				{ name: 'good', program: 'a.js', cwd: '${workspaceFolder}/web' },
				{ name: 'good', program: 'b.js' },
				{ program: 'c.js' },
				{ name: 'up', program: 'a.js', cwd: '..' },
				{ name: 'link', program: 'a.js', cwd: 'linked' },
				{ name: 'gone', program: 'a.js', cwd: 'nowhere' },
				{ name: 'port', program: 'a.js', port: 70000 },
				{ name: 'env', program: 'a.js', env: { 'A B': 'c' } },
				{ name: 'lines', runtimeExecutable: 'x\ny' },
				{ name: 'user', url: 'http://me:secret@localhost:3000' },
				{ name: 'path', url: 'http://localhost:3000/admin' },
				{ name: 'other', url: 'http://localhost:3001', port: 3000 },
				{ name: 'ftp', url: 'ftp://localhost' },
				{ name: 'empty' },
			]),
			root,
		)
		expect(entries.map((entry) => [entry.name, entry.cwd])).toEqual([['good', join(root, 'web')]])
		expect(Object.fromEntries(skipped.map((entry) => [entry.name, entry.reason]))).toEqual({
			good: 'another entry has this name',
			'entry 3': 'it has no "name"',
			up: '"cwd" is outside the project',
			link: '"cwd" is outside the project',
			gone: 'its "cwd" folder does not exist',
			port: '"port" must be a number from 1 to 65535',
			env: '"A B" is not a variable name',
			lines: '"runtimeExecutable" must be a line of text',
			user: '"url" must not hold a user name or password',
			path: 'a local "url" names only the host and port',
			other: '"url" and "port" name different ports',
			ftp: '"url" must be an http or https address',
			empty: 'it names no command and no address',
		})
	})

	it('says what is wrong with a file that cannot be read at all', async () => {
		const root = await project()
		await expect(parseLaunchFile('{', root)).rejects.toThrow(LaunchFileError)
		await expect(parseLaunchFile('[]', root)).rejects.toThrow('no "configurations" list')
	})

	it('is one shell line: PORT first, the variables, then the quoted program, after its folder', async () => {
		const root = await project()
		await mkdir(join(root, 'app one'))
		const { entries } = await parseLaunchFile(
			file([
				{
					name: 'web',
					runtimeExecutable: 'npm',
					runtimeArgs: ['run', 'dev', '--', '--port', '3000'],
					env: { TITLE: "it's $here", PORT: '1' },
				},
				{ name: 'sub', program: 'server.js', args: ['a;b'], cwd: 'app one', port: 3000 },
			]),
			root,
		)
		const [web, sub] = entries
		if (!web || !sub) throw new Error('both entries are usable')
		expect(commandLine(web, 3005, 'sh', root)).toBe(
			`PORT=3005 FORCE_COLOR=1 TITLE='it'\\''s $here' npm run dev -- --port 3005`,
		)
		expect(commandLine(sub, 3000, 'sh', root)).toBe(
			`cd -- '${join(root, 'app one')}' && PORT=3000 FORCE_COLOR=1 node server.js 'a;b'`,
		)
		expect(commandLine(sub, 3000, 'cmd', root)).toBe(
			`cd /d "${join(root, 'app one')}"&& set "PORT=3000"&& set "FORCE_COLOR=1"&& node server.js "a;b"`,
		)
		expect(() => commandLine(web, 3000, 'cmd', root)).not.toThrow()
		// An entry that says how it wants its colours is taken at its word.
		for (const wish of [{ NO_COLOR: '1' }, { FORCE_COLOR: '0' }] as Record<string, string>[])
			expect(commandLine({ ...web, env: wish }, 3000, 'sh', root)).not.toContain('FORCE_COLOR=1')
		expect(() => commandLine({ ...web, env: { A: '%PATH%' } }, 3000, 'cmd', root)).toThrow(
			LaunchFileError,
		)
	})

	it('keeps a server where it is when the new port would not reach it', async () => {
		const root = await project()
		await writeFile(
			join(root, 'package.json'),
			JSON.stringify({
				scripts: {
					dev: 'vite',
					fixed: 'next dev -p 4000',
					env: 'PORT=4000 node a.js',
					url: 'serve -l tcp://127.0.0.1:4000',
					start: 'node a.js --port $PORT',
					types: 'tsc -p tsconfig.json',
					fallback: 'next dev -p ${PORT:-3000}',
					build: 'npm install && bun --hot server.ts',
					bare: 'serve -l 3000',
					chain: 'npm run fixed',
					both: 'cross-env NODE_ENV=development concurrently "npm:dev" "npm:types"',
					workspace: 'pnpm --filter site dev',
					later: 'tsc && yarn start',
				},
			}),
		)
		type More = { autoPort?: boolean; env?: Record<string, string> }
		const entry = (argv: string[], more: More = {}) => ({
			name: 'w',
			argv,
			port: 3000,
			cwd: root,
			env: {},
			...more,
		})
		const moves = async (argv: string[], more?: More) => mayUseAnotherPort(entry(argv, more))

		for (const argv of [
			['npm', 'run', 'dev'],
			['npm', 'start'],
			['yarn', 'types'],
			['/usr/local/bin/pnpm', 'dev'],
			['pnpm', 'run', 'fallback'],
			['npm', 'run', 'build'],
			['node', 'server.js'],
			['node', 'server.js', '--port', '3000'],
			['node', 'server.js', '--port=3000', '--heap=30000'],
			['npm', 'run', 'fixed', '--', '--port', '3000'],
		])
			expect(await moves(argv), argv.join(' ')).toBe(true)
		for (const argv of [
			// A script with a port of its own, or one that cannot be read.
			['npm', 'run', 'fixed'],
			['bun', 'run', 'env'],
			['pnpm', 'url'],
			['yarn', 'missing'],
			['yarn', 'bare'],
			// A script that only runs another one.
			['npm', 'run', 'chain'],
			['npm', 'run', 'both'],
			['npm', 'run', 'workspace'],
			['npm', 'run', 'later'],
			// An option before the script changes which one runs.
			['npm', '--prefix', 'web', 'run', 'dev'],
			['pnpm', '--filter', 'web', 'dev'],
			['pnpm', '-C', 'web', 'dev'],
			['yarn', '-w', 'dev'],
			// The port written where it is not rewritten.
			['python3', '-m', 'http.server', '3000'],
			['php', '-S', 'localhost:3000'],
			['python', 'manage.py', 'runserver', '127.0.0.1:3000'],
			['npx', 'serve', '-l', '3000'],
			['sh', '-c', 'next dev -p 3001'],
			['sh', '-c', 'npm run dev'],
			['node', 'server.js', '--port', '3000', 'http://localhost:3000'],
		])
			expect(await moves(argv), argv.join(' ')).toBe(false)
		expect(await moves(['flask', 'run'], { env: { FLASK_RUN_PORT: '3000' } })).toBe(false)
		expect(await moves(['flask', 'run'], { env: { PORT: '3000', DEBUG: '1' } })).toBe(true)
		expect(await moves(['npm', 'run', 'fixed'], { autoPort: true })).toBe(true)
		expect(await moves(['node', 'server.js'], { autoPort: false })).toBe(false)
		expect(
			await mayUseAnotherPort({ ...entry(['npm', 'run', 'dev']), cwd: join(root, 'nowhere') }),
		).toBe(false)
	})

	it('moves every port flag, and a local address, to the port really used', () => {
		expect(withPort(['x', '--port=1', '-p', '2', '-p', 'file.json', '9'], 7)).toEqual([
			'x',
			'--port=7',
			'-p',
			'7',
			'-p',
			'file.json',
			'9',
		])
		const entry = { name: 'w', argv: ['x'], port: 3000, cwd: '/p', env: {} }
		expect(pageAddress(entry, 3001)).toBe('http://localhost:3001')
		expect(pageAddress({ ...entry, url: 'http://127.0.0.1:3000' }, 3001)).toBe(
			'http://127.0.0.1:3001/',
		)
		expect(pageAddress({ ...entry, url: 'https://example.test' }, 3001)).toBe(
			'https://example.test',
		)
	})
})

describe('adding an entry to the launch file', () => {
	const entry = { name: 'dev', argv: ['pnpm', 'run', 'dev'], port: 5173 }
	const read = async (root: string) => readFile(join(root, '.namzu', 'launch.json'), 'utf8')
	const made = async (text?: string) => {
		const root = await project()
		await mkdir(join(root, '.namzu'))
		if (text !== undefined) await writeFile(join(root, '.namzu', 'launch.json'), text)
		return root
	}

	it('makes the file where there is none', async () => {
		const root = await project()
		expect(await addLaunchEntry(root, entry)).toBeUndefined()
		expect((await readLaunchFile(root))?.entries).toEqual([
			{
				name: 'dev',
				argv: ['pnpm', 'run', 'dev'],
				port: 5173,
				cwd: root,
				env: {},
			},
		])
	})

	it('adds after the last entry and keeps every comment where it was', async () => {
		for (const [before, comma] of [
			['{ "name": "api", "program": "api.js" } // the api', ','],
			['{ "name": "api", "program": "api.js" }, // the api', ''],
		] as const) {
			const root = await made(`{
	// how this project is run
	"configurations": [
		${before}
	],
	"autoVerify": false /* by choice */
}
`)
			expect(await addLaunchEntry(root, entry)).toBeUndefined()
			const text = await read(root)
			expect(text).toContain('// how this project is run')
			expect(text).toContain(`{ "name": "api", "program": "api.js" }${comma || ','} // the api\n`)
			expect(text).toContain('"autoVerify": false /* by choice */')
			expect((await readLaunchFile(root))?.entries.map((each) => each.name)).toEqual(['api', 'dev'])
		}
		const empty = await made('{ "configurations": [] }')
		expect(await addLaunchEntry(empty, entry)).toBeUndefined()
		expect((await readLaunchFile(empty))?.entries.map((each) => each.name)).toEqual(['dev'])
	})

	it('writes no second entry of a name, whatever its letters’ case', async () => {
		const text = '{ "configurations": [ { "name": "Dev", "program": "a.js" } ] }'
		const root = await made(text)
		expect(await addLaunchEntry(root, entry)).toBe('name-exists')
		expect(await read(root)).toBe(text)
	})

	it('leaves a file it cannot change without rewriting it', async () => {
		for (const text of ['not json', '{ "configurations": {} }', '[]']) {
			const root = await made(text)
			expect(await addLaunchEntry(root, entry)).toBe('refused')
			expect(await read(root)).toBe(text)
		}
	})

	it.skipIf(process.platform === 'win32')(
		'follows no link, for the file or for its folder',
		async () => {
			const outside = await project()
			await writeFile(join(outside, 'launch.json'), '{ "configurations": [] }')
			const linkedFile = await made()
			await symlink(join(outside, 'launch.json'), join(linkedFile, '.namzu', 'launch.json'))
			expect(await addLaunchEntry(linkedFile, entry)).toBe('refused')
			const linkedFolder = await project()
			await symlink(outside, join(linkedFolder, '.namzu'))
			expect(await addLaunchEntry(linkedFolder, entry)).toBe('refused')
			expect(await readFile(join(outside, 'launch.json'), 'utf8')).toBe('{ "configurations": [] }')
		},
	)
})
