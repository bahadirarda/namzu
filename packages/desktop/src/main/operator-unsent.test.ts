import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { applyEvent, emptyThread } from '../shared/projection.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'

const owners: Operator[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
})
function harness() {
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-unsent-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		(event) => {
			recorded.push(event)
			events.emit('event', event)
		},
	)
	owners.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean) =>
		new Promise<DesktopEvent>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (predicate(event)) {
					events.off('event', receive)
					resolve(event)
				}
			}
			events.on('event', receive)
		})
	return { owner, recorded, wait }
}
const settled = (event: DesktopEvent) => event.kind === 'state' && !event.running

it('marks a prompt the engine refused before its turn as unsent, restores its text, and drops it when sent again', async () => {
	const { owner, recorded, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const failed = wait(settled)
	await owner.send(session.id, 'Fail before start')
	await failed

	const prompt = recorded.find((event) => event.kind === 'prompt')
	const unsent = recorded.find((event) => event.kind === 'prompt-unsent')
	expect(prompt?.kind === 'prompt' && unsent?.kind === 'prompt-unsent').toBe(true)
	if (prompt?.kind !== 'prompt' || unsent?.kind !== 'prompt-unsent') return
	expect(unsent.messageId).toBe(prompt.messageId)
	// The card never claims the message is saved, and the text is back in the empty box.
	const states = recorded.filter((event) => event.kind === 'state')
	const errored = states.find((event) => event.kind === 'state' && event.error)
	expect(errored?.kind === 'state' && errored.error).toBe(
		'Your message wasn’t sent. Send it again.',
	)
	const last = states.at(-1)
	expect(last?.kind === 'state' && last.restoredDraft).toBe('Fail before start')
	expect(owner.draft(session.id)).toBe('Fail before start')

	let thread = recorded.reduce((all, event) => applyEvent(all, event), emptyThread())
	expect(thread.messages).toMatchObject([{ role: 'user', unsent: true }])

	// Sending the same text again (Send again) replaces the unsent copy once it goes through.
	recorded.length = 0
	const answered = wait(settled)
	await owner.send(session.id, 'Sent for real')
	await answered
	thread = [...recorded].reduce((all, event) => applyEvent(all, event), thread)
	expect(thread.messages.filter((message) => message.unsent)).toHaveLength(1)
	thread = applyEvent(thread, {
		kind: 'prompt',
		sessionId: session.id,
		prompt: 'Fail before start',
		messageId: 'live:again',
	})
	expect(thread.messages.filter((message) => message.unsent)).toHaveLength(0)
	expect(thread.messages.filter((message) => message.text === 'Fail before start')).toHaveLength(1)
})
