import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { ExpectedRuntimeCloseError } from './expected-close.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

async function fixture() {
	const root = await realpath(await mkdtemp(join(tmpdir(), 'namzu-restart-')))
	const listeners = new Set<(event: DesktopEvent) => void>()
	const closed = new Set<RuntimeClient>()
	const pending = new Map<
		RuntimeClient,
		{ resolve: (result: unknown) => void; reject: (error: Error) => void }
	>()
	vi.spyOn(RuntimeClient.prototype, 'start').mockResolvedValue(undefined)
	vi.spyOn(RuntimeClient.prototype, 'close').mockImplementation(async function (
		this: RuntimeClient,
	) {
		if (closed.has(this)) return
		closed.add(this)
		const error = new ExpectedRuntimeCloseError()
		pending.get(this)?.reject(error)
		this.emit('closed', error)
	})
	vi.spyOn(RuntimeClient.prototype, 'answer').mockImplementation(function (this: RuntimeClient) {
		pending.get(this)?.resolve({ stopReason: 'end_turn' })
	})
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params = {},
	) {
		if (closed.has(this)) throw new ExpectedRuntimeCloseError()
		switch (method) {
			case 'namzu/project/status':
				return { cwd: this.cwd, trusted: true }
			case 'session/new':
				return { sessionId: 'fixture-session' }
			case 'session/prompt': {
				const turn = new Promise((resolve, reject) => {
					pending.set(this, { resolve, reject })
				})
				if (params.prompt === 'Stop answering with fixture') {
					this.emit('frame', {
						method: 'session/update',
						params: {
							sessionId: params.sessionId,
							update: { kind: 'agent_message_chunk', text: 'Reply began.' },
						},
					})
				} else {
					this.emit('frame', {
						id: 'review',
						method: 'session/request_permission',
						params: {
							sessionId: params.sessionId,
							toolCalls: [{ id: 'tool', name: 'fixture-tool', input: {}, alwaysAsk: true }],
						},
					})
				}
				return turn
			}
			default:
				return {}
		}
	})
	const owner = new Operator({ program: process.execPath, args: [] }, (event) => {
		for (const listener of listeners) listener(event)
	})
	const wait = (predicate: (event: DesktopEvent) => boolean) =>
		new Promise<DesktopEvent>((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				listeners.delete(receive)
				resolve(event)
			}
			listeners.add(receive)
		})
	return {
		root,
		owner,
		wait,
		async dispose() {
			await owner.close()
			vi.restoreAllMocks()
			await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
		},
	}
}

it('switches only projects that are not on the installed engine, and not while a reply is open', async () => {
	const { root, owner, wait, dispose } = await fixture()
	try {
		const project = await owner.openProject(root)
		const other = await owner.openProject(process.cwd())
		const oldClient = (await owner.terminalHost(project.id)).connection
		const otherClient = (await owner.terminalHost(other.id)).connection
		// The other project already runs the installed build.
		vi.spyOn(otherClient, 'engineCommandLine').mockReturnValue('52.0.0')
		vi.spyOn(oldClient, 'engineCommandLine').mockReturnValue('51.1.0')
		const session = await owner.newConversation(project.id)
		const asked = wait((event) => event.kind === 'permission')
		await owner.send(session.id, 'Ask before continuing')
		const question = await asked
		if (question.kind !== 'permission') throw new Error('Expected a permission request')
		expect(owner.engineSwitchBlocked()).toBe(true)

		// Open reply: left alone (counted), nothing restarted.
		expect(await owner.restartProjectsNotOn('52.0.0')).toEqual({ restarted: 0, skipped: 1 })
		expect((await owner.terminalHost(project.id)).connection).toBe(oldClient)

		const settled = wait((event) => event.kind === 'state' && !event.running)
		owner.respondPermission(session.id, question.request.id, { outcome: 'approve' })
		await settled
		expect(owner.engineSwitchBlocked()).toBe(false)
		expect(await owner.restartProjectsNotOn('52.0.0')).toEqual({ restarted: 1, skipped: 0 })
		expect((await owner.terminalHost(project.id)).connection).not.toBe(oldClient)
		expect((await owner.terminalHost(other.id)).connection).toBe(otherClient)
		// The conversation stays.
		expect((await owner.openConversation(project.id, session.id)).messages.length).toBeGreaterThan(
			0,
		)
	} finally {
		await dispose()
	}
})
