import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Message, generateSessionId, hostGitEnv } from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import { openSessions } from '../../integrations/sessions/store.js'
import { trustDir } from '../../integrations/trust/store.js'
import {
	WORKTREE_MOVE_CAPABILITY,
	WORKTREE_REQUESTED_NOTIFICATION,
	WORKTREE_WAKE_PREFIX,
	WORKTREE_WAKE_TEXT,
} from '../../integrations/worktrees/desktop.js'
import type { AgentSessionOptions, SendOptions } from '../../tui/agent.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'

let root: string
let project: string
let state: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-acp-worktree-move-'))
	project = join(root, 'project')
	state = join(root, 'state')
	mkdirSync(project)
	mkdirSync(state)
	vi.stubEnv('NAMZU_HOME', state)
})
afterEach(() => {
	vi.unstubAllEnvs()
	removeTempDir(root)
})

function git(cwd: string, ...args: string[]) {
	execFileSync(
		'git',
		['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
		{ cwd, env: hostGitEnv(), stdio: 'ignore' },
	)
}

function repository() {
	git(project, 'init', '-q')
	writeFileSync(join(project, 'file.txt'), 'one\n')
	git(project, 'add', 'file.txt')
	git(project, 'commit', '-q', '-m', 'first')
}

interface Reply {
	readonly stopReason?: 'end_turn' | 'error'
	readonly running?: boolean
}

function start(cwd: string, { offers = true, reply = {} as Reply } = {}) {
	const seen: AgentSessionOptions[] = []
	const messages: Message[][] = []
	const moves: unknown[] = []
	const announce = vi.fn()
	const runtime = createCliAcpRuntime(
		{ config: {}, formatter: { name: 'text', print() {}, info() {}, error() {} } },
		{
			probe: async () => ({
				preferences: { version: 3, providers: [{ id: 'mock' }], subagents: { active: [] } },
				detected: [],
			}),
			decideTrust: ({ cwd: dir }: { cwd: string }) => ({ allowed: true, cwd: dir }),
			resolveProjectContext: (value: unknown) => value,
			resolveSession: async (id: string) => ({ sessionId: id }),
			openSessions: (dir: string) => openSessions(dir, { stateRoot: state, indexBackend: 'scan' }),
			createSession: async (_p: unknown, _d: unknown, options: AgentSessionOptions) => {
				seen.push(options)
				return {
					hasProvider: true,
					errorHint: null,
					mcpFailed: [],
					close: async () => {},
					jobs: () => (reply.running ? [{ status: 'running' }] : []),
					send: async function* (given: Message[], hooks: SendOptions) {
						messages.push(given)
						if (hooks.onWorktreeMove) moves.push(await hooks.onWorktreeMove())
						yield { kind: 'done', stopReason: reply.stopReason ?? 'end_turn' }
					},
				}
			},
		} as unknown as AcpRuntimeDependencies,
		{
			computerUse: true,
			announce,
			clientOffers: (name: string) => offers && name === WORKTREE_MOVE_CAPABILITY,
		},
	)
	const sessionId = generateSessionId()
	const prompt = (text: string) =>
		runtime.gateway.prompt({
			sessionId,
			cwd,
			prompt: text,
			history: [],
			signal: new AbortController().signal,
			onEvent() {},
			ask: async () => ({ kind: 'approve' }),
			filesystem: undefined,
		})
	const asked = () =>
		announce.mock.calls.filter(([method]) => method === WORKTREE_REQUESTED_NOTIFICATION)
	return { runtime, sessionId, prompt, seen, messages, moves, asked }
}

it('offers the move for a trusted Git project and tells the app once the reply ended', async () => {
	repository()
	trustDir(project)
	const f = start(project)
	try {
		await f.prompt('do this in a worktree')
		expect(f.seen[0]?.allowWorktreeMove).toBe(true)
		expect(f.moves).toEqual([{ kind: 'queued' }])
		expect(f.asked()).toEqual([[WORKTREE_REQUESTED_NOTIFICATION, { sessionId: f.sessionId }]])
	} finally {
		await f.runtime.close()
	}
})

it('does not offer it where the person has no such move, or the app cannot make it', async () => {
	const cases: [string, () => string, boolean][] = [
		['a folder that is not a repository', () => project, true],
		[
			'an app that does not move conversations',
			() => {
				repository()
				trustDir(project)
				return project
			},
			false,
		],
		[
			'a folder that is already a linked worktree',
			() => {
				const linked = join(root, 'linked')
				git(project, 'worktree', 'add', '-q', linked, '-b', 'side')
				trustDir(linked)
				return linked
			},
			true,
		],
	]
	for (const [name, arrange, offers] of cases) {
		const cwd = arrange()
		if (cwd === project) trustDir(project)
		const f = start(cwd, { offers })
		try {
			await f.prompt('hello')
			expect(f.seen[0]?.allowWorktreeMove, name).toBeUndefined()
			expect(f.moves, name).toEqual([])
			expect(f.asked(), name).toEqual([])
		} finally {
			await f.runtime.close()
		}
	}
})

it('says nothing to the app when the reply did not end well', async () => {
	repository()
	trustDir(project)
	const f = start(project, { reply: { stopReason: 'error' } })
	try {
		await f.prompt('do this in a worktree').catch(() => undefined)
		expect(f.moves).toEqual([{ kind: 'queued' }])
		expect(f.asked()).toEqual([])
	} finally {
		await f.runtime.close()
	}
})

it('refuses while the conversation has background work, which a move would cut off', async () => {
	repository()
	trustDir(project)
	const f = start(project, { reply: { running: true } })
	try {
		await f.prompt('do this in a worktree')
		expect(f.moves).toEqual([
			{ kind: 'rejected', reason: expect.stringContaining('background work') },
		])
		expect(f.asked()).toEqual([])
	} finally {
		await f.runtime.close()
	}
})

it('goes on after the move with its own note, not with a message of the person’s', async () => {
	repository()
	trustDir(project)
	const f = start(project)
	try {
		await f.prompt(WORKTREE_WAKE_PREFIX)
		const sent = f.messages[0] ?? []
		expect(sent.at(-1)).toMatchObject({
			content: WORKTREE_WAKE_TEXT,
			source: { type: 'runtime-context' },
		})
		expect(JSON.stringify(sent)).not.toContain('worktree-moved')
	} finally {
		await f.runtime.close()
	}
})
