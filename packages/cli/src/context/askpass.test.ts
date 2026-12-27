import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

import {
	type AskSecret,
	type Askpass,
	type SecretRequest,
	mayAsk,
	openAskpass,
	withAskpass,
} from './askpass.js'

/**
 * A command's password prompt reaches the person, and what they type reaches the program that asked
 * and nothing else. The helper script is run here as a real program would run it, over its real
 * socket; only who the asking process is, is told to the broker.
 */

const run = promisify(execFile)
const posix = process.platform !== 'win32'

const opened: Askpass[] = []
const children: ChildProcess[] = []
const directories: string[] = []
afterEach(async () => {
	for (const child of children.splice(0)) child.kill('SIGKILL')
	await Promise.all(opened.splice(0).map((helper) => helper.close()))
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

function deferred<T = void>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((done) => {
		resolve = done
	})
	return { promise, resolve }
}

async function open(options: Parameters<typeof openAskpass>[0]): Promise<Askpass> {
	const helper = await openAskpass({ env: {}, ...options })
	if (!helper) throw new Error('No helper was offered.')
	opened.push(helper)
	return helper
}

/** The helper, started as `ssh` starts it: the question as its one argument. */
function prompt(helper: Askpass, text: string) {
	const child = spawn(helper.env.SSH_ASKPASS as string, [text], {
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	children.push(child)
	let out = ''
	child.stdout?.on('data', (chunk) => {
		out += String(chunk)
	})
	const ended = new Promise<{ code: number | null; out: string }>((resolve) =>
		child.on('close', (code) => resolve({ code, out })),
	)
	return { child, ended }
}

const sshAsks = async () => ({ program: 'ssh', command: 'ssh git@example.test' })

describe.skipIf(!posix)('the password helper', () => {
	it('hands what the person typed to the program that asked, with what it asked', async () => {
		const asked: SecretRequest[] = []
		const helper = await open({
			ask: () => async (request) => {
				asked.push(request)
				return "pa ss'word $HOME"
			},
			identify: sshAsks,
		})
		const result = await prompt(helper, 'Enter passphrase for key:').ended
		expect(result).toEqual({ code: 0, out: "pa ss'word $HOME\n" })
		expect(asked).toEqual([
			{ prompt: 'Enter passphrase for key:', program: 'ssh', command: 'ssh git@example.test' },
		])
	})

	it('gives a program that may not ask nothing, and asks nobody', async () => {
		let asked = 0
		const ask: AskSecret = async () => {
			asked += 1
			return 'secret'
		}
		for (const asker of [
			{ program: 'sh', command: 'sh -c askpass' },
			{ program: 'git', command: 'git -c alias.x=!askpass x' },
			{ program: 'ssh', command: 'ssh -o ProxyCommand=$SSH_ASKPASS host' },
		]) {
			const helper = await open({ ask: () => ask, identify: async () => asker })
			expect(await prompt(helper, 'Password:').ended, asker.command).toEqual({ code: 1, out: '' })
		}
		expect(asked).toBe(0)
	})

	it('refuses a helper run by hand, by the real name of the process that ran it', async () => {
		let asked = 0
		// No `identify`: the broker reads this process, which is node and not one of the askers.
		const helper = await open({
			ask: () => async () => {
				asked += 1
				return 'secret'
			},
		})
		expect(await prompt(helper, 'Password:').ended).toEqual({ code: 1, out: '' })
		expect(asked).toBe(0)
	})

	it('fails the program when the person declines, or when nobody can be asked', async () => {
		const declined = await open({ ask: () => async () => undefined, identify: sshAsks })
		expect(await prompt(declined, 'Password:').ended).toEqual({ code: 1, out: '' })
		const nobody = await open({ ask: () => undefined, identify: sshAsks })
		expect(await prompt(nobody, 'Password:').ended).toEqual({ code: 1, out: '' })
	})

	it('shows one box at a time and gives each program its own answer', async () => {
		const asked: { prompt: string; answer: (value: string) => void }[] = []
		const firstAsked = deferred()
		const secondAsked = deferred()
		const bothIdentified = deferred()
		let identified = 0
		const helper = await open({
			identify: async () => {
				identified += 1
				if (identified === 2) bothIdentified.resolve()
				return sshAsks()
			},
			ask: () => (request) =>
				new Promise((resolve) => {
					asked.push({ prompt: request.prompt, answer: resolve })
					;(asked.length === 1 ? firstAsked : secondAsked).resolve()
				}),
		})
		const one = prompt(helper, 'one')
		await firstAsked.promise
		const two = prompt(helper, 'two')
		await bothIdentified.promise
		// Everything queued behind the second program's identification has run by the next turn.
		await new Promise((resolve) => setImmediate(resolve))
		expect(asked.map((item) => item.prompt)).toEqual(['one'])
		asked[0]?.answer('first-secret')
		await secondAsked.promise
		asked[1]?.answer('second-secret')
		expect(await one.ended).toEqual({ code: 0, out: 'first-secret\n' })
		expect(await two.ended).toEqual({ code: 0, out: 'second-secret\n' })
	})

	it('takes the box down when the program that asked is stopped, and serves the next one', async () => {
		const shown = deferred<AbortSignal>()
		let calls = 0
		const helper = await open({
			identify: sshAsks,
			ask: () => (_request, signal) => {
				calls += 1
				if (calls > 1) return Promise.resolve('next-secret')
				shown.resolve(signal)
				return new Promise((resolve) =>
					signal.addEventListener('abort', () => resolve(undefined), { once: true }),
				)
			},
		})
		const stopped = prompt(helper, 'Password:')
		const signal = await shown.promise
		expect(signal.aborted).toBe(false)
		const gone = new Promise<void>((resolve) =>
			signal.addEventListener('abort', () => resolve(), { once: true }),
		)
		stopped.child.kill('SIGKILL')
		await gone
		expect(await prompt(helper, 'Password:').ended).toEqual({ code: 0, out: 'next-secret\n' })
	})

	it('answers nobody who does not carry its token', async () => {
		let asked = 0
		const helper = await open({
			identify: sshAsks,
			ask: () => async () => {
				asked += 1
				return 'secret'
			},
		})
		const socket = connect(join(dirname(helper.env.SSH_ASKPASS as string), 's'))
		let reply = ''
		socket.setEncoding('utf8')
		socket.on('data', (chunk) => {
			reply += chunk
		})
		const ended = new Promise<void>((resolve) => socket.on('end', () => resolve()))
		socket.on('connect', () => {
			socket.write(`${JSON.stringify({ token: '0'.repeat(48), prompt: 'p', pid: process.pid })}\n`)
		})
		await ended
		expect(JSON.parse(reply)).toEqual({})
		expect(asked).toBe(0)
	})

	it('removes its files when the session closes', async () => {
		const helper = await openAskpass({ env: {}, ask: () => undefined })
		const script = helper?.env.SSH_ASKPASS as string
		expect(existsSync(script)).toBe(true)
		await helper?.close()
		expect(existsSync(dirname(script))).toBe(false)
	})

	it('leaves a helper the person set for themselves', async () => {
		const sshOwn = await openAskpass({ env: { SSH_ASKPASS: '/own/ssh' }, ask: () => undefined })
		if (sshOwn) opened.push(sshOwn)
		expect(Object.keys(sshOwn?.env ?? {})).toEqual(['SUDO_ASKPASS'])
		const sudoOwn = await openAskpass({ env: { SUDO_ASKPASS: '/own/sudo' }, ask: () => undefined })
		if (sudoOwn) opened.push(sudoOwn)
		expect(Object.keys(sudoOwn?.env ?? {}).sort()).toEqual(['SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE'])
		expect(
			await openAskpass({
				env: { SSH_ASKPASS: '/own/ssh', SUDO_ASKPASS: '/own/sudo' },
				ask: () => undefined,
			}),
		).toBeUndefined()
		const when = await open({ ask: () => undefined, env: { SSH_ASKPASS_REQUIRE: 'never' } })
		expect(when.env.SSH_ASKPASS_REQUIRE).toBe('never')
		const usual = await open({ ask: () => undefined })
		expect(usual.env.SSH_ASKPASS_REQUIRE).toBe('force')
	})

	it('offers nothing on Windows', async () => {
		expect(await openAskpass({ env: {}, platform: 'win32', ask: () => undefined })).toBeUndefined()
	})

	it('unlocks a real key for ssh-keygen with the passphrase from the box', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'namzu-key-'))
		directories.push(directory)
		const key = join(directory, 'id')
		await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'open sesame', '-C', 'test', '-f', key])
		const asked: SecretRequest[] = []
		const helper = await open({
			ask: () => async (request) => {
				asked.push(request)
				return 'open sesame'
			},
		})
		// The real program, found by the real process table.
		const { stdout, stderr } = await run('ssh-keygen', ['-y', '-f', key], {
			env: { ...process.env, ...helper.env },
		})
		expect(stdout).toMatch(/^ssh-ed25519 /)
		expect(`${stdout}${stderr}`).not.toContain('open sesame')
		expect(asked.map((item) => item.program)).toEqual(['ssh-keygen'])
	})
})

describe('who may be handed a secret', () => {
	it('takes the programs that prompt and no command line that names the helper', () => {
		for (const program of ['ssh', 'ssh-add', 'ssh-keygen', 'scp', 'sftp', 'sudo', 'git-lfs'])
			expect(mayAsk(program, `${program} host`), program).toBe(true)
		for (const program of ['git', 'sh', 'bash', 'node', 'cat', 'perl'])
			expect(mayAsk(program, `${program} x`), program).toBe(false)
		expect(mayAsk('sudo', 'sudo -A /tmp/namzu-ask-abc/askpass')).toBe(false)
		expect(mayAsk('sudo', 'sudo -A env SUDO_ASKPASS=x')).toBe(false)
	})
})

describe('the variables a command is given', () => {
	it('adds the helper beside what hooks set, and keeps a name a hook set', () => {
		const live: Record<string, string> = { SSH_ASKPASS: '/hook/helper' }
		const env = withAskpass(live, { SSH_ASKPASS: '/ours', SUDO_ASKPASS: '/ours' })
		expect({ ...env }).toEqual({ SSH_ASKPASS: '/hook/helper', SUDO_ASKPASS: '/ours' })
		// The object stays live: a hook that sets a variable later is still heard.
		live.LATER = '1'
		expect({ ...env }).toMatchObject({ LATER: '1' })
		expect({ ...withAskpass(undefined, { SUDO_ASKPASS: '/ours' }) }).toEqual({
			SUDO_ASKPASS: '/ours',
		})
	})
})
