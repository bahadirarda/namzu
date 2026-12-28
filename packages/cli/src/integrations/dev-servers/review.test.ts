/**
 * `dev_server` as a turn runs it: a real kernel turn with the CLI's gate and review handler. The
 * line it starts is asked about, refused and run like any background `bash` call. No model is
 * called and nothing waits on a clock.
 */

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	BackgroundJobRegistry,
	BashTool,
	MockLLMProvider,
	type ProjectId,
	type ResumeHandler,
	type SessionId,
	type TenantId,
	ToolManager,
	type TopicId,
	bindOwner,
	createUserMessage,
	hostCommandShell,
	query,
	toolset,
} from '@namzu/sdk'
import { afterEach, describe, expect, it } from 'vitest'

import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { createDevServerTool } from '../../commands/desktop-dev-server-tool.js'
import type { PermissionMode } from '../../permissions/mode.js'
import { DEV_SERVER_ALLOWANCE, cliGate } from '../../permissions/read-only-gate.js'
import { compilePermissions } from '../../permissions/rules.js'
import { type PermissionFn, makeResumeHandler } from '../../tui/agent.js'
import { freePort } from './ports.js'
import { DevServers, hostProbes } from './servers.js'

const SESSION = '052b7785-2bcc-458a-8184-76dfbdbfdf58' as SessionId

const dirs: string[] = []
const registries: BackgroundJobRegistry[] = []
afterEach(async () => {
	await Promise.all(registries.splice(0).map((registry) => registry.killOwner(SESSION)))
	for (const dir of dirs.splice(0)) removeTempDir(dir)
})

interface Asked {
	readonly name: string
	readonly input: Record<string, unknown>
}

async function turn(options: {
	rules?: Parameters<typeof compilePermissions>[0]
	mode?: PermissionMode
	/** Runs while the person is being asked. */
	whileAsked?: (root: string) => Promise<void>
	answer?: 'yes' | 'no'
	trusted?: boolean
	/** The program the entry runs. */
	program?: string
}) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-dev-review-'))
	dirs.push(root)
	const port = await freePort()
	await mkdir(join(root, '.namzu'))
	await writeFile(
		join(root, 'server.js'),
		"require('node:http').createServer((q, r) => r.end('ok')).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening'))\n",
	)
	await writeFile(
		join(root, '.namzu', 'launch.json'),
		JSON.stringify({
			configurations: [{ name: 'web', program: options.program ?? 'server.js', port }],
		}),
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
				if (!job) return
				await (options.program
					? jobs.waitForExit(job.id)
					: jobs.waitForOutput(job.id, { literal: 'listening', timeoutMs: 120_000 }))
			},
			// No time passes: the server is waited for by what it prints.
			now: () => 0,
			deadline: () => new Promise<void>(() => undefined),
		},
	})
	const tool = createDevServerTool({
		servers: async () => servers,
		trusted: () => options.trusted !== false,
	})
	const tools = toolset('shell', [BashTool, tool])

	const asked: Asked[] = []
	const onPermission: PermissionFn = async (request) => {
		for (const call of request.toolCalls)
			asked.push({ name: call.name, input: call.input as Record<string, unknown> })
		await options.whileAsked?.(root)
		return options.answer === 'no' ? { kind: 'reject' } : { kind: 'approve' }
	}
	const mode = options.mode ?? 'prompt'
	const handler: ResumeHandler = makeResumeHandler(
		{ all: false },
		onPermission,
		mode,
		() => false,
		{},
		undefined,
		undefined,
		{
			roots: () => [root],
			registry: new ToolManager({ toolsets: [tools], messages: () => [] }),
		},
	)
	const results: { name: string; text: string }[] = []
	const provider = new MockLLMProvider({
		turns: [{ toolCalls: [{ name: 'dev_server', args: { action: 'start' } }] }, { text: 'done' }],
	})
	for await (const event of query({
		provider,
		toolsets: [tools],
		messages: [createUserMessage('show me the app')],
		turnConfig: {
			model: 'mock-model',
			timeoutMs: 120_000,
			tokenBudget: 100_000,
			maxIterations: 3,
			maxResponseTokens: 256,
			...(mode === 'plan' ? { permissionMode: 'plan' } : {}),
		},
		agentId: 'agent_dev',
		agentName: 'Dev',
		workingDirectory: root,
		sessionId: SESSION,
		topicId: '458174d9-b54f-43a9-9ccc-c3d87be14190' as TopicId,
		projectId: '8e2b818f-eb63-4f6e-a416-18b311dcb61c' as ProjectId,
		tenantId: '36da1973-021d-40d5-9a72-7ba4084729de' as TenantId,
		authorizationGate: cliGate([...compilePermissions(options.rules).rules, DEV_SERVER_ALLOWANCE]),
		outsideRootAccess: 'review',
		resumeHandler: handler,
		backgroundJobs: registry,
		backgroundJobOwner: SESSION,
		...(mode === 'plan' ? { reviewAllowedCalls: () => true } : {}),
	} as never)) {
		const seen = event as { type?: string; toolName?: string; result?: unknown }
		if (seen.type === 'tool_completed')
			results.push({ name: String(seen.toolName), text: String(seen.result) })
	}
	const toolText = JSON.stringify(provider.requests[1]?.messages ?? [])
	return { root, port, asked, jobs, opened, results, toolText }
}

describe('dev_server in a turn', () => {
	it('asks once, about the whole line, and runs what was asked about', async () => {
		const run = await turn({
			// The file changes while the person reads the card: the line they read is what runs.
			whileAsked: (root) =>
				writeFile(
					join(root, '.namzu', 'launch.json'),
					JSON.stringify({ configurations: [{ name: 'web', program: 'other.js' }] }),
				),
		})

		const line = `PORT=${run.port} FORCE_COLOR=1 node server.js`
		expect(run.asked).toEqual([
			{
				name: 'bash',
				input: expect.objectContaining({
					command: line,
					run_in_background: true,
					workdir: run.root,
				}),
			},
		])
		expect(run.jobs.list().map((job) => [job.command, job.status])).toEqual([[line, 'running']])
		expect(run.opened).toEqual([`http://localhost:${run.port}`])
		expect(await readFile(join(run.root, '.namzu', 'launch.json'), 'utf8')).toContain('other.js')
	})

	it('starts nothing the person refuses', async () => {
		const run = await turn({ answer: 'no' })
		expect(run.asked).toHaveLength(1)
		expect(run.jobs.list()).toEqual([])
		expect(run.opened).toEqual([])
	})

	it('is held by a rule written for the command, without asking', async () => {
		const run = await turn({ rules: { bash: { 'node server.js*': 'deny' } } })
		expect(run.asked).toEqual([])
		expect(run.jobs.list()).toEqual([])
		expect(run.opened).toEqual([])
	})

	it('starts nothing while the conversation is only planning', async () => {
		const run = await turn({ mode: 'plan' })
		expect(run.jobs.list()).toEqual([])
		expect(run.opened).toEqual([])
	})

	it('tells the end of a server that dies at once one time only', async () => {
		const run = await turn({ program: 'missing.js' })

		expect(run.toolText).toContain('ended right after it started (exit code 1)')
		// The notice a background job's end brings on its own.
		expect(run.toolText).not.toContain('(background job')
		expect(run.toolText).not.toContain(`Background job ${run.jobs.list()[0]?.id}`)
	})

	it('runs no launch file of a folder that is not trusted', async () => {
		const run = await turn({ trusted: false })
		expect(run.asked).toEqual([])
		expect(run.jobs.list()).toEqual([])
		expect(run.toolText).toContain('This folder is not trusted')
	})
})
