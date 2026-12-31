import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { miniItems } from '../shared/mini-window.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'

/**
 * What the mini window reads of the app's conversations, the approval and the short message it
 * sends into one, and being told that a reply ended.
 */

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

async function harness() {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-operator-mini-'))
	directories.push(directory)
	const events = new EventEmitter()
	const ended: string[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		(event) => events.emit('update', event),
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{ turnEnded: (id) => ended.push(id) },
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
	const project = await owner.openProject(directory)
	const conversation = await owner.newConversation(project.id)
	const items = () => miniItems(owner.miniSources(), new Map(), Date.now())
	const idle = () =>
		wait((e) => e.kind === 'state' && e.sessionId === conversation.id && !e.running)
	const asked = () =>
		wait((e) => e.kind === 'permission' && e.request.sessionId === conversation.id)
	return { owner, id: conversation.id, items, idle, asked, ended }
}

it('lists a waiting request, takes the approval, and is told when the reply ended', async () => {
	const h = await harness()
	const asked = h.asked()
	h.owner.send(h.id, 'Needs approval')
	await asked
	const [row] = h.items()
	expect(row).toMatchObject({ sessionId: h.id, status: 'waiting', requests: 1 })
	expect(h.ended).toEqual([])
	const done = h.idle()
	h.owner.respondPermission(h.id, row?.request?.id as string, { outcome: 'approve' })
	await done
	expect(h.ended).toEqual([h.id])
	// Nothing was on screen to read it, so it is new.
	expect(h.items()).toMatchObject([{ sessionId: h.id, status: 'ready' }])
})

it('sends a follow-up into the conversation, which answers it', async () => {
	const h = await harness()
	const done = h.idle()
	await h.owner.sendFollowUp(h.id, 'Max tokens turn with fixture')
	await done
	const thread = h.owner.miniSources()[0]?.thread
	expect(thread?.messages.filter((message) => message.role === 'user')).toMatchObject([
		{ text: 'Max tokens turn with fixture' },
	])
	expect(h.ended).toEqual([h.id])
})
