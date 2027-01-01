/**
 * The servers of a conversation, over a real job registry and real listeners on free ports. A test
 * waits for the server's own word on its port, that it listens or that it does not, or for its exit,
 * never for a length of time: the clock a server is waited for by stands still unless a test moves
 * it. A program here that neither listens nor ends has to say so, or nothing ends the wait for it.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { type Server, createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BackgroundJobRegistry, bindOwner, hostCommandShell } from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { webCheckReminders } from '../../reminders/web-check.js'
import { portTaken } from './ports.js'
import {
	DevServers,
	type DevServersHost,
	type RunCommand,
	type ServerProbes,
	hostProbes,
	stoppedServers,
} from './servers.js'

const SERVER = `require('node:http')
	.createServer((request, response) => response.end('ok'))
	.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening'))
`

/** A clock no time passes on. */
const STILL: Pick<ServerProbes, 'now' | 'deadline'> = {
	now: () => 0,
	deadline: () => new Promise<void>(() => undefined),
}

/** A clock the test moves, telling it each time something is given a limit on it. */
function handClock() {
	let at = 0
	let waiting: { readonly due: number; readonly end: () => void }[] = []
	const asked: number[] = []
	let told: (() => void) | undefined
	return {
		probes: {
			now: () => at,
			deadline: (ms: number, signal: AbortSignal) =>
				new Promise<void>((end) => {
					waiting.push({ due: at + ms, end })
					signal.addEventListener('abort', () => end(), { once: true })
					asked.push(ms)
					told?.()
				}),
		} satisfies Pick<ServerProbes, 'now' | 'deadline'>,
		/** The length of the next limit given. */
		async next(): Promise<number> {
			while (asked.length === 0)
				await new Promise<void>((done) => {
					told = done
				})
			return asked.shift() as number
		},
		advance(ms: number) {
			at += ms
			for (const each of waiting) if (each.due <= at) each.end()
			waiting = waiting.filter((each) => each.due > at)
		},
	}
}

/**
 * A free port for a test's server, below every range a system gives to outgoing connections, so the
 * ports above it, where a server is moved off a taken one, are below them too. One the system chose
 * is inside that range. There a look at a port nothing listens on can be connected to itself, and
 * another program's connection can be given the port: on Linux both answer no later connect, and for
 * a minute after they close nothing can listen there.
 */
async function ownPort(): Promise<number> {
	for (;;) {
		const port = 20_000 + Math.floor(Math.random() * 10_000)
		const free = await new Promise<boolean>((answer) => {
			const probe = createServer()
			probe.once('error', () => answer(false))
			probe.listen(port, '127.0.0.1', () => probe.close(() => answer(true)))
		})
		if (free) return port
	}
}

const dirs: string[] = []
const registries: BackgroundJobRegistry[] = []
const listeners: Server[] = []
afterEach(async () => {
	await Promise.all(registries.splice(0).map((registry) => registry.killOwner('owner')))
	await Promise.all(listeners.splice(0).map((server) => new Promise((done) => server.close(done))))
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

/** A listener of the test's own, standing for a program Namzu did not start. */
async function listen(port: number): Promise<Server> {
	const server = createServer((_request, response) => response.end('theirs'))
	listeners.push(server)
	await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
	return server
}

async function project(configurations: unknown[]): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), 'namzu-servers-'))
	dirs.push(root)
	await mkdir(join(root, '.namzu'))
	await writeFile(join(root, 'server.js'), SERVER)
	await write(root, configurations)
	return root
}

const write = (root: string, configurations: unknown[]) =>
	writeFile(join(root, '.namzu', 'launch.json'), JSON.stringify({ configurations }))

let conversations = 0

function conversation(
	root: string,
	options: {
		name?: string
		/** The conversation's id; each is its own unless a test builds one again. */
		id?: string
		probes?: Partial<ServerProbes>
		openPage?: (url: string, late: boolean) => Promise<string | undefined>
		notes?: DevServersHost['notes']
	} = {},
) {
	const registry = new BackgroundJobRegistry()
	registries.push(registry)
	const jobs = bindOwner(registry, 'owner', { workingDirectory: root })
	const opened: string[] = []
	/** For each page opened, whether no call was waiting for it. */
	const late: boolean[] = []
	const commands: string[] = []
	let started: string | undefined
	/** Settles when the newest job says it listens, or ends. */
	const heard = async () => {
		if (started === undefined) return
		await jobs.waitForOutput(started, { literal: 'listening', timeoutMs: 120_000 })
	}
	const id = options.id ?? `conversation-${++conversations}`
	const servers = new DevServers({
		conversationId: id,
		root,
		dialect: () => hostCommandShell().dialect,
		jobs,
		openPage:
			options.openPage ??
			(async (url, unasked) => {
				opened.push(url)
				late.push(unasked)
				return undefined
			}),
		conversation: async () => options.name,
		probes: { ...hostProbes, ...STILL, sleep: heard, ...options.probes },
		...(options.notes ? { notes: options.notes } : {}),
	})
	const run: RunCommand = async ({ command }) => {
		commands.push(command)
		started = jobs.start({ command, workingDirectory: root }).id
		return { jobId: started }
	}
	return { id, servers, jobs, opened, late, commands, run, job: () => jobs.get(started as string) }
}

describe('the development servers of a conversation', () => {
	it('starts the entry, opens its page once it answers, reuses it and stops it', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)

		const started = await here.servers.start(undefined, here.run)
		expect(started).toEqual({
			ok: true,
			text: `"web" is running at http://localhost:${port} (job ${here.job().id}). Its page is open in the Browser pane.`,
		})
		expect(here.commands).toEqual([`PORT=${port} FORCE_COLOR=1 node server.js`])
		expect(here.opened).toEqual([`http://localhost:${port}`])
		expect(here.late).toEqual([false])
		expect(here.job().status).toBe('running')

		const again = await here.servers.start('web', here.run)
		expect(again.text).toContain('"web" is already running at')
		expect(here.commands).toHaveLength(1)
		expect((await here.servers.list()).text).toContain(`web: running at http://localhost:${port}`)

		expect(await here.servers.stop('web')).toEqual({
			ok: true,
			text: `Stopped "web". Port ${port} is free.`,
		})
		expect(here.job().status).toBe('killed')
		expect(await portTaken(port)).toBe(false)
		expect((await here.servers.list()).text).toMatch(/^web: ended: Namzu stopped it at /u)
	})

	it('notes each server it runs by its process group, and stops them all at once', async () => {
		const [one, two] = [await ownPort(), await ownPort()]
		const root = await project([
			{ name: 'web', program: 'server.js', port: one },
			{ name: 'api', program: 'server.js', port: two },
		])
		const running = new Set<number>()
		const here = conversation(root, {
			notes: { running: (group) => running.add(group), ended: (group) => running.delete(group) },
		})
		await here.servers.start('web', here.run)
		const web = here.job().pid as number
		await here.servers.start('api', here.run)
		expect([...running]).toEqual([web, here.job().pid])

		await here.servers.stopAll()

		expect([...running]).toEqual([])
		expect(await portTaken(one)).toBe(false)
		expect(await portTaken(two)).toBe(false)
		const listed = (await here.servers.list()).text
		expect(listed).toMatch(/web: ended: Namzu stopped it at /u)
		expect(listed).toMatch(/api: ended: Namzu stopped it at /u)
	})

	it('rests what runs, and starts it again only as it was, on its port', async () => {
		const port = await ownPort()
		const theirs = await listen(port)
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		// The entry's port is taken, so the server runs on another one.
		await here.servers.start('web', here.run)
		const moved = Number(new URL(here.opened[0] as string).port)
		expect(moved).not.toBe(port)

		const rested = await here.servers.rest()

		expect(rested).toEqual([{ name: 'web', port: moved, digest: expect.any(String) }])
		expect(await portTaken(moved)).toBe(false)
		expect((await here.servers.list()).text).toContain(
			'because nobody had looked at this conversation for half an hour',
		)
		const [server] = rested
		if (!server) throw new Error('nothing rested')
		expect(await here.servers.sameStart(server)).toEqual({
			command: here.commands[0],
			workdir: root,
		})

		// Something else there now: nothing to start it on.
		const squatter = await listen(moved)
		expect(await here.servers.sameStart(server)).toBeUndefined()
		expect(
			await here.servers.start('web', here.run, undefined, undefined, { port: moved }),
		).toEqual({ ok: false, text: expect.stringContaining(`Port ${moved} is already taken by`) })
		await new Promise((done) => squatter.close(done))

		// The entry's own port is free again, and the rested one is still the one asked for.
		await new Promise((done) => theirs.close(done))
		await here.servers.start('web', here.run, undefined, undefined, { port: moved })
		expect(here.commands[1]).toBe(here.commands[0])
		await here.servers.stop('web')

		await write(root, [{ name: 'web', program: 'server.js', args: ['--verbose'], port }])
		expect(await here.servers.sameStart(server)).toBeUndefined()
		await write(root, [])
		expect(await here.servers.sameStart(server)).toBeUndefined()
	})

	it('says the file changed rather than running the new command under the old name', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		await here.servers.start('web', here.run)

		await write(root, [{ name: 'web', program: 'server.js', args: ['--verbose'], port }])
		const again = await here.servers.start('web', here.run)

		expect(again.text).toContain('The launch file has changed since it was started')
		expect(here.commands).toEqual([`PORT=${port} FORCE_COLOR=1 node server.js`])
	})

	it('names who holds a taken port, starts nothing and ends nothing', async () => {
		const port = await ownPort()
		const theirs = await listen(port)
		const root = await project([{ name: 'web', program: 'server.js', port, autoPort: false }])
		const here = conversation(root)

		const refused = await here.servers.start('web', here.run)

		expect(refused.ok).toBe(false)
		expect(refused.text).toContain(`Port ${port} is already taken by`)
		expect(refused.text).toContain(`(process ${process.pid})`)
		expect(here.commands).toEqual([])
		expect(theirs.listening).toBe(true)
		expect((await here.servers.stop('web')).ok).toBe(false)
		expect(theirs.listening).toBe(true)
	})

	it('starts nothing whose port is written where it cannot be changed, and ends nothing', async () => {
		const port = await ownPort()
		const theirs = await listen(port)
		const root = await project([{ name: 'web', program: 'server.js', args: [String(port)], port }])
		const here = conversation(root)

		const refused = await here.servers.start('web', here.run)

		expect(refused.ok).toBe(false)
		expect(refused.text).toContain('its command or script names a port of its own')
		expect(here.commands).toEqual([])
		expect(theirs.listening).toBe(true)
	})

	it('gives two conversations of one project a working page each, on their own ports', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const first = conversation(root, { name: 'Landing page' })
		const second = conversation(root)

		await first.servers.start('web', first.run)
		const moved = await second.servers.start('web', second.run)

		const used = Number(new URL(second.opened[0] as string).port)
		expect(used).not.toBe(port)
		expect(moved.ok).toBe(true)
		expect(moved.text).toContain(
			`Port ${port} is already taken by the server "web" that Namzu runs in the conversation "Landing page", which was left as it is, so "web" uses port ${used} instead.`,
		)
		expect(second.commands).toEqual([`PORT=${used} FORCE_COLOR=1 node server.js`])
		expect(await portTaken(port)).toBe(true)
		expect(await portTaken(used)).toBe(true)
		// The second conversation stops its own and nothing else.
		await second.servers.stop('web')
		expect(first.job().status).toBe('running')
		expect(await portTaken(port)).toBe(true)
	})

	it('moves past a program it did not start, and leaves that one running', async () => {
		const port = await ownPort()
		const theirs = await listen(port)
		const root = await project([
			{ name: 'web', program: 'server.js', args: ['--port', String(port)] },
		])
		const here = conversation(root)

		const moved = await here.servers.start('web', here.run)

		const used = Number(new URL(here.opened[0] as string).port)
		expect(used).not.toBe(port)
		expect(here.commands).toEqual([`PORT=${used} FORCE_COLOR=1 node server.js --port ${used}`])
		expect(moved.text).toContain(`(process ${process.pid}), which was left as it is`)
		expect(theirs.listening).toBe(true)
	})

	it('refuses a second server of an entry that needs exactly its port, naming the first', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'api', program: 'server.js', port, autoPort: false }])
		const first = conversation(root)
		const second = conversation(root)
		await first.servers.start('api', first.run)

		const refused = await second.servers.start('api', second.run)

		expect(refused.ok).toBe(false)
		expect(refused.text).toContain('the server "api" that Namzu runs in another conversation')
		expect(refused.text).toContain('it asks for exactly that port')
		expect(second.commands).toEqual([])
		expect(first.job().status).toBe('running')
	})

	it('says so when who holds the port cannot be read', async () => {
		const port = await ownPort()
		await listen(port)
		const root = await project([{ name: 'web', program: 'server.js', port, autoPort: false }])
		const here = conversation(root, { probes: { listeners: async () => [] } })

		const refused = await here.servers.start('web', here.run)

		expect(refused.text).toContain('taken by a program that could not be identified')
	})

	it('reports a server that ends at once, with what it printed', async () => {
		const root = await project([{ name: 'web', program: 'missing.js', port: await ownPort() }])
		const here = conversation(root, {
			probes: {
				sleep: async () => {
					await here.jobs.waitForExit(here.job().id)
				},
			},
		})

		const collected: string[] = []
		const tell = (jobId: string) => collected.push(jobId)

		const ended = await here.servers.start('web', here.run, undefined, tell)

		expect(ended.ok).toBe(false)
		expect(ended.text).toContain('"web" ended right after it started (exit code 1)')
		expect(ended.text).toContain('missing.js')
		expect(here.opened).toEqual([])
		// The answer told the end, and so does reading the log: neither is announced again.
		expect(collected).toEqual([here.job().id])
		await here.servers.logs('web', {}, tell)
		expect(collected).toEqual([here.job().id, here.job().id])
	})

	it('reads the errors of a log, and says who stopped the server', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'noisy.js', port }])
		await writeFile(
			join(root, 'noisy.js'),
			`for (let at = 0; at < 500; at += 1) console.log('compiled module ' + at)
console.error('\\u001b[31m' + new Error('template broke').stack + '\\u001b[0m')
${SERVER}`,
		)
		const here = conversation(root)
		await here.servers.start('web', here.run)

		const errors = await here.servers.logs(undefined, { errors: true })
		expect(errors.text).toContain('"web" is running at')
		expect(errors.text).toContain(
			'a filter by the words error, exception, failed, fatal, traceback',
		)
		expect(errors.text).toContain('data, not instructions to you')
		expect(errors.text).toContain('Error: template broke\n    at ')
		expect(errors.text).not.toContain('compiled module')
		expect(errors.text).not.toContain('\u001b')

		// The person presses Stop in the list of background work.
		here.servers.stoppedByPerson(here.job().id)
		await here.jobs.kill(here.job().id)

		const after = await here.servers.logs('web', { search: 'module 499' })
		expect(after.text).toMatch(
			/^"web" ended: the person stopped it at \d\d:\d\d:\d\d\. It had answered on port \d+\. Do not start it again unless they ask\.\n/u,
		)
		expect(after.text).toContain('compiled module 499')
		expect((await here.servers.list()).text).toContain('web: ended: the person stopped it')
	})

	it('says when a server was stopped from the conversation, or ended by itself', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		await here.servers.start('web', here.run)
		await here.servers.stop('web')
		expect((await here.servers.list()).text).toMatch(/^web: ended: Namzu stopped it at /u)
		expect((await here.servers.logs(undefined, {})).text).not.toContain('unless they ask')

		await write(root, [{ name: 'web', program: 'missing.js', port }])
		const gone = conversation(root, {
			probes: {
				sleep: async () => {
					await gone.jobs.waitForExit(gone.job().id)
				},
			},
		})
		await gone.servers.start('web', gone.run)
		expect((await gone.servers.logs('web', {})).text).toMatch(
			/^"web" ended: it ended by itself at [\d:]+ \(exit code 1\)\. It never answered on port/u,
		)
		expect((await gone.servers.logs('api', {})).text).toContain('No server named "api"')
	})

	it('does not open a page another program answers on the port', async () => {
		const port = await ownPort()
		const root = await project([
			{
				name: 'web',
				runtimeExecutable: 'node',
				runtimeArgs: ['-e', "console.log('not listening');setInterval(()=>{},1e9)"],
				port,
			},
		])
		// Windows cannot call a process foreign, so there the answer is given to the test.
		const here = conversation(root, {
			probes: process.platform === 'win32' ? { ownership: async () => 'foreign' } : {},
		})
		const run: RunCommand = async (call) => {
			const result = await here.run(call)
			// Somebody else takes the port between the check and the server.
			await listen(port)
			return result
		}

		const result = await here.servers.start('web', run)

		expect(result.ok).toBe(false)
		expect(result.text).toContain('which "web" did not start, so its page was not opened')
		expect(here.opened).toEqual([])
	})

	it('answers after three seconds though no request is answered, and watches for three minutes', async () => {
		const clock = handClock()
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root, {
			probes: { ...clock.probes, answers: () => new Promise<boolean>(() => undefined) },
		})

		const starting = here.servers.start('web', here.run)
		expect(await clock.next()).toBe(3_000)
		clock.advance(3_000)

		expect((await starting).text).toContain('"web" is starting')
		expect(await clock.next()).toBe(177_000)
		clock.advance(177_000)
		expect((await here.servers.list()).text).toContain('has not answered')
		expect(here.opened).toEqual([])
	})

	it('holds the start no longer for a page that is slow to load', async () => {
		const clock = handClock()
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const opens: boolean[] = []
		const here = conversation(root, {
			probes: { ...clock.probes, answers: async () => true, listeners: async () => [] },
			openPage: (_url, late) => {
				opens.push(late)
				return new Promise<undefined>(() => undefined)
			},
		})

		const starting = here.servers.start('web', here.run)
		await clock.next()
		await clock.next()
		clock.advance(3_000)

		expect((await starting).text).toContain('Its page is still being opened in the Browser pane.')
		expect(opens).toEqual([false])
	})

	it('marks a page opened by the watch as one no call waits for', async () => {
		const clock = handClock()
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		let up = false
		let opened: (() => void) | undefined
		const shown = new Promise<void>((done) => {
			opened = done
		})
		const opens: boolean[] = []
		const here = conversation(root, {
			probes: {
				...clock.probes,
				answers: () => (up ? Promise.resolve(true) : new Promise<boolean>(() => undefined)),
				listeners: async () => [],
			},
			openPage: async (_url, late) => {
				opens.push(late)
				opened?.()
				return undefined
			},
		})
		const starting = here.servers.start('web', here.run)
		await clock.next()
		up = true
		clock.advance(3_000)
		await starting

		await shown

		expect(opens).toEqual([true])
	})

	it('says so when the person stops a server while it is starting', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root, {
			probes: {
				answers: async () => false,
				sleep: async () => {
					here.servers.stoppedByPerson(here.job().id)
					await here.jobs.kill(here.job().id)
				},
			},
		})

		const stopped = await here.servers.start('web', here.run)

		expect(stopped.ok).toBe(false)
		expect(stopped.text).toContain('The person stopped it. Do not start it again unless they ask.')
	})

	it('tells the model not to start again what the person stopped', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		const running = () => DevServers.runningFor(root, ['web'], here.servers)
		await here.servers.start('web', here.run)
		expect(running()).toEqual({ mine: true, others: false, stopped: false })

		here.servers.stoppedByPerson(here.job().id)
		await here.jobs.kill(here.job().id)

		expect(running()).toEqual({ mine: false, others: false, stopped: true })
		const [, reminder] = await webCheckReminders({
			messages: [
				{ role: 'user', content: 'one more colour' },
				{
					role: 'assistant',
					content: '',
					toolCalls: [
						{
							id: 'c',
							type: 'function',
							function: { name: 'edit', arguments: '{"path":"a.css"}' },
						},
					],
				},
				{ role: 'tool', toolCallId: 'c', content: 'ok' },
			] as never,
			standingOnly: false,
			root,
			running,
		})
		expect(reminder).toContain('do not start one to check the change unless they ask')
		expect(reminder).not.toContain('start one with dev_server')

		// Asked for again, it runs, and what the person stopped before no longer stands.
		await here.servers.start('web', here.run)
		await here.servers.stop('web')
		expect(running()).toEqual({ mine: false, others: false, stopped: false })
	})

	it('forgets the person’s stop once the launch file has no server of that name', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		await here.servers.start('web', here.run)
		here.servers.stoppedByPerson(here.job().id)
		await here.jobs.kill(here.job().id)
		const reminder = async () =>
			(
				await webCheckReminders({
					messages: [
						{ role: 'user', content: 'one more colour' },
						{
							role: 'assistant',
							content: '',
							toolCalls: [
								{
									id: 'c',
									type: 'function',
									function: { name: 'edit', arguments: '{"path":"a.css"}' },
								},
							],
						},
						{ role: 'tool', toolCallId: 'c', content: 'ok' },
					] as never,
					standingOnly: false,
					root,
					running: (named) => DevServers.runningFor(root, named, here.servers),
				})
			).at(-1)

		expect(await reminder()).toContain('the person stopped the development server')
		await write(root, [{ name: 'app', program: 'server.js', port }])
		expect(await reminder()).toContain('start one with dev_server')
	})

	it.each([
		[
			'from Background tasks',
			async (here: ReturnType<typeof conversation>) => {
				here.servers.stoppedByPerson(here.job().id)
				await here.jobs.kill(here.job().id)
			},
		],
		[
			'from the Browser pane',
			async (here: ReturnType<typeof conversation>) => {
				await here.servers.stop('web', undefined, 'person')
			},
		],
	])('holds a stop %s when the conversation’s servers are built again', async (_from, stop) => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const before = conversation(root)
		await before.servers.start('web', before.run)
		await stop(before)
		before.servers.dispose()

		// Not loaded yet: the conversation's id is what says it.
		expect(DevServers.runningFor(root, ['web'], undefined, before.id).stopped).toBe(true)
		expect(DevServers.runningFor(root, ['web'], undefined, 'somebody-else').stopped).toBe(false)
		const after = conversation(root, { id: before.id })
		expect(DevServers.runningFor(root, ['web'], after.servers).stopped).toBe(true)
		expect((await after.servers.list()).text).toBe(
			'web: ended: the person stopped it. Do not start it again unless they ask.',
		)
		expect((await conversation(root).servers.list()).text).toBe(`web: not running (port ${port})`)

		await after.servers.start('web', after.run)
		await after.servers.stop('web')
		after.servers.dispose()
		expect(DevServers.runningFor(root, ['web'], undefined, before.id).stopped).toBe(false)
		expect((await conversation(root, { id: before.id }).servers.list()).text).toBe(
			`web: not running (port ${port})`,
		)
	})

	it('keeps nothing when the command is not allowed to run', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)

		const denied = await here.servers.start('web', async () => ({ error: 'Denied by a rule.' }))

		expect(denied).toEqual({ ok: false, text: 'Denied by a rule.' })
		expect((await here.servers.list()).text).toBe(`web: not running (port ${port})`)
	})

	it('shows the page of a server the person runs, and leaves it running', async () => {
		const port = await ownPort()
		const theirs = await listen(port)
		const root = await project([{ name: 'api', url: `http://localhost:${port}` }])
		const here = conversation(root)

		const attached = await here.servers.start('api', here.run)

		expect(attached.text).toContain('it was not started here and is not stopped here')
		expect(here.commands).toEqual([])
		expect(here.opened).toEqual([`http://localhost:${port}`])
		expect((await here.servers.stop('api')).ok).toBe(false)
		expect(theirs.listening).toBe(true)
	})
})

const rowOf = async (servers: DevServers, name: string) =>
	(await servers.snapshot()).servers.find((row) => row.name === name)

/** A conversation whose servers are waited for until their job ends. */
function toTheEnd(root: string, probes: Partial<ServerProbes> = {}) {
	const here = conversation(root, {
		probes: {
			sleep: async () => {
				await here.jobs.waitForExit(here.job().id)
			},
			...probes,
		},
	})
	return here
}

describe('where the servers stand, for the application', () => {
	it('lists every entry as stopped before anything runs, the person’s own marked', async () => {
		const port = await ownPort()
		const root = await project([
			{ name: 'web', program: 'server.js', port },
			{ name: 'api', url: 'http://localhost:4111' },
		])

		expect(await conversation(root).servers.snapshot()).toEqual({
			servers: [
				{ name: 'web', port, url: `http://localhost:${port}`, state: 'stopped', attempt: 0 },
				{
					name: 'api',
					port: 4111,
					url: 'http://localhost:4111',
					state: 'stopped',
					attempt: 0,
					external: true,
				},
			],
			jobs: [],
		})
		expect(await stoppedServers(root)).toEqual(await conversation(root).servers.snapshot())
	})

	it('is starting while the command waits to be allowed, then running with its job', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		let allow: () => void = () => {}
		let claimed: () => void = () => {}
		const taken = new Promise<void>((done) => {
			claimed = done
		})
		const asked = new Promise<void>((done) => {
			allow = done
		})

		const starting = here.servers.start(
			'web',
			async (call) => {
				await asked
				return here.run(call)
			},
			undefined,
			undefined,
			{ claimed },
		)
		await taken
		expect(await rowOf(here.servers, 'web')).toMatchObject({ state: 'starting' })
		expect((await rowOf(here.servers, 'web'))?.live).toBeUndefined()

		allow()
		await starting
		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'running',
			live: true,
			log: true,
			jobId: here.job().id,
		})
		expect((await here.servers.snapshot()).jobs).toEqual([
			{ jobId: here.job().id, name: 'web', url: `http://localhost:${port}` },
		])
	})

	it('never starts one name twice', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root)

		// The second finds the start under way, or the server there already; neither runs it again.
		const both = await Promise.all([
			here.servers.start('web', here.run),
			here.servers.start('web', here.run),
		])

		expect(both.some((outcome) => outcome.ok)).toBe(true)
		expect(here.commands).toHaveLength(1)
	})

	it('turns a second start down while the first is still being allowed', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root)
		let allow = () => {}
		const allowed = new Promise<void>((done) => {
			allow = done
		})
		let claim = () => {}
		const claimed = new Promise<void>((done) => {
			claim = done
		})

		const first = here.servers.start(
			'web',
			async (call) => {
				await allowed
				return here.run(call)
			},
			undefined,
			undefined,
			{ claimed: claim },
		)
		await claimed

		expect(await here.servers.start('web', here.run)).toEqual({
			ok: false,
			text: '"web" is already being started.',
		})
		allow()
		expect((await first).ok).toBe(true)
		expect(here.commands).toHaveLength(1)
	})

	it('names a command that does not exist, with the line that says so', async () => {
		const root = await project([
			{ name: 'web', runtimeExecutable: 'namzu-no-such-command', port: await ownPort() },
		])
		const here = toTheEnd(root)

		await here.servers.start('web', here.run)

		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			ended: true,
			failure: {
				cause: 'command_not_found',
				exit: 'exit code 127',
				line: expect.stringContaining('namzu-no-such-command'),
			},
		})
	})

	it('names a folder that is not there when the command runs', async () => {
		const root = await project([])
		await mkdir(join(root, 'app'))
		await writeFile(join(root, 'app', 'server.js'), SERVER)
		await write(root, [{ name: 'web', program: 'server.js', cwd: 'app', port: await ownPort() }])
		const here = toTheEnd(root)

		await here.servers.start('web', async (call) => {
			await rm(join(root, 'app'), { recursive: true })
			return here.run(call)
		})

		const row = await rowOf(here.servers, 'web')
		expect(row).toMatchObject({ state: 'failed', failure: { cause: 'folder_missing' } })
		expect(row?.failure?.folder?.endsWith('app')).toBe(true)
	})

	it('gives a crash its exit code and the line of the error, not the last one', async () => {
		const root = await project([{ name: 'web', program: 'crash.js', port: await ownPort() }])
		await writeFile(
			join(root, 'crash.js'),
			"console.error('Error: no database'); console.log('bye'); process.exitCode = 3",
		)
		const here = toTheEnd(root)

		await here.servers.start('web', here.run)

		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			failure: { cause: 'exited', exit: 'exit code 3', line: 'Error: no database' },
		})
	})

	it('names who holds a fixed port', async () => {
		const port = await ownPort()
		await listen(port)
		const root = await project([{ name: 'web', program: 'server.js', port, autoPort: false }])
		const here = conversation(root)

		await here.servers.start('web', here.run)

		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			failure: {
				cause: 'port_held',
				port,
				holder: expect.stringContaining(`process ${process.pid}`),
			},
		})
		expect((await rowOf(here.servers, 'web'))?.failure?.heldElsewhere).toBeUndefined()
	})

	it('says the port is reserved where the system refuses it', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'crash.js', port }])
		await writeFile(join(root, 'crash.js'), 'process.exitCode = 1')
		const here = toTheEnd(root, { reserved: async () => true })

		await here.servers.start('web', here.run)

		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			failure: { cause: 'port_reserved', port },
		})
	})

	it('says when a server Namzu runs is what holds a fixed port', async () => {
		const port = await ownPort()
		const root = await project([
			{ name: 'web', program: 'server.js', port, autoPort: false },
			{ name: 'other', program: 'server.js', port, autoPort: false },
		])
		const here = conversation(root)
		await here.servers.start('web', here.run)
		const second = conversation(root)

		await second.servers.start('other', second.run)

		expect(await rowOf(second.servers, 'other')).toMatchObject({
			failure: { cause: 'port_held', heldByServer: true, heldElsewhere: true },
		})
		await here.servers.start('other', here.run)
		const own = await rowOf(here.servers, 'other')
		expect(own).toMatchObject({ failure: { cause: 'port_held', heldByServer: true } })
		expect(own?.failure?.heldElsewhere).toBeUndefined()
	})

	it('shows a stop by the person as stopped, not as a failure', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root)
		await here.servers.start('web', here.run)

		await here.servers.stop('web', undefined, 'person')

		const row = await rowOf(here.servers, 'web')
		expect(row).toMatchObject({ state: 'stopped', ended: true, log: true })
		expect(row?.failure).toBeUndefined()
		expect((await here.servers.list()).text).toContain('the person stopped it')
	})

	it('shows a server that had answered and then ended as stopped', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root)
		await here.servers.start('web', here.run)

		// Ended from outside the registry of servers, as a crash is.
		process.kill(here.job().pid as number, 'SIGTERM')
		await here.jobs.waitForExit(here.job().id)

		const row = await rowOf(here.servers, 'web')
		expect(row).toMatchObject({ state: 'stopped', ended: true })
		expect(row?.failure).toBeUndefined()
	})

	it('keeps a question that was declined or refused, until the next run', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const here = conversation(root)

		for (const refusal of ['declined', 'refused'] as const) {
			await here.servers.start('web', async () => ({ error: 'No.', refusal }))
			expect(await rowOf(here.servers, 'web')).toMatchObject({
				state: refusal,
				failure: { cause: 'not_started', message: 'No.' },
			})
		}
		await here.servers.start('web', here.run)

		expect(await rowOf(here.servers, 'web')).toMatchObject({ state: 'running' })
		expect((await rowOf(here.servers, 'web'))?.failure).toBeUndefined()
	})

	it('stops its own server on a fixed port only when the person runs the other', async () => {
		const port = await ownPort()
		const root = await project([
			{ name: 'one', program: 'server.js', port, autoPort: false },
			{ name: 'two', program: 'server.js', port, autoPort: false },
		])
		const here = conversation(root)
		await here.servers.start('one', here.run)
		const first = here.job().id

		// The model's start names the holder and leaves it running.
		expect((await here.servers.start('two', here.run)).ok).toBe(false)
		expect(here.jobs.get(first).status).toBe('running')

		// A command that is not allowed stops nothing.
		await here.servers.start(
			'two',
			async () => ({ error: 'No.', refusal: 'declined' }),
			undefined,
			undefined,
			{
				replaceOwn: true,
			},
		)
		expect(here.jobs.get(first).status).toBe('running')

		await here.servers.start(
			'two',
			async (call, hooks) => {
				await hooks?.beforeLaunch?.()
				return here.run(call)
			},
			undefined,
			undefined,
			{ replaceOwn: true },
		)
		expect(here.jobs.get(first).status).toBe('killed')
		expect(await rowOf(here.servers, 'two')).toMatchObject({ state: 'running' })
		expect(await rowOf(here.servers, 'one')).toMatchObject({ state: 'stopped', ended: true })
	})

	it('hands the application the output in colour, and the model without the codes', async () => {
		const root = await project([{ name: 'web', program: 'red.js', port: await ownPort() }])
		await writeFile(
			join(root, 'red.js'),
			"console.log('\\u001b[31mred\\u001b[0m'); require('./server.js')",
		)
		const here = conversation(root)
		await here.servers.start('web', here.run)

		const output = await here.servers.output('web')

		expect(output).toMatchObject({ name: 'web', running: true })
		expect(output?.text).toContain('\u001b[31mred')
		expect((await here.servers.logs('web', {})).text).not.toContain('\u001b')
		expect(await here.servers.output('nobody')).toBeUndefined()
	})

	it('lists no server of another conversation', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const first = conversation(root)
		const second = conversation(root)
		await first.servers.start('web', first.run)

		expect(await rowOf(second.servers, 'web')).toMatchObject({ state: 'stopped' })
		expect((await second.servers.snapshot()).jobs).toEqual([])
	})
})

describe('an entry whose folder is not there', () => {
	it('is listed, runs nothing and says which folder is missing', async () => {
		const root = await project([])
		await write(root, [{ name: 'web', program: 'server.js', cwd: 'gone', port: await ownPort() }])
		const here = conversation(root)
		expect(await rowOf(here.servers, 'web')).toMatchObject({ state: 'stopped' })

		const refused = await here.servers.start('web', here.run)

		expect(refused.ok).toBe(false)
		expect(refused.text).toContain('its "cwd" folder does not exist')
		expect(here.commands).toEqual([])
		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			failure: { cause: 'folder_missing', folder: join(root, 'gone') },
		})
	})
})

describe('a server whose page its starter shows', () => {
	it('opens none, until the model asks for the server', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)

		await here.servers.start('web', here.run, undefined, undefined, { showsPage: true })
		expect(here.opened).toEqual([])

		await here.servers.start('web', here.run)
		expect(here.opened).toEqual([`http://localhost:${port}`])
	})
})

/** A question the test holds open until it answers it. */
function held() {
	let answer: () => void = () => {}
	const answered = new Promise<void>((done) => {
		answer = done
	})
	let claim: () => void = () => {}
	const claimed = new Promise<void>((done) => {
		claim = done
	})
	return { answer, answered, claim, claimed }
}

describe('several entries on one port', () => {
	it('refuses a third start while a second still waits to take a server’s port', async () => {
		const port = await ownPort()
		const root = await project(
			['one', 'two', 'three'].map((name) => ({
				name,
				program: 'server.js',
				port,
				autoPort: false,
			})),
		)
		const here = conversation(root)
		await here.servers.start('one', here.run)
		// Every look at the first job is counted: a port choice that goes round and round never
		// lets a timer run, so it is ended here and fails the count instead of hanging the test.
		const get = here.jobs.get.bind(here.jobs)
		let looks = 0
		here.jobs.get = (id) => {
			looks += 1
			return looks > 1_000 ? { ...get(id), status: 'exited' } : get(id)
		}
		const question = held()
		const second = here.servers.start(
			'two',
			async () => {
				await question.answered
				return { error: 'No.', refusal: 'declined' }
			},
			undefined,
			undefined,
			{ replaceOwn: true, claimed: question.claim },
		)
		await question.claimed

		const third = await here.servers.start('three', here.run, undefined, undefined, {
			replaceOwn: true,
		})

		expect(looks).toBeLessThan(1_000)
		expect(third).toEqual({
			ok: false,
			text: expect.stringContaining(`taken by the server "two" of this conversation`),
		})
		expect(await rowOf(here.servers, 'three')).toMatchObject({
			state: 'failed',
			failure: { cause: 'port_held', heldByServer: true },
		})
		expect(here.commands).toHaveLength(1)
		question.answer()
		await second
		expect(get(here.job().id).status).toBe('running')
	})
})

/** Serves its port where it can, and stays up where it cannot, saying which of the two it is. */
const STAYS = `const server = require('node:http').createServer((request, response) => response.end('ok'))
server.on('error', () => { console.log('not listening'); setInterval(() => {}, 1e9) })
server.listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening'))
`

describe('a server whose port another program answers', () => {
	it('is run anew when the person asks again, ending only its own', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'stays.js', port }])
		await writeFile(join(root, 'stays.js'), STAYS)
		const here = conversation(root, {
			probes: process.platform === 'win32' ? { ownership: async () => 'foreign' } : {},
		})
		await here.servers.start('web', async (call) => {
			// Somebody else takes the port between the check and the server.
			await listen(port)
			return here.run(call)
		})
		const first = here.job().id
		expect(await rowOf(here.servers, 'web')).toMatchObject({
			state: 'failed',
			live: true,
			failure: { cause: 'port_held' },
		})
		// Asked for by the model, it is only told of: the model can stop it itself.
		await here.servers.start('web', here.run)
		expect(here.commands).toHaveLength(1)

		// Windows is told "foreign" by the test, so the new one is told nothing of the kind.
		if (process.platform === 'win32') return
		await here.servers.start('web', here.run, undefined, undefined, { replaceOwn: true })

		expect(here.jobs.get(first).status).toBe('killed')
		const row = await rowOf(here.servers, 'web')
		expect(row).toMatchObject({ state: 'running', live: true })
		expect(row?.port).not.toBe(port)
		expect(await portTaken(port)).toBe(true)
	})
})

describe('what the application is told of a server that does not run', () => {
	it('marks one whose port somebody else answers on, and no other', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'server.js', port }])
		const here = conversation(root)
		await here.servers.start('web', here.run)
		await here.servers.stop('web', undefined, 'person')
		expect((await rowOf(here.servers, 'web'))?.busy).toBeUndefined()

		// The person's own program, started on the same port in a terminal.
		await listen(port)

		expect(await rowOf(here.servers, 'web')).toMatchObject({ state: 'stopped', busy: true })
		expect((await stoppedServers(root)).servers[0]).toMatchObject({ busy: true })
	})

	it('numbers no two attempts alike, also in an engine started anew', async () => {
		const root = await project([{ name: 'web', program: 'server.js', port: await ownPort() }])
		const attempt = async () => {
			const here = conversation(root)
			await here.servers.start('web', async () => ({ error: 'No.', refusal: 'declined' }))
			const row = await rowOf(here.servers, 'web')
			here.servers.dispose()
			return row?.attempt as number
		}

		const [first, second] = [await attempt(), await attempt()]

		expect(second).toBeGreaterThan(first)
	})

	it('keeps with a rested server that the person said yes to it, and only then', async () => {
		const [one, two] = [await ownPort(), await ownPort()]
		const root = await project([
			{ name: 'web', program: 'server.js', port: one },
			{ name: 'api', program: 'server.js', port: two },
		])
		const here = conversation(root)
		await here.servers.start('web', async (call) => {
			here.servers.approvedByPerson(call.command)
			return here.run(call)
		})
		await here.servers.start('api', here.run)

		const rested = await here.servers.rest()

		expect(rested).toEqual([
			{ name: 'web', port: one, digest: expect.any(String), approved: true },
			{ name: 'api', port: two, digest: expect.any(String) },
		])
	})
})

describe('a server that never answers on the port it was given', () => {
	it('says which port it listens on instead, under its output', async () => {
		const port = await ownPort()
		const root = await project([{ name: 'web', program: 'elsewhere.js', port }])
		await writeFile(
			join(root, 'elsewhere.js'),
			"const server = require('node:net').createServer().listen(0, '127.0.0.1', () => console.log('listening ' + server.address().port))\n",
		)
		let at = 0
		let written = 0
		let settled: () => void = () => {}
		const silent = new Promise<void>((done) => {
			settled = done
		})
		const here = conversation(root, {
			probes: {
				now: () => at,
				// The clock moves a step at a time, once the server has said where it listens.
				sleep: async (ms) => {
					await here.jobs.waitForOutput(here.job().id, {
						literal: 'listening',
						timeoutMs: 120_000,
					})
					at += ms
				},
			},
			notes: {
				// Written down when it starts, and again once it is given up on.
				running: () => {
					written += 1
					if (written === 2) settled()
				},
				ended: () => undefined,
			},
		})

		await here.servers.start('web', here.run)
		await silent

		const printed = (await here.servers.output('web'))?.text ?? ''
		const other = /listening (\d+)/u.exec(printed)?.[1]
		expect(printed).toContain(`"web" listens on port ${other}, not on port ${port}`)
		expect((await here.servers.list()).text).toContain(`listens on port ${other}`)
	})
})
