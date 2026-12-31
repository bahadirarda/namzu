/**
 * Which files of a conversation's folder count as made by a reply. A time inside the reply is not
 * enough in a folder of the person's, who saves files while a reply runs.
 */
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { normalChatWorkspace } from './normal-chat-workspace.js'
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

async function temporary() {
	const path = await mkdtemp(join(tmpdir(), 'namzu-desktop-made-'))
	directories.push(path)
	return path
}

/** `shared`: a conversation without a project in the shared one, with a folder of its own. */
async function harness(options: { shared?: boolean } = {}) {
	const userData = options.shared ? await temporary() : undefined
	const home = options.shared ? await temporary() : undefined
	const folder = userData ? await normalChatWorkspace(userData) : await temporary()
	const events = new EventEmitter()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		(event) => events.emit('update', event),
		userData,
		undefined,
		undefined,
		undefined,
		undefined,
		home ? { namzuHome: () => home } : {},
	)
	owners.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean): Promise<DesktopEvent> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				events.off('update', receive)
				resolve(event)
			}
			events.on('update', receive)
		})
	const project = await owner.openProject(folder)
	const { id } = await owner.newConversation(project.id)
	let own = folder
	if (home) {
		const { runtimeSessionId } = (
			owner as unknown as { session(id: string): { runtimeSessionId: string } }
		).session(id)
		own = join(home, 'projects', 'chats', runtimeSessionId, 'scratch-2026-01-01-abcdef')
		await mkdir(own, { recursive: true })
	}
	/** One reply; `meanwhile` runs while it is under way. */
	const reply = async (prompt: string, meanwhile: readonly string[] = []) => {
		const asked = wait((event) => event.kind === 'permission' && event.request.sessionId === id)
		owner.send(id, prompt)
		const request = ((await asked) as { request: PermissionView }).request
		for (const name of meanwhile) await writeFile(resolve(own, name), name)
		const ended = wait(
			(event) => event.kind === 'state' && event.sessionId === id && !event.running,
		)
		owner.respondPermission(id, request.id, { outcome: 'approve' })
		await ended
		return (await owner.madeSessionFiles(id)).map((file) => basename(file.path)).sort()
	}
	const save = (name: string) => writeFile(join(folder, name), name)
	return { folder, reply, save }
}

it('does not list what the person saves while a reply that ran nothing is under way', async () => {
	const { reply } = await harness()
	expect(await reply('hello', ['app.txt'])).toEqual([])
})

it('lists what a command of the reply names, and not another file saved beside it', async () => {
	const { reply } = await harness()
	expect(await reply('run: make report.md', ['report.md', 'mine.md'])).toEqual(['report.md'])
})

it('lists what a reply made in the conversation’s own folder of a shared project, named or not', async () => {
	const { reply } = await harness({ shared: true })
	expect(await reply('run: python make.py', ['made.md'])).toEqual(['made.md'])
})

it('does not count what a command prints as naming a file of the person’s folder', async () => {
	const { folder, reply } = await harness()
	// A name alone, and a whole path: the second is how a search prints what it found.
	const printed = `?? mine.md\n${join(folder, 'found.md')}\n${folder}`
	expect(await reply(`run: git status --short\n${printed}`, ['mine.md', 'found.md'])).toEqual([])
})

it('lists a file a command printed the place of outside the person’s folder', async () => {
	const { reply } = await harness()
	const elsewhere = await mkdtemp(join(tmpdir(), 'namzu-desktop-elsewhere-'))
	directories.push(elsewhere)
	const exported = join(elsewhere, 'export.pdf')
	expect(await reply(`run: npm run export\nwrote ${exported}`, [exported])).toEqual(['export.pdf'])
})

it('counts nothing saved after its reply for a command that was left running', async () => {
	const { reply, save } = await harness()
	expect(await reply('leave running: npx live-server index.html')).toEqual([])
	await save('index.html')
	expect(await reply('hello')).toEqual([])
	expect(await reply('run: npm test')).toEqual([])
})
