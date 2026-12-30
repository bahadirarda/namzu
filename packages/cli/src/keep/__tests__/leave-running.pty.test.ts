/**
 * The whole way of leaving a conversation running, with the built command on real pseudo-terminals
 * and a scripted model: started with `--bg`, seen waiting, attached and answered, left, come back to
 * in a smaller terminal, opened by `--resume`, ended for being idle and resumed. Every step waits
 * for what the program writes (its screen or its record), never for a time.
 */
import { execFile } from 'node:child_process'
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	watch,
	writeFileSync,
} from 'node:fs'
import { type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, onTestFailed, vi } from 'vitest'

import { type TerminalEvent, TerminalManager } from '../../terminal/manager.js'
import { loadHostPty } from '../../terminal/pty.js'
import { APPROVAL_SETTLE_MS } from '../../tui/consent-timing.js'
import { stopKept } from '../client.js'
import { listKept } from '../list.js'
import { type KeptRecord, listKeptRecords, removeKeptRecord } from '../records.js'
import { keep } from '../start.js'

// Each step starts or drives the whole built program; the limit only catches a hang.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const DIST = join(here, '..', '..', '..', 'dist')
const MODEL = 'kept-model-1'
const FIRST = 'FIRST-REPLY-OK'
const AFTER = 'TOOL-REPLY-OK'
let binding = process.platform !== 'win32'
try {
	await loadHostPty()
} catch {
	binding = false
}

const cleanups: (() => Promise<unknown> | unknown)[] = []
/** The bodies of every request the scripted model got. */
const requests: string[] = []
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A model that replies, or asks to run one shell command when the message says so. */
async function model(): Promise<string> {
	const server: Server = createServer((request, response) => {
		let body = ''
		request.setEncoding('utf8')
		request.on('data', (chunk) => {
			body += chunk
		})
		request.on('end', () => {
			if (!request.url?.endsWith('/chat/completions')) {
				response.setHeader('content-type', 'application/json')
				response.end(
					request.url?.endsWith('/models')
						? JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })
						: '{}',
				)
				return
			}
			requests.push(body)
			const asked = JSON.parse(body) as {
				messages: { role: string; content?: unknown }[]
				tools?: { function: { name: string } }[]
			}
			const last = asked.messages.at(-1)
			const wantsTool =
				asked.messages.every((message) => message.role !== 'tool') &&
				asked.messages.some(
					(message) =>
						message.role === 'user' && JSON.stringify(message.content).includes('RUN-TOOL'),
				) &&
				asked.tools?.some((tool) => tool.function.name === 'bash')
			response.writeHead(200, { 'content-type': 'text/event-stream' })
			const chunk = (delta: object, finish: string | null, usage?: object) =>
				`data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: MODEL, choices: usage ? [] : [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`
			if (wantsTool) {
				response.write(
					chunk(
						{
							role: 'assistant',
							tool_calls: [
								{
									index: 0,
									id: 'call_1',
									type: 'function',
									function: {
										name: 'bash',
										arguments: JSON.stringify({ command: 'touch made-by-the-tool.txt' }),
									},
								},
							],
						},
						null,
					),
				)
				response.write(chunk({}, 'tool_calls'))
			} else {
				response.write(
					chunk({ role: 'assistant', content: last?.role === 'tool' ? AFTER : FIRST }, null),
				)
				response.write(chunk({}, 'stop'))
			}
			response.write(chunk({}, null, { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 }))
			response.end('data: [DONE]\n\n')
		})
	})
	cleanups.push(() => {
		server.closeAllConnections()
		return new Promise((done) => server.close(done))
	})
	await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function world() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'nz-keep-')))
	const home = join(root, 'home')
	const project = join(root, 'project')
	mkdirSync(join(home, 'running'), { recursive: true, mode: 0o700 })
	mkdirSync(project)
	cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
	writeFileSync(join(home, 'trust.json'), JSON.stringify({ version: 1, trusted: [project] }))
	writeFileSync(
		join(home, 'preferences.json'),
		JSON.stringify({
			version: 3,
			providers: [{ id: 'openai', model: MODEL }],
			subagents: { active: [] },
		}),
	)
	writeFileSync(
		join(home, 'config.yaml'),
		'tui:\n  notifications: false\n  sound: false\nnetwork:\n  enabled: false\n',
	)
	const entry = join(root, 'entry.mjs')
	writeFileSync(
		entry,
		`const real = globalThis.fetch
globalThis.fetch = (input, init) => {
	const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
	if (url.hostname === 'api.openai.com') {
		const next = new URL(process.env.TEST_MODEL_URL)
		next.pathname = url.pathname
		return real(next, init)
	}
	if (url.hostname === '127.0.0.1') return real(input, init)
	return Promise.reject(new Error('blocked: ' + url.host))
}
await import(${JSON.stringify(`file://${join(DIST, 'bin.js')}`)})
`,
	)
	const env: Record<string, string> = {
		PATH: process.env.PATH ?? '/usr/bin:/bin',
		TERM: 'xterm-256color',
		NAMZU_FULLSCREEN: '0',
		NAMZU_HOME: home,
		HOME: root,
		OPENAI_API_KEY: 'not-a-secret',
		TEST_MODEL_URL: await model(),
		NAMZU_MODEL_CATALOGUE_REFRESH: '0',
		NAMZU_UPDATE_CHECK: '0',
		NAMZU_AUTO_UPDATE: '0',
	}
	// Whatever is still held when a test ends is stopped, over its own socket.
	cleanups.push(async () => {
		for (const record of listKeptRecords(home)) {
			if (record.state !== 'done' && record.state !== 'failed') await stopKept(record)
			removeKeptRecord(home, record.id)
		}
	})

	onTestFailed(async () => {
		for (const record of listKeptRecords(home)) {
			const out = await run(process.execPath, [entry, 'logs', record.id], {
				cwd: project,
				env,
			}).catch((error) => ({ stdout: String(error) }))
			console.error(`logs of ${record.id}:\n${out.stdout}`)
		}
	})
	const namzu = async (...args: string[]) => {
		const out = await run(process.execPath, [entry, ...args], { cwd: project, env })
		return out
	}

	/** Waits until the records say what is asked, woken by the folder changing. */
	const records = async (found: (all: KeptRecord[]) => boolean): Promise<KeptRecord[]> => {
		let wake: () => void = () => {}
		let changed = false
		const watcher = watch(join(home, 'running'), () => {
			changed = true
			wake()
		})
		onTestFailed(() => {
			console.error('records', JSON.stringify(listKeptRecords(home).map(({ token: _, ...r }) => r)))
		})
		try {
			for (;;) {
				changed = false
				const all = listKeptRecords(home)
				if (found(all)) return all
				if (!changed)
					await new Promise<void>((resolve) => {
						wake = resolve
					})
			}
		} finally {
			watcher.close()
		}
	}

	/** A terminal of the test's own, running the command. */
	const terminal = async (args: string[], cols: number, rows: number) => {
		const waiting: (() => void)[] = []
		let exited: number | undefined
		let printed = ''
		const manager = new TerminalManager({
			loadPty: () => loadHostPty(),
			emit: (event: TerminalEvent) => {
				if (event.type === 'exit') exited = event.params.exitCode
				else printed += event.params.data
				for (const wake of waiting.splice(0)) wake()
			},
			cwd: project,
		})
		cleanups.push(() => manager.closeAll())
		const info = await manager.create({
			command: process.execPath,
			args: [entry, ...args],
			env: { ...env, ANTHROPIC_API_KEY: null, GEMINI_API_KEY: null, OPENROUTER_API_KEY: null },
			cols,
			rows,
		})
		manager.attach({ terminalId: info.id, viewerId: 'test', writer: true, force: false })
		let last: string[] = []
		onTestFailed(() => {
			console.error(`last screen of \`${args.join(' ')}\`:\n${last.join('\n')}`)
		})
		const until = async <T>(done: () => T | undefined | false): Promise<T> => {
			for (;;) {
				await manager.screenSettled(info.id)
				last = manager.screenLines(info.id).map((line) => line.trimEnd())
				const result = done()
				if (result !== undefined && result !== false) return result
				await new Promise<void>((resume) => waiting.push(resume))
			}
		}
		return {
			/** The attached conversation has been printed whole; keys are taken from here on. */
			drawn: () => until(() => printed.includes('namzu-reprint;end')),
			printed: () => printed,
			shows: (done: (lines: string[], text: string) => boolean) =>
				until(() => done(last, last.join('\n')) && last),
			exited: () => exited !== undefined,
			ended: () => until(() => exited !== undefined && { code: exited, screen: last.join('\n') }),
			type: (data: string) => manager.write({ terminalId: info.id, viewerId: 'test', data }),
		}
	}

	return { home, project, entry, env, namzu, records, terminal }
}

/** The session is up and takes a message: its box and footer are drawn. */
const boxUp = (_lines: string[], text: string): boolean =>
	text.includes('❯') && text.includes('shift+tab')

describe.skipIf(!binding)('leaving a conversation running', () => {
	it('runs a --bg task, shows its output and stops it', async () => {
		const { namzu, records, home } = await world()
		const started = await namzu('--bg', 'say something')
		const id = /Backgrounded · ([0-9a-f]{8})/u.exec(started.stdout)?.[1] as string
		expect(id).toBeDefined()
		expect(started.stdout).toContain(`namzu attach ${id}`)
		await records((all) => all[0]?.state === 'idle' && all[0].conversationId !== undefined)
		const logs = await namzu('logs', id)
		expect(logs.stdout).toContain(FIRST)
		const stopped = await namzu('stop', id)
		expect(stopped.stdout).toContain(`Stopped ${id}.`)
		// Reaching a kept conversation says nothing of the program's own start.
		expect(stopped.stderr).toBe('')
		// Its conversation is kept, so the row stays to say it is done.
		expect(listKeptRecords(home)).toMatchObject([{ id, state: 'done' }])
	})

	it('waits at a permission with nobody there, and goes on once attached and answered', async () => {
		const { namzu, records, terminal, project } = await world()
		await namzu('--permission-mode', 'prompt', '--bg', 'RUN-TOOL now')
		const [record] = await records((all) => all[0]?.state === 'waiting')
		const made = join(project, 'made-by-the-tool.txt')
		expect(existsSync(made)).toBe(false)

		const view = await terminal(['attach', record?.id as string], 100, 30)
		// Typed before the card is drawn again in this terminal: it must approve nothing.
		view.type('\r')
		await view.shows((_, text) => text.includes('touch made-by-the-tool.txt') && /Yes/u.test(text))
		await view.drawn()
		expect(existsSync(made)).toBe(false)
		// A card takes no key for this long after it is drawn; it was drawn before it was seen here,
		// so waiting longer than asked cannot turn out differently.
		await new Promise((resolve) => setTimeout(resolve, APPROVAL_SETTLE_MS + 100))
		view.type('\r')
		await view.shows((_, text) => text.includes(AFTER))
		expect(existsSync(made)).toBe(true)
	})

	it('is left with /background and found again in a smaller terminal, and --resume attaches', async () => {
		const { namzu, records, terminal, home } = await world()
		await namzu('--bg', 'say something')
		const [record] = await records((all) => all[0]?.state === 'idle')
		const id = record?.id as string
		const wide = await terminal(['attach', id], 110, 30)
		await wide.shows((lines, text) => boxUp(lines, text) && text.includes(FIRST))
		await wide.drawn()
		wide.type('/background')
		await wide.shows((_, text) => text.includes('/background'))
		wide.type('\r')
		const left = await wide.ended()
		expect(left.code).toBe(0)
		expect(left.screen).toContain(`Detached. ${id} is still running`)

		const narrow = await terminal(['attach', id], 60, 20)
		const lines = await narrow.shows(
			(all, text) => boxUp(all, text) && text.includes(FIRST) && text.includes('say something'),
		)
		await narrow.drawn()
		// The conversation is all out before the mark that lets keys through, and nothing that was on
		// the terminal is erased on the way.
		const reprint = narrow.printed().split('namzu-reprint;end')[0] as string
		expect(reprint).toContain(FIRST)
		expect(reprint).not.toContain('\u001b[2K')
		expect(reprint).not.toContain('\u001b[3J')
		expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(60)
		await narrow.drawn()
		narrow.type('a draft kept')
		await narrow.shows((_, text) => text.includes('a draft kept'))

		const conversation = listKeptRecords(home)[0]?.conversationId as string
		const resumed = await terminal(['--resume', conversation], 90, 30)
		await resumed.shows((_, text) => text.includes(FIRST) && text.includes('a draft kept'))
		// The same held session, not a second writer.
		expect(listKeptRecords(home).map((each) => each.id)).toEqual([id])
	})

	it('starts asking when bypass is declined on the way to the background', async () => {
		const { records, terminal } = await world()
		const launch = await terminal(['--dangerously-skip-permissions', '--bg', 'say this'], 100, 30)
		await launch.shows((_, text) => text.includes('Start in bypass mode?'))
		launch.type('n\r')

		const [record] = await records((all) => all[0]?.args !== undefined)

		// Not put to the same question again, and not started in the mode that was declined.
		expect(record?.args).toEqual(expect.arrayContaining(['--permission-mode', 'prompt']))
		expect(record?.args).not.toContain('--dangerously-skip-permissions')
	})

	it('starts a copy when a second is asked to run beside a running conversation', async () => {
		const { namzu, records } = await world()
		await namzu('--bg', 'say something')
		const [first] = await records((all) => all[0]?.state === 'idle' && !!all[0].conversationId)

		const second = await namzu('--bg', '--resume', first?.conversationId as string, 'and more')

		expect(second.stderr).toContain(
			`note: conversation ${first?.id} is already running in the background, so this started a copy as `,
		)
		const both = await records(
			(all) => all.length === 2 && all.every((each) => each.state === 'idle'),
		)
		expect(new Set(both.map((each) => each.conversationId)).size).toBe(2)
	})

	it('makes its worktree and takes its pipe from a script as from a terminal', async () => {
		const { entry, env, project, records, terminal } = await world()
		const git = (...args: string[]) =>
			run('git', args, {
				cwd: project,
				env: {
					...env,
					GIT_AUTHOR_NAME: 'a',
					GIT_AUTHOR_EMAIL: 'a@example.invalid',
					GIT_COMMITTER_NAME: 'a',
					GIT_COMMITTER_EMAIL: 'a@example.invalid',
				},
			})
		await git('init', '-q')
		writeFileSync(join(project, 'a.txt'), 'a')
		await git('add', 'a.txt')
		await git('commit', '-qm', 'a')

		// Neither end is a terminal.
		const started = await new Promise<string>((resolve, reject) => {
			const child = execFile(
				process.execPath,
				[entry, '--worktree', 'other', '--bg', 'say this'],
				{ cwd: project, env },
				(error, stdout) => (error ? reject(error) : resolve(stdout)),
			)
			child.stdin?.end('PIPED-IN-TEXT')
		})
		const id = /Backgrounded · ([0-9a-f]{8})/u.exec(started)?.[1] as string

		// The new folder is asked about by whoever attaches, as from a terminal.
		const [record] = await records((all) => all[0]?.state === 'waiting')
		expect(record?.folder).not.toBe(project)
		expect((await git('worktree', 'list')).stdout).toContain(record?.folder as string)
		const view = await terminal(['attach', id], 100, 30)
		await view.shows((_, text) => text.includes('Do you trust'))
		await view.drawn()
		// A consent screen takes no key just after it is drawn.
		await new Promise((resolve) => setTimeout(resolve, APPROVAL_SETTLE_MS + 100))
		view.type('y')
		await view.shows((_, text) => text.includes(FIRST))
		// What was piped reaches the model, and shows as what it is: pasted text.
		expect(requests.some((body) => body.includes('PIPED-IN-TEXT'))).toBe(true)
		const logs = await run(process.execPath, [entry, 'logs', id], { cwd: project, env })
		expect(logs.stdout).toContain('[Pasted text #1]')
	})

	it('moves an ordinary idle session to the background', async () => {
		const { records, terminal, namzu } = await world()
		const plain = await terminal([], 100, 30)
		await plain.shows(boxUp)
		plain.type('say something\r')
		await plain.shows((_, text) => text.includes(FIRST) && !text.includes('esc to interrupt'))
		// The reply is on the screen before it is saved, and until then the command is refused in
		// words and the box is empty again. Asked again then, as a person would.
		while (!plain.exited()) {
			plain.type('/background')
			await plain.shows((_, text) => plain.exited() || text.includes('/background'))
			if (plain.exited()) break
			plain.type('\r')
			await plain.shows((_, text) => plain.exited() || !text.includes('/background'))
		}
		const left = await plain.ended()
		const id = /Backgrounded · ([0-9a-f]{8})/u.exec(left.screen)?.[1] as string
		expect(id).toBeDefined()
		await records((all) => all[0]?.state === 'idle')
		expect((await namzu('logs', id)).stdout).toContain(FIRST)
	})

	it('is ended when idle with nobody there, listed as done, and resumed by attach', async () => {
		const { home, project, entry, env, records, terminal } = await world()
		const record = await keep({
			namzuHome: home,
			entry,
			options: [],
			first: { typed: 'say something' },
			cwd: project,
			env,
			cols: 100,
			rows: 30,
			holder: [join(DIST, 'keep-holder.js')],
			idleMs: 200,
		})
		await records((all) => all[0]?.state === 'done')
		expect((await listKept(home)).map((kept) => [kept.record.id, kept.live])).toEqual([
			[record.id, false],
		])
		const view = await terminal(['attach', record.id], 100, 30)
		await view.shows((lines, text) => boxUp(lines, text) && text.includes(FIRST))
		const [again] = await records((all) => all[0]?.state === 'idle')
		expect(again?.id).toBe(record.id)
	})
})
