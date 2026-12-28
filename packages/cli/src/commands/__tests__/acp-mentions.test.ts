import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Message, generateSessionId } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { setSkillsChoice } from '../../integrations/mcp/tool-choices.js'
import { openSessions } from '../../integrations/sessions/store.js'
import type { AgentSession } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

let root: string
let cwd: string
let home: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-mentions-'))
	cwd = join(root, 'project')
	home = join(root, 'state')
	mkdirSync(cwd)
	mkdirSync(home)
	vi.stubEnv('NAMZU_HOME', home)
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

function fixture() {
	const sent: Message[] = []
	const deps = {
		probe: async () => ({
			preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
			detected: [],
		}),
		decideTrust: ({ cwd }: { cwd: string }) => ({ allowed: true, cwd }),
		resolveProjectContext: (value: unknown) => value,
		resolveSession: async (sessionId: string) => ({ sessionId }),
		createSession: async () => ({
			hasProvider: true,
			errorHint: null,
			mcpFailed: [],
			async *send(messages: readonly Message[]) {
				sent.push(messages.at(-1) as Message)
				yield { kind: 'done', stopReason: 'end_turn' }
			},
			close: async () => {},
			presenter: {
				presentCall: () => ({ kind: 'generic', label: 'Fixture' }),
				presentResult: () => ({ kind: 'generic', label: 'Fixture' }),
			},
			jobs: () => [],
			mcpSkillMenu: {
				list: () => [
					{ name: 'issues:triage', description: 'Sort them' },
					{ name: 'wiki:write', description: 'Write a page' },
				],
				onChange: () => () => {},
			} as unknown as AgentSession['mcpSkillMenu'],
		}),
	} as unknown as AcpRuntimeDependencies
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		deps,
	)
	const run = (sessionId: string, prompt: string, command?: string) =>
		runtime.gateway.prompt({
			sessionId,
			cwd,
			prompt,
			...(command ? { command } : {}),
			history: [],
			signal: new AbortController().signal,
			onEvent() {},
			ask: async () => ({ kind: 'approve' }),
			filesystem: undefined,
		} as Parameters<typeof runtime.gateway.prompt>[0])
	return { runtime, run, sent }
}

it('names the skills of the connectors that are on, and none of one whose skills are switched off', async () => {
	const { runtime, run, sent } = fixture()
	const id = generateSessionId()
	try {
		await run(id, 'Hello')
		const names = async () =>
			(await runtime.listNamed?.(cwd, id, await openSessions(cwd)))?.skills
				.map((skill) => skill.name)
				.filter((name) => name.includes(':'))
		await expect(names()).resolves.toEqual(['issues:triage', 'wiki:write'])
		setSkillsChoice(home, 'issues', 'https://issues.example/mcp', false)
		await expect(names()).resolves.toEqual(['wiki:write'])
		await run(id, 'Use @"issues:triage (skill)" and @"wiki:write (skill)"')
		const told = (sent.at(-1) as { commandText?: string }).commandText
		expect(told).toContain('wiki:write')
		expect(told).not.toContain('issues:triage')
	} finally {
		await runtime.close()
	}
})

it('expands a submitted /init itself, and says not to write over an AGENTS.md that is there', async () => {
	const { runtime, run, sent } = fixture()
	const id = generateSessionId()
	const told = () => sent.at(-1) as { content: unknown; commandText?: string }
	try {
		await run(id, '/init', '/init')
		expect(told().content).toBe('/init')
		const fresh = told().commandText
		expect(fresh).toContain('AGENTS.md')
		writeFileSync(join(cwd, 'AGENTS.md'), '# Rules\n')
		await run(id, '/init', '/init')
		expect(told().commandText).toContain('AGENTS.md')
		expect(told().commandText).not.toBe(fresh)
	} finally {
		await runtime.close()
	}
})
