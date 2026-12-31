import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { Operator } from './operator.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

it('opens one ordinary context without creating a Pal or conversation before the first send', async () => {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-chat-operator-'))
	directories.push(userData)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		() => {},
		userData,
	)
	owners.push(owner)
	const [a, b] = await Promise.all([owner.openChat(), owner.openChat()])
	expect(a).toEqual(b)
	expect(a).toMatchObject({ name: 'No project', trusted: true, status: 'ready', isChat: true })
	expect(a.palId).toBeUndefined()
	expect(owner.listProjects()).toHaveLength(1)
	expect(await owner.listConversations(a.id)).toEqual([])
	expect(await owner.openProject(a.path)).toMatchObject({ id: a.id, isChat: true })
	const conversation = await owner.newConversation(a.id)
	expect(conversation.projectId).toBe(a.id)
	expect(conversation.palId).toBeUndefined()
})

it('gives each chat its own temporary folder once the earlier one has been written in', async () => {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-chat-operator-'))
	directories.push(userData)
	let asked = () => {}
	const reached = new Promise<void>((resolve) => {
		asked = resolve
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		(event) => {
			// The engine asks to run a tool once the message has reached it.
			if (event.kind === 'permission') asked()
		},
		userData,
	)
	owners.push(owner)
	const first = await owner.openChat()
	expect(first).toMatchObject({ isChat: true, scratch: true, trusted: true, status: 'ready' })
	expect(first.path).toMatch(/[\\/]scratch[\\/]\d{4}-\d{2}-\d{2}-[0-9a-f]{6}$/)
	// Nothing was said yet, so opening "New chat" again does not leave another folder behind.
	expect((await owner.openChat()).id).toBe(first.id)
	const conversation = await owner.newConversation(first.id)
	// An untouched conversation is not writing: the folder is still the one "New" goes to.
	expect((await owner.openChat()).id).toBe(first.id)
	owner.send(conversation.id, 'Hello')
	await reached
	const second = await owner.openChat()
	expect(second.id).not.toBe(first.id)
	expect(second.path).not.toBe(first.path)
	expect(second.scratch).toBe(true)
	expect(owner.scratchPathsInUse()).toEqual(new Set([first.path, second.path]))
})

it('reads the files of a chat\u2019s own scratch folder, and hides the app\u2019s marker', async () => {
	const userData = await mkdtemp(join(tmpdir(), 'namzu-chat-operator-'))
	directories.push(userData)
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		() => {},
		userData,
	)
	owners.push(owner)
	const chat = await owner.openChat()
	expect(chat.scratch).toBe(true)
	await writeFile(join(chat.path, 'report.md'), '# Report\n')
	const names = (await owner.listProjectDirectory(chat.id, '')).map((entry) => entry.path)
	expect(names).toContain('report.md')
	expect(names).not.toContain('.desktop-scratch.json')
	expect(await owner.readProjectFile(chat.id, 'report.md')).toMatchObject({ kind: 'text' })
	await expect(owner.readProjectFile(chat.id, '../outside.txt')).rejects.toThrow()
	// A link inside the folder that points outside it opens nothing and is never offered as a link.
	const outside = join(userData, 'outside.txt')
	await writeFile(outside, 'secret\n')
	await symlink(outside, join(chat.path, 'escape.txt'))
	await expect(owner.readProjectFile(chat.id, 'escape.txt')).rejects.toThrow()
	expect(await owner.resolveProjectLinks(chat.id, ['escape.txt'])).toEqual([{ ref: 'escape.txt' }])
	expect(await owner.resolveProjectLinks(chat.id, ['report.md'])).toEqual([
		// The folder it was found in goes with it: there is no project to take it from.
		{ ref: 'report.md', path: 'report.md', root: chat.path },
	])
})
