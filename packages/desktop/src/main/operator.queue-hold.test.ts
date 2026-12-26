import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
})

/** A reply held at its review, with one message waiting behind it that a window has in an editor. */
async function editing() {
	const events = new EventEmitter()
	const prompts: string[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
		},
		(event) => {
			if (event.kind === 'prompt') prompts.push(event.prompt)
			events.emit('event', event)
		},
	)
	operators.push(owner)
	const next = <T>(pick: (event: DesktopEvent) => T | undefined): Promise<T> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				const picked = pick(event)
				if (picked === undefined) return
				events.off('event', receive)
				resolve(picked)
			}
			events.on('event', receive)
		})
	const review = () =>
		next<PermissionView>((event) => (event.kind === 'permission' ? event.request : undefined))
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = review()
	owner.send(session.id, 'Original request')
	const pending = await first
	owner.send(session.id, 'Old words')
	const waiting = async () =>
		(await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	const [item] = await waiting()
	if (!item) throw new Error('Nothing waits')
	owner.holdQueued('window-1', session.id, item.id, true)
	const settle = async () => {
		const settled = next((event) =>
			event.kind === 'state' && event.sessionId === session.id && !event.running ? true : undefined,
		)
		owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
		await settled
	}
	return { owner, id: session.id, item: item.id, prompts, waiting, settle, review }
}

it('does not send a message that is open in an editor when the reply ends', async () => {
	const { prompts, waiting, settle } = await editing()
	await settle()
	expect((await waiting()).map((row) => row.prompt)).toEqual(['Old words'])
	expect(prompts).toEqual(['Original request'])
})

it('sends the new words, once, when the editor saves and lets go', async () => {
	const { owner, id, item, prompts, waiting, settle, review } = await editing()
	await settle()
	owner.updateQueued(id, item, 'New words')
	const second = review()
	owner.holdQueued('window-1', id, item, false)
	owner.holdQueued('window-1', id, item, false)
	await second
	expect(prompts).toEqual(['Original request', 'New words'])
	expect(await waiting()).toEqual([])
})

it('leaves the message waiting when the editor lets go of words it never saved', async () => {
	const { owner, id, item, prompts, waiting, settle } = await editing()
	await settle()
	owner.holdQueued('window-1', id, item, false, true)
	expect((await waiting()).map((row) => row.prompt)).toEqual(['Old words'])
	expect(prompts).toEqual(['Original request'])
})

it('leaves the message waiting when the window with the editor is gone', async () => {
	const { owner, prompts, waiting, settle } = await editing()
	owner.releaseQueueHolds('window-1')
	await settle()
	expect((await waiting()).map((row) => row.prompt)).toEqual(['Old words'])
	expect(prompts).toEqual(['Original request'])
})

it('is not released by another window', async () => {
	const { owner, id, item, prompts, waiting, settle } = await editing()
	await settle()
	owner.holdQueued('window-2', id, item, false)
	expect(await waiting()).toHaveLength(1)
	expect(prompts).toEqual(['Original request'])
})
