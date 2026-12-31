// What the app's main process asks the engine for "@" and "/init", and for whom: the names a
// conversation may be offered, whether its engine writes AGENTS.md on "/init", and which folder
// that file is looked for in.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { conversationFilesId } from '../shared/conversation-files.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

const MENTIONS = {
	agents: [{ name: 'reviewer', description: 'Reviews a change' }],
	skills: [{ name: 'pdf' }, { name: 'bro"ken', description: 'cannot be written' }],
	plugins: 'none',
	conversations: [
		{ label: 'Sign (conversation)', title: 'Sign', updatedAt: '2026-12-01T10:00:00.000Z' },
		{ title: 'No label' },
	],
}
const NOTHING = { agents: [], skills: [], plugins: [], conversations: [] }

async function setup(env: Record<string, string> = {}) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-mentions-'))
	directories.push(root)
	const log = join(root, 'requests')
	writeFileSync(log, '')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_MENTIONS: JSON.stringify(MENTIONS),
				...env,
			},
		},
		() => {},
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	// An untrusted folder takes no conversation.
	const conversation = env.FIXTURE_UNTRUSTED_FILE
		? undefined
		: await owner.newConversation(project.id)
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter((line) => line.includes(`"method":"${method}"`))
			.map((line) => (JSON.parse(line) as { params?: Record<string, unknown> }).params ?? {})
	return { owner, project: project.id, id: conversation?.id ?? '', asked }
}

it('offers the names that can be written, and asks about no conversation that is not saved yet', async () => {
	const { owner, project, id, asked } = await setup()
	await expect(owner.listMentions(project, id)).resolves.toEqual({
		agents: [{ name: 'reviewer', description: 'Reviews a change' }],
		skills: [{ name: 'pdf', description: '' }],
		plugins: [],
		conversations: [
			{ label: 'Sign (conversation)', title: 'Sign', updatedAt: '2026-12-01T10:00:00.000Z' },
		],
	})
	expect(asked('namzu/mentions/list')[0]).not.toHaveProperty('sessionId')
})

it('offers nothing in a project that is not trusted, and does not ask', async () => {
	const untrusted = join(mkdtempSync(join(tmpdir(), 'namzu-mentions-')), 'untrusted')
	directories.push(join(untrusted, '..'))
	writeFileSync(untrusted, '')
	const { owner, project, asked } = await setup({ FIXTURE_UNTRUSTED_FILE: untrusted })
	await expect(owner.listMentions(project)).resolves.toEqual(NOTHING)
	expect(asked('namzu/mentions/list')).toEqual([])
})

it('offers /init only where the engine says it writes the file', async () => {
	const without = await setup()
	await expect(without.owner.listCommands(without.project)).resolves.not.toHaveProperty('init')
	const able = await setup({ FIXTURE_INIT: '1' })
	await expect(able.owner.listCommands(able.project)).resolves.toMatchObject({ init: true })
})

it('looks for the AGENTS.md of a conversation with a worktree in that worktree', async () => {
	// A linked worktree as far as the app looks: its `.git` file and the entry that points back.
	const base = mkdtempSync(join(tmpdir(), 'namzu-mentions-copy-'))
	directories.push(base)
	const path = join(base, 'copy')
	mkdirSync(path)
	mkdirSync(join(base, 'admin'))
	writeFileSync(join(path, '.git'), 'gitdir: ../admin\n')
	writeFileSync(join(base, 'admin', 'gitdir'), join(path, '.git'))
	const { owner, project, id } = await setup({
		FIXTURE_CHECKOUT: JSON.stringify({ path, folder: path, label: 'copy', branch: 'namzu/copy' }),
	})
	await expect(owner.ownFolder(project)).resolves.toBeUndefined()
	await owner.send(id, 'Start on a branch', { worktree: {} })
	await expect(owner.ownFolder(conversationFilesId(id))).resolves.toContain('copy')
})
