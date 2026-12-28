import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { applyEvent, emptyThread } from '../shared/projection.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
})

function harness() {
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-summary-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		(event) => {
			recorded.push(event)
			events.emit('event', event)
		},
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
	/** The conversation as a window that heard every event draws it. */
	const drawn = (sessionId: string) =>
		recorded
			.filter((event) => 'sessionId' in event && event.sessionId === sessionId)
			.reduce(applyEvent, emptyThread())
	return { owner, wait, recorded, drawn }
}

// Once the event loop has turned, the request has gone to the engine; in the same turn as the start it
// has not, and the engine, which may not hold the conversation yet, is told nothing.
it.each([
	['under way in the engine', () => new Promise<void>((resolve) => setImmediate(resolve)), 1],
	['not yet sent to it', undefined, 0],
])('stops a summary made by hand that is %s, and calls it no failure', async (_, until, asked) => {
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	const requested = (method: string) =>
		request.mock.calls.filter(([name]) => name === method).length
	const { owner, wait, recorded, drawn } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const answered = wait((event) => event.kind === 'state' && !event.running)
	await owner.send(session.id, 'Something to summarise')
	await answered

	const settled = expect(owner.compactConversation(session.id)).resolves.toEqual({
		outcome: 'stopped',
	})
	expect(() => owner.send(session.id, 'Too early')).toThrow('Wait until')
	// No await at all for the second: even one would let the request go first.
	if (until) await until()
	await owner.cancel(session.id)
	await settled
	expect(requested('namzu/conversations/compact')).toBe(asked)
	expect(requested('session/cancel')).toBe(asked)
	// Neither a note that it is still being made nor a line that says it could not be.
	const told = recorded.flatMap((event) =>
		event.kind === 'usage' && event.compaction ? [event.compaction] : [],
	)
	expect(told).toEqual(asked ? ['started'] : [])
	const thread = drawn(session.id)
	expect(thread.compaction).toBeUndefined()
	expect(thread.timeline.filter((entry) => entry.kind === 'shortened')).toEqual([])
	expect(() => owner.send(session.id, 'After the stop')).not.toThrow()
})

it('has a watched pull request wait while the conversation is summarised', async () => {
	const { owner, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const answered = wait((event) => event.kind === 'state' && !event.running)
	await owner.send(session.id, 'Something to summarise')
	await answered
	expect(await owner.watchBusy(session.id)).toBe(false)

	const settled = owner.compactConversation(session.id)
	expect(await owner.watchBusy(session.id)).toBe(true)
	await owner.cancel(session.id)
	await settled
	expect(await owner.watchBusy(session.id)).toBe(false)
})
