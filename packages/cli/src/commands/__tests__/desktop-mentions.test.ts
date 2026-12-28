import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
	type UserMessage,
	createAssistantMessage,
	createUserMessage,
	generateSessionId,
} from '@namzu/sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { recordTurn } from '../../__fixtures__/session-log.js'
import { removeTempDir } from '../../__fixtures__/temp-dir.js'
import {
	closeSessions,
	openSessions,
	startConversation,
} from '../../integrations/sessions/store.js'
import { decideHeadlessTrust } from '../../permissions/headless-trust.js'
import { type AcpRuntimeDependencies, createCliAcpRuntime } from '../acp.js'
import { createDesktopHostExtensions } from '../desktop-host.js'

/**
 * What the app's `@` list is given beyond files, and how a message that names something comes back
 * in the history.
 */

let root: string
let cwd: string
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'namzu-desktop-mentions-'))
	cwd = join(root, 'project')
	mkdirSync(join(cwd, '.git'), { recursive: true })
	mkdirSync(join(root, 'state'))
	vi.stubEnv('NAMZU_HOME', join(root, 'state'))
	const file = (path: string, words: string) => {
		mkdirSync(join(cwd, path, '..'), { recursive: true })
		writeFileSync(join(cwd, path), words)
	}
	file('.namzu/agents/reviewer.md', '---\nname: reviewer\ndescription: Reviews\n---\nReview.\n')
	file('.namzu/skills/ours/SKILL.md', '---\nname: ours\ndescription: Ours\n---\nBody.\n')
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllEnvs()
	removeTempDir(root)
})

async function fixture(
	options: { searchPastConversations?: boolean; palBinding?: unknown; trust?: boolean } = {},
) {
	const runtime = createCliAcpRuntime(
		{
			config:
				options.searchPastConversations === undefined
					? {}
					: { memory: { searchPastConversations: options.searchPastConversations } },
			formatter: { name: 'text', print() {}, info() {}, error() {} },
		},
		{
			decideTrust: decideHeadlessTrust,
			resolveSession: async (sessionId: string) => ({ sessionId }),
			resolveProjectContext: (value: unknown) => value,
			...(options.palBinding ? { palBinding: async () => options.palBinding } : {}),
			probe: async () => ({ preferences: null, detected: [] }),
		} as unknown as AcpRuntimeDependencies,
		{ computerUse: true } as never,
	)
	const host = createDesktopHostExtensions(runtime, cwd)
	if (options.trust !== false) host['namzu/project/trust']({ confirmed: true, cwd })
	const state = await openSessions(cwd)
	const earlier = await startConversation(state)
	await recordTurn(state, earlier, [
		createUserMessage('Plan the launch'),
		createAssistantMessage('Done.'),
	])
	const list = (params: Record<string, unknown> = {}) => host['namzu/mentions/list'](params)
	return {
		runtime,
		host,
		state,
		list,
		close: async () => {
			closeSessions(state)
			await runtime.close()
		},
	}
}

const names = (rows: readonly { name: string }[]) => rows.map((row) => row.name)

it('lists the agents of files, the skills and the earlier conversations of the project', async () => {
	const f = await fixture()
	try {
		const listed = await f.list()
		// The built in agents are the model's own to choose.
		expect(names(listed.agents)).toEqual(['reviewer'])
		expect(names(listed.skills)).toContain('ours')
		expect(listed.conversations).toEqual([
			{
				label: 'Plan the launch (conversation)',
				title: 'Plan the launch',
				updatedAt: expect.any(String),
			},
		])
		await expect(f.list({ cwd })).rejects.toThrow()
	} finally {
		await f.close()
	}
})

it('leaves the conversation that asks out of its own list', async () => {
	const f = await fixture()
	try {
		const own = await startConversation(f.state)
		await recordTurn(f.state, own, [createUserMessage('Now'), createAssistantMessage('Done.')])
		const listed = await f.list({ sessionId: own })
		expect(listed.conversations.map((row: { title: string }) => row.title)).toEqual([
			'Plan the launch',
		])
	} finally {
		await f.close()
	}
})

it('offers no conversations while the setting about them is off', async () => {
	const f = await fixture({ searchPastConversations: false })
	try {
		const listed = await f.list()
		expect(listed.conversations).toEqual([])
		expect(names(listed.skills)).toContain('ours')
	} finally {
		await f.close()
	}
})

const NOTHING = { agents: [], skills: [], plugins: [], conversations: [] }

it('offers a computer task nothing', async () => {
	const f = await fixture()
	try {
		const task = generateSessionId()
		await f.runtime.computerSession?.(task, 'open')
		await expect(f.runtime.listNamed?.(cwd, task, f.state)).resolves.toEqual(NOTHING)
	} finally {
		await f.close()
	}
})

it('offers a Pal’s conversation nothing', async () => {
	const f = await fixture({ palBinding: { palId: 'pal' } })
	try {
		await expect(f.runtime.listNamed?.(cwd, generateSessionId(), f.state)).resolves.toEqual(NOTHING)
	} finally {
		await f.close()
	}
})

it('lists nothing of a folder that is not trusted', async () => {
	const f = await fixture({ trust: false })
	try {
		await expect(f.list()).rejects.toThrow(/trust/i)
	} finally {
		await f.close()
	}
})

it('marks a typed command in the history, and not a message that only names things', async () => {
	const f = await fixture()
	try {
		const id = await startConversation(f.state)
		const withNote = (content: string, commandText: string): UserMessage => ({
			...createUserMessage(content),
			commandText,
		})
		await recordTurn(f.state, id, [
			withNote('/init', 'Write AGENTS.md.'),
			createAssistantMessage('Written.'),
		])
		await recordTurn(f.state, id, [
			withNote('@"ours (skill)" go', '<mentioned-skill name="ours">\nLoad it.\n</mentioned-skill>'),
			createAssistantMessage('Gone.'),
		])

		const { messages } = await f.host['namzu/conversations/history']({ sessionId: id })
		const mine = messages.filter((row: { role: string }) => row.role === 'user')

		expect(mine.map((row: { text: string; command?: true }) => [row.text, row.command])).toEqual([
			['/init', true],
			['@"ours (skill)" go', undefined],
		])
	} finally {
		await f.close()
	}
})
