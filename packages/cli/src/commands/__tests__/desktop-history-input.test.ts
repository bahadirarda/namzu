import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	DiskSessionLog,
	MockLLMProvider,
	type ToolDefinition,
	drainQuery,
	toolset,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	closeSessions,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-history-input-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})
async function fixture() {
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
		} as unknown as AcpRuntimeDependencies,
	)
	const host = createDesktopHostExtensions(runtime, cwd)
	host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const sessionId = await startConversation(state)
	const log = DiskSessionLog.at(state.paths, { sessionId })
	return {
		state,
		sessionId,
		log,
		history: () => host['namzu/conversations/history']({ sessionId }),
		close: async () => {
			closeSessions(state)
			await runtime.close()
		},
	}
}
const anyInput = { safeParse: (value: unknown) => ({ success: true, data: value }) } as never

const connector = (name: string): ToolDefinition => ({
	name,
	description: 'Read a page.',
	inputSchema: anyInput,
	modelInputSchema: { type: 'object', properties: {} },
	category: 'custom',
	permissions: [],
	isReadOnly: () => true,
	isDestructive: () => false,
	isConcurrencySafe: () => true,
	async execute() {
		return { success: true, output: 'the page' }
	},
})

it('keeps what a connected server’s tool was asked, and nothing for another tool', async () => {
	const f = await fixture()
	try {
		await drainQuery({
			provider: new MockLLMProvider({
				turns: [
					{
						toolCalls: [
							{ id: 'call_page', name: 'mcp__docs__page', args: { slug: 'intro', token: 'abc' } },
							{ id: 'call_note', name: 'note', args: { slug: 'intro' } },
						],
					},
					{ text: 'Read.' },
				],
			}),
			toolsets: [toolset('fixture', [connector('mcp__docs__page'), connector('note')])],
			resumeHandler: async () => ({ action: 'approve_tools' }),
			sessionLog: f.log,
			agentId: 'reader',
			agentName: 'Reader',
			messages: [{ role: 'user', content: 'Read the page.' }],
			workingDirectory: cwd,
			turnConfig: { model: 'mock', tokenBudget: 100_000, timeoutMs: 5_000, maxIterations: 4 },
			projectId: f.state.projectId,
			sessionId: f.sessionId,
			topicId: f.state.topicId,
			tenantId: f.state.tenantId,
		})
		const tools = (await f.history()).work?.tools ?? []
		expect(tools.map((tool) => tool.name)).toEqual(['mcp__docs__page', 'note'])
		expect(tools[0]?.input).toEqual({ slug: 'intro', token: '[REDACTED:json-secret-field]' })
		expect(tools[1]).not.toHaveProperty('input')
	} finally {
		await f.close()
	}
})

it('gives the arguments only the room every row’s own details leave', async () => {
	const f = await fixture()
	try {
		const text = 'word '.repeat(4_000)
		await drainQuery({
			provider: new MockLLMProvider({
				turns: [
					{
						toolCalls: Array.from({ length: 9 }, (_, index) => ({
							id: `call_${index}`,
							name: 'mcp__docs__page',
							args: { query: `page ${index}`, text },
						})),
					},
					{ text: 'Read.' },
				],
			}),
			toolsets: [toolset('fixture', [connector('mcp__docs__page')])],
			resumeHandler: async () => ({ action: 'approve_tools' }),
			sessionLog: f.log,
			agentId: 'reader',
			agentName: 'Reader',
			messages: [{ role: 'user', content: 'Read the pages.' }],
			workingDirectory: cwd,
			turnConfig: { model: 'mock', tokenBudget: 500_000, timeoutMs: 5_000, maxIterations: 4 },
			projectId: f.state.projectId,
			sessionId: f.sessionId,
			topicId: f.state.topicId,
			tenantId: f.state.tenantId,
		})
		const tools = (await f.history()).work?.tools ?? []
		expect(tools).toHaveLength(9)
		// Each is about 16 KiB, so not all nine fit in 128 KiB; no row loses its own details.
		const carried = tools.filter((tool) => tool.input)
		expect(carried.length).toBeGreaterThan(0)
		expect(carried.length).toBeLessThan(9)
		const bytes = tools.reduce(
			(sum, tool) =>
				sum +
				Buffer.byteLength(JSON.stringify(tool.presentation ?? '')) +
				(tool.input ? Buffer.byteLength(JSON.stringify(tool.input)) : 0),
			0,
		)
		expect(bytes).toBeLessThanOrEqual(128 * 1024 + 1024)
		expect(tools.every((tool) => !tool.detailUnavailable)).toBe(true)
	} finally {
		await f.close()
	}
})

it('gives a saved message back with the news it was written from', async () => {
	const f = await fixture()
	try {
		const notice = { kind: 'pull-request', news: ['checks'] }
		await drainQuery({
			provider: new MockLLMProvider({ turns: [{ text: 'Fixed.' }] }),
			toolsets: [],
			resumeHandler: async () => ({ action: 'approve_tools' }),
			sessionLog: f.log,
			agentId: 'reader',
			agentName: 'Reader',
			messages: [{ role: 'user', content: 'Fix the check.', notice }],
			workingDirectory: cwd,
			turnConfig: { model: 'mock', tokenBudget: 100_000, timeoutMs: 5_000, maxIterations: 4 },
			projectId: f.state.projectId,
			sessionId: f.sessionId,
			topicId: f.state.topicId,
			tenantId: f.state.tenantId,
		})
		const [row] = (await f.history()).messages
		expect(row).toMatchObject({ role: 'user', text: 'Fix the check.', notice })
	} finally {
		await f.close()
	}
})
