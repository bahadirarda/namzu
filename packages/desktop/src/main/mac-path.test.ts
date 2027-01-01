import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planToolchain, toolchainLayout } from './bundled-toolchain.js'
import { adoptMacPath } from './mac-path.js'

const layout = toolchainLayout('/Applications/Namzu.app/Contents/Resources')
const FINDER = '/usr/bin:/bin:/usr/sbin:/sbin'
const TOOLS = '/Library/Developer/CommandLineTools/usr/bin/git'
let folder: string
let file: string
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'namzu-mac-path-'))
	file = join(folder, 'login-path.txt')
})
afterEach(() => {
	vi.useRealTimers()
	rmSync(folder, { recursive: true, force: true })
})

const adopt = async (login: string | undefined, present: string[] = [TOOLS]) => {
	const env: NodeJS.ProcessEnv = { PATH: FINDER }
	const { ready, settled } = adoptMacPath({
		env,
		gitGuard: layout.gitGuard,
		file,
		readLogin: async () => login,
		exists: (path) => present.includes(path),
	})
	await ready
	await settled
	return env
}

/** One start of the app whose login shell answers when the test says so. */
const start = (more: NodeJS.ProcessEnv = {}) => {
	const env: NodeJS.ProcessEnv = { PATH: FINDER, ...more }
	let answer: (login: string | undefined) => void = () => {}
	const asked: (string | undefined)[] = []
	const path = adoptMacPath({
		env,
		gitGuard: layout.gitGuard,
		file,
		readLogin: (shell) => {
			asked.push(shell.PATH)
			return new Promise((resolve) => {
				answer = resolve
			})
		},
		exists: (path) => path === TOOLS,
	})
	return { env, asked, ...path, answer: (login: string | undefined) => answer(login) }
}
const kept = () => readFileSync(file, 'utf8')

// The Mac's folders are joined with a colon, which is no separator on Windows.
describe.skipIf(process.platform === 'win32')('the PATH of an installed app on a Mac', () => {
	it('has the login shell’s folders first, so the person’s own Node is the one that runs', async () => {
		const env = await adopt('/Users/a/.nvm/bin:/opt/homebrew/bin:/usr/bin:/bin:relative/bin')
		expect(env.PATH).toBe('/Users/a/.nvm/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin')
		const plan = planToolchain({
			platform: 'darwin',
			layout,
			env,
			alwaysBundledNode: false,
			isFile: (path) => path === '/opt/homebrew/bin/node',
			versionOf: () => 'v18.20.0',
		})
		expect(plan).toMatchObject({ node: 'system', prepend: [], append: [layout.bin] })
	})

	it('stays as it was when the login shell gives nothing', async () => {
		expect((await adopt(undefined)).PATH).toBe(FINDER)
	})

	it('has the app’s git before Apple’s placeholder while the developer tools are missing', async () => {
		const env = await adopt('/opt/homebrew/bin:/usr/bin:/bin', [])
		expect(env.PATH).toBe(`/opt/homebrew/bin:${layout.gitGuard}:/usr/bin:/bin:/usr/sbin:/sbin`)
		const plan = (...git: string[]) =>
			planToolchain({
				platform: 'darwin',
				layout,
				env,
				alwaysBundledNode: false,
				isFile: (path) => [`${layout.gitGuard}/git`, '/usr/bin/git', ...git].includes(path),
			}).git
		expect(plan()).toBe('missing')
		expect(plan('/opt/homebrew/bin/git')).toBe('system')
	})

	it('is guarded before the login shell has answered', () => {
		const env: NodeJS.ProcessEnv = { PATH: FINDER }
		adoptMacPath({
			env,
			gitGuard: layout.gitGuard,
			file,
			readLogin: () => new Promise(() => {}),
			exists: () => false,
		})
		expect(env.PATH).toBe(`${layout.gitGuard}:${FINDER}`)
	})

	it('waits for the shell at the first start only, and keeps the PATH for the person alone', async () => {
		vi.useFakeTimers()
		const first = start()
		let ready = false
		void first.ready.then(() => {
			ready = true
		})
		await vi.advanceTimersByTimeAsync(2_999)
		expect(ready).toBe(false)
		first.answer(`/old/node:${layout.gitGuard}:/usr/bin:relative`)
		await first.ready
		expect(first.env.PATH).toBe(`/old/node:${FINDER}`)
		await first.settled
		expect(kept()).toBe('/old/node:/usr/bin')
		expect(statSync(file).mode & 0o777).toBe(0o600)
		expect(readdirSync(folder)).toEqual(['login-path.txt'])

		// This shell never answers, and the engine starts all the same.
		const second = start()
		expect(second.env.PATH).toBe(`/old/node:${FINDER}`)
		await second.ready
	})

	it('gives a changed answer to the engines started after it, and keeps it', async () => {
		writeFileSync(file, '/old/node:/usr/bin')
		const { env, asked, ready, settled, answer } = start()
		await ready
		expect(env.PATH).toBe(`/old/node:${FINDER}`)
		// The kept folders are not told to the shell, or one that is gone would come back in its answer.
		expect(asked).toEqual([FINDER])
		answer('/new/node:/usr/bin')
		await settled
		expect(env.PATH).toBe(`/new/node:${FINDER}`)
		expect(kept()).toBe('/new/node:/usr/bin')
	})

	it.each([undefined, '', 'relative:also/relative'])(
		'keeps what it knows when the shell answers %j',
		async (nothing) => {
			writeFileSync(file, '/old/node:/usr/bin')
			const { env, settled, answer } = start()
			answer(nothing)
			await settled
			expect(env.PATH).toBe(`/old/node:${FINDER}`)
			expect(kept()).toBe('/old/node:/usr/bin')
		},
	)

	it('takes an answer that came after the wait for the next engine and the next start', async () => {
		vi.useFakeTimers()
		// A file that names no folder is as good as none.
		writeFileSync(file, '{"broken":')
		const slow = start()
		await vi.advanceTimersByTimeAsync(3_000)
		await slow.ready
		expect(slow.env.PATH).toBe(FINDER)
		slow.answer('/slow/node:/usr/bin')
		await slow.settled
		expect(slow.env.PATH).toBe(`/slow/node:${FINDER}`)
		expect(kept()).toBe('/slow/node:/usr/bin')
	})

	it('uses nothing it kept once the person turned the login PATH off', () => {
		writeFileSync(file, '/old/node:/usr/bin')
		expect(start({ NAMZU_DISABLE_LOGIN_PATH: '1' }).env.PATH).toBe(FINDER)
	})
})
