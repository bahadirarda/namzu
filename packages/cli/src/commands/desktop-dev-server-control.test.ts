/**
 * A server the person runs from the Browser pane: the same line as the model's `dev_server`, judged
 * by the conversation's own gate and review handler, and run as a background job. Real rules, a real
 * job registry and a real listener; no model is called and nothing waits on a clock.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	AuthorizationGate,
	BackgroundJobRegistry,
	NOOP_LOGGER,
	type SessionId,
	type ToolReviewRequest,
	bindOwner,
	hostCommandShell,
} from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../__fixtures__/temp-dir.js'
import { freePort } from '../integrations/dev-servers/ports.js'
import { DevServers, hostProbes } from '../integrations/dev-servers/servers.js'
import type { PermissionMode } from '../permissions/mode.js'
import { cliGate } from '../permissions/read-only-gate.js'
import { compilePermissions } from '../permissions/rules.js'
import { makeResumeHandler } from '../tui/agent.js'
import { createDevServerControl } from './desktop-dev-server-control.js'

const SESSION = '052b7785-2bcc-458a-8184-76dfbdbfdf58' as SessionId

const dirs: string[] = []
const registries: BackgroundJobRegistry[] = []
afterEach(async () => {
	await Promise.all(registries.splice(0).map((registry) => registry.killOwner(SESSION)))
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

async function conversation(
	options: {
		rules?: Parameters<typeof compilePermissions>[0]
		askedByRule?: () => boolean
		trustedNow?: () => boolean
		mode?: PermissionMode
		answer?: 'yes' | 'no' | 'held'
		trusted?: boolean
	} = {},
) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-dev-control-'))
	dirs.push(root)
	const port = await freePort()
	await mkdir(join(root, '.namzu'))
	await writeFile(
		join(root, 'server.js'),
		"require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening'))\n",
	)
	await writeFile(
		join(root, '.namzu', 'launch.json'),
		JSON.stringify({ configurations: [{ name: 'web', program: 'server.js', port }] }),
	)
	const registry = new BackgroundJobRegistry()
	registries.push(registry)
	const jobs = bindOwner(registry, SESSION, { workingDirectory: root })
	const opened: string[] = []
	const servers = new DevServers({
		conversationId: SESSION,
		root,
		dialect: () => hostCommandShell().dialect,
		jobs,
		openPage: async (url) => {
			opened.push(url)
			return undefined
		},
		conversation: async () => undefined,
		probes: {
			...hostProbes,
			sleep: async () => {
				const [job] = jobs.list()
				if (job) await jobs.waitForOutput(job.id, { literal: 'listening', timeoutMs: 120_000 })
			},
			// No time passes: the server is waited for by what it prints.
			now: () => 0,
			deadline: () => new Promise<void>(() => undefined),
		},
	})
	// Every start the control makes, so a test waits for its end rather than for time.
	const starts: Promise<unknown>[] = []
	const start = servers.start.bind(servers)
	servers.start = (...args) => {
		const outcome = start(...args)
		starts.push(outcome)
		return outcome
	}
	const rules = compilePermissions(options.rules).rules
	const logs = join(root, 'logs')
	/** The jobs the control says it started for the person. */
	const theirs: string[] = []
	const control = createDevServerControl({
		servers: async () => servers,
		trusted: () => (options.trustedNow ? options.trustedNow() : options.trusted !== false),
		sessionId: () => SESSION,
		cwd: root,
		roots: () => [root],
		gate: () => new AuthorizationGate(cliGate(rules), NOOP_LOGGER),
		askedByRule: () => options.askedByRule?.() === true,
		review: (ask, mode) =>
			makeResumeHandler({ all: false }, ask, mode, () => false, {}, undefined, undefined, {
				roots: () => [root],
			}),
		hooks: () => undefined,
		jobs: {
			registry,
			owner: SESSION,
			outputDirectory: () => logs,
			env: () => undefined,
			pathDirs: () => [],
			started: (jobId) => void theirs.push(jobId),
		},
		signal: new AbortController().signal,
	})
	const asked: ToolReviewRequest[] = []
	let answer: () => void = () => {}
	const held = new Promise<void>((done) => {
		answer = done
	})
	let putTo: () => void = () => {}
	const asking = new Promise<void>((done) => {
		putTo = done
	})
	const by = {
		mode: () => options.mode ?? ('prompt' as const),
		ask: async (request: ToolReviewRequest) => {
			asked.push(request)
			putTo()
			if (options.answer === 'held') await held
			return options.answer === 'no' ? { kind: 'reject' as const } : { kind: 'approve' as const }
		},
	}
	const row = async () => (await control.snapshot()).servers[0]
	/** Resolves when every start so far has reached its end: the page open, or turned down. */
	const settled = () => Promise.all(starts)
	return {
		root,
		port,
		control,
		by,
		asked,
		asking,
		answer,
		jobs,
		opened,
		row,
		settled,
		logs,
		theirs,
	}
}

describe('a server the person runs from the pane', () => {
	it('asks once about the whole line, is starting meanwhile, then runs it as a job', async () => {
		const here = await conversation({ answer: 'held' })

		await here.control.run('web', here.by)
		await here.asking
		expect(await here.row()).toMatchObject({ state: 'starting' })
		expect(here.jobs.list()).toEqual([])

		// Pressed again while the question is open: no second question and no second owner.
		await here.control.run('web', here.by)
		expect(here.asked).toHaveLength(1)
		const [call] = here.asked[0]?.toolCalls ?? []
		expect(call).toMatchObject({
			name: 'bash',
			input: {
				command: `PORT=${here.port} FORCE_COLOR=1 node server.js`,
				run_in_background: true,
				workdir: here.root,
			},
		})

		here.answer()
		await here.settled()
		expect(await here.row()).toMatchObject({ state: 'running' })
		// A row and a notice of its end name it as they name one the model started.
		expect(here.jobs.list()).toEqual([expect.objectContaining({ description: 'web' })])
	})

	it('runs what was allowed, with its output kept in a file, and stops it for the person', async () => {
		const here = await conversation()
		await here.control.run('web', here.by)
		await here.settled()

		const [job] = here.jobs.list()
		expect(job?.outputFile?.startsWith(here.logs)).toBe(true)
		// Said to be the person's, so its end starts no reply of the model's.
		expect(here.theirs).toEqual([job?.id])
		// The application opens the page in the person's own tab.
		expect(here.opened).toEqual([])
		expect((await here.control.output('web'))?.text).toContain('listening')

		await here.control.stop('web')
		expect(await here.row()).toMatchObject({ state: 'stopped', ended: true })
		expect(job && here.jobs.get(job.id).status).toBe('killed')
	})

	it('starts nothing the person declines, and says it was declined', async () => {
		const here = await conversation({ answer: 'no' })

		await here.control.run('web', here.by)
		await here.settled()

		expect(await here.row()).toMatchObject({ state: 'declined' })
		expect(here.asked).toHaveLength(1)
		expect(here.jobs.list()).toEqual([])
		expect(here.opened).toEqual([])
	})

	it.each([
		['a rule denies it', { rules: { bash: { '*server.js*': 'deny' } } }],
		['the conversation is only planning', { mode: 'plan' }],
		['nothing outside the rules may run', { mode: 'strict' }],
	] as const)('starts nothing and asks nothing where %s', async (_why, options) => {
		const here = await conversation(options as never)

		await here.control.run('web', here.by)
		await here.settled()

		expect(await here.row()).toMatchObject({ state: 'refused' })
		expect(here.asked).toEqual([])
		expect(here.jobs.list()).toEqual([])
	})

	it.each([
		['a rule allows the line', { rules: { bash: { '*server.js*': 'allow' } } }],
		['the mode asks nothing', { mode: 'bypass' }],
	] as const)('asks nothing where %s', async (_why, options) => {
		const here = await conversation(options as never)

		await here.control.run('web', here.by)
		await here.settled()

		expect(here.jobs.list()).toHaveLength(1)
		expect(here.asked).toEqual([])
	})

	it('runs no launch file of a folder that is not trusted, and asks nothing', async () => {
		const here = await conversation({ trusted: false })

		await here.control.run('web', here.by)

		expect(await here.row()).toMatchObject({ state: 'failed', failure: { cause: 'untrusted' } })
		expect(here.asked).toEqual([])
		expect(here.jobs.list()).toEqual([])
	})
})

describe('a server rested for want of anybody looking', () => {
	it('starts again as it was with nobody asked', async () => {
		const here = await conversation()
		await here.control.run('web', here.by)
		await here.settled()
		const [server] = await here.control.rest()
		if (!server) throw new Error('nothing rested')
		expect(await here.row()).toMatchObject({ state: 'stopped', ended: true })

		expect(await here.control.wake(server, () => 'prompt')).toBe(true)
		await here.settled()

		expect(await here.row()).toMatchObject({ state: 'running', port: here.port })
		expect(here.asked).toHaveLength(1)
		expect(here.jobs.list().filter((job) => job.status === 'running')).toHaveLength(1)
		// Its end is the person's to see, as of one they ran.
		expect(here.theirs).toHaveLength(2)
	})

	it('stays stopped where the settings or the folder would now stand against it', async () => {
		let trusted = true
		let asks = false
		const here = await conversation({ trustedNow: () => trusted, askedByRule: () => asks })
		await here.control.run('web', here.by)
		await here.settled()
		const [server] = await here.control.rest()
		if (!server) throw new Error('nothing rested')
		const stays = async (mode: PermissionMode = 'prompt') => {
			expect(await here.control.wake(server, () => mode)).toBe(false)
			// The row says what it said: stopped, not refused.
			expect(await here.row()).toMatchObject({ state: 'stopped', ended: true })
		}

		await stays('plan')
		asks = true
		await stays()
		asks = false
		trusted = false
		await stays()
		trusted = true
		await writeFile(
			join(here.root, '.namzu', 'launch.json'),
			JSON.stringify({ configurations: [{ name: 'web', program: 'other.js', port: here.port }] }),
		)
		await stays()
		expect(here.asked).toHaveLength(1)
		expect(here.jobs.list().filter((job) => job.status === 'running')).toEqual([])
	})

	it('comes back under a mode that asks only where the person had said yes to it', async () => {
		// Said yes to, then the conversation turned strict: it was allowed once, by them.
		const asked = await conversation()
		await asked.control.run('web', asked.by)
		await asked.settled()
		const [approved] = await asked.control.rest()
		if (!approved) throw new Error('nothing rested')
		expect(approved.approved).toBe(true)
		expect(await asked.control.wake(approved, () => 'strict')).toBe(true)

		// Run under a mode that asks nothing: nobody ever said yes to it.
		const unasked = await conversation({ mode: 'bypass' })
		await unasked.control.run('web', unasked.by)
		await unasked.settled()
		const [server] = await unasked.control.rest()
		if (!server) throw new Error('nothing rested')
		expect(server.approved).toBeUndefined()
		for (const mode of ['prompt', 'strict', 'accept-edits'] as const) {
			expect(await unasked.control.wake(server, () => mode)).toBe(false)
			expect(await unasked.row()).toMatchObject({ state: 'stopped', ended: true })
		}
		expect(unasked.asked).toEqual([])
		expect(await unasked.control.wake(server, () => 'bypass')).toBe(true)
		await unasked.settled()
		expect(await unasked.row()).toMatchObject({ state: 'running' })
	})

	it('comes back where a rule still allows its line outright, in any mode that runs', async () => {
		const here = await conversation({ rules: { bash: { '*server.js*': 'allow' } } })
		await here.control.run('web', here.by)
		await here.settled()
		const [server] = await here.control.rest()
		if (!server) throw new Error('nothing rested')
		expect(server.approved).toBeUndefined()

		expect(await here.control.wake(server, () => 'prompt')).toBe(true)
		await here.settled()
	})
})
