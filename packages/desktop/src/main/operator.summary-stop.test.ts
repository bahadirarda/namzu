import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'

const owners: Operator[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
})

function harness() {
	const events = new EventEmitter()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-summary-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		(event) => events.emit('event', event),
	)
	owners.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean) =>
		new Promise<void>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				events.off('event', receive)
				resolve()
			}
			events.on('event', receive)
		})
	return { owner, wait }
}

// Once the event loop has turned, the request has gone to the engine; in the same turn as the start it
// has not, and the engine, which may not hold the conversation yet, is told nothing.
it.each([
	['under way in the engine', () => new Promise<void>((resolve) => setImmediate(resolve))],
	['not yet sent to it', undefined],
])('stops a summary made by hand that is %s', async (_, until) => {
	const { owner, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const answered = wait((event) => event.kind === 'state' && !event.running)
	await owner.send(session.id, 'Something to summarise')
	await answered

	const settled = expect(owner.compactConversation(session.id)).rejects.toThrow(
		'The summary was stopped.',
	)
	expect(() => owner.send(session.id, 'Too early')).toThrow('Wait until')
	// No await at all for the second: even one would let the request go first.
	if (until) await until()
	await owner.cancel(session.id)
	await settled
	expect(() => owner.send(session.id, 'After the stop')).not.toThrow()
})
