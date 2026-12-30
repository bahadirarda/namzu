import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	vi.restoreAllMocks()
})
function harness(
	mode = 'eligible',
	fixture = 'rpc-retry-process.mjs',
	env: Record<string, string> = {},
) {
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const log = join(mkdtempSync(join(tmpdir(), 'namzu-retry-')), 'requests.jsonl')
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL(`./__fixtures__/${fixture}`, import.meta.url))],
			env: { ...process.env, ...env, FIXTURE_RETRY_MODE: mode, FIXTURE_REQUEST_LOG: log },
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
	const requests = () =>
		readFileSync(log, 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
	return { owner, recorded, wait, requests }
}
const settled = (event: DesktopEvent) => event.kind === 'state' && !event.running
function deferred<T>() {
	let resolve!: (value: T) => void
	const promise = new Promise<T>((yes) => {
		resolve = yes
	})
	return { promise, resolve }
}

it('holds settlement ownership across a deferred status read and atomically starts only the already authored queue', async () => {
	const entered = deferred<void>()
	const status = deferred<unknown>()
	let reads = 0
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'supportsTurnRetry').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === 'namzu/sessions/retry-status') {
			if (++reads === 2) {
				entered.resolve()
				return status.promise
			}
			return Promise.resolve({})
		}
		return request.call(this, method, params, timeout)
	})
	const { owner, wait, requests, recorded } = harness('old', 'rpc-process.mjs')
	try {
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const review = wait((event) => event.kind === 'permission')
		await owner.send(session.id, 'First admitted prompt')
		const first = await review
		if (first.kind !== 'permission') throw new Error('Missing approval')
		await owner.send(session.id, 'Already authored queued prompt')
		owner.respondPermission(session.id, first.request.id, { outcome: 'approve' })
		await entered.promise
		owner.saveDraft(session.id, 'New prompt during settlement refresh')
		// The reply has ended and is still being closed: the message is taken and waits behind it.
		await owner.send(session.id, 'New prompt during settlement refresh')
		await expect(owner.selectProvider(session.id, 'fixture', 'new')).rejects.toThrow('Stop')
		await expect(owner.selectHarness(session.id, 'codex-cli')).rejects.toThrow('Stop')
		await expect(owner.setPluginEnabled(session.id, 'fixture', true)).rejects.toThrow('Stop')
		expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([
			'Already authored queued prompt',
			'New prompt during settlement refresh',
		])
		expect(requests().filter((item) => item.method === 'session/prompt')).toHaveLength(1)
		const queuedReview = wait((event) => event.kind === 'permission')
		status.resolve({})
		await queuedReview
		expect(
			requests()
				.filter((item) => item.method === 'session/prompt')
				.map((item) => item.params?.prompt),
		).toEqual(['First admitted prompt', 'Already authored queued prompt'])
		expect((await owner.openConversation(project.id, session.id)).thread?.permissions).toHaveLength(
			1,
		)
		// It left the box for the queue.
		expect(owner.draft(session.id)).toBe('')
		expect(recorded.filter((event) => event.kind === 'prompt')).toHaveLength(2)
		const cancelled = wait(settled)
		await owner.cancel(session.id)
		await cancelled
	} finally {
		status.resolve({})
	}
})

it.each(['send', 'retry'] as const)(
	'refuses engine/model/plugin changes during deferred %s preflight',
	async (kind) => {
		const { owner, wait, requests } = harness()
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		if (kind === 'retry') {
			const stopped = wait(settled)
			await owner.send(session.id, 'Build')
			await stopped
		}
		const entered = deferred<void>()
		const status = deferred<unknown>()
		const request = RuntimeClient.prototype.request
		vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
			this: RuntimeClient,
			method,
			params,
			timeout,
		) {
			if (method === 'namzu/sessions/retry-status') {
				entered.resolve()
				return status.promise
			}
			return request.call(this, method, params, timeout)
		})
		let admission: void | Promise<void>
		try {
			admission =
				kind === 'send'
					? owner.send(session.id, 'Build')
					: owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
			await entered.promise
			await expect(owner.selectProvider(session.id, 'fixture', 'new')).rejects.toThrow('Stop')
			await expect(owner.selectHarness(session.id, 'codex-cli')).rejects.toThrow('Stop')
			await expect(owner.setPluginEnabled(session.id, 'fixture', true)).rejects.toThrow('Stop')
			expect(
				requests().filter((item) =>
					[
						'namzu/providers/select',
						'namzu/harnesses/select',
						'namzu/plugins/set_enabled',
					].includes(item.method),
				),
			).toEqual([])
			// A noneligible authoritative response ends preflight without work.
			status.resolve({ notice: 'Paused settings retained.' })
			await expect(admission).rejects.toThrow('Paused settings retained')
		} finally {
			status.resolve({ notice: 'Paused settings retained.' })
		}
	},
)

it('rejects a stale readonly status response after a model selection changes', async () => {
	const { owner } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const entered = deferred<void>()
	const status = deferred<unknown>()
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === 'namzu/sessions/retry-status') {
			entered.resolve()
			return status.promise
		}
		return request.call(this, method, params, timeout)
	})
	await owner.openConversation(project.id, session.id)
	const readiness = owner.readyConversation(project.id, session.id)
	const refused = expect(readiness).rejects.toThrow('settings changed')
	try {
		await entered.promise
		await owner.selectProvider(session.id, 'fixture', 'new')
		status.resolve({ retry: { turnId: 'stale', checkpointId: 'stale' } })
		await refused
	} finally {
		status.resolve({})
	}
})

it('explicitly resumes the original turn while retaining draft, attachments and authored queue without re-sending prompts', async () => {
	const { owner, recorded, wait, requests } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = wait((event) => event.kind === 'permission')
	await owner.send(session.id, 'Wait for pause', { permissionMode: 'prompt', effort: 'low' })
	const first = await review
	if (first.kind !== 'permission') throw new Error('Missing approval')
	await owner.send(session.id, 'Keep authored follow-up')
	const stopped = wait(settled)
	owner.respondPermission(session.id, first.request.id, { outcome: 'approve' })
	await stopped
	owner.saveDraft(session.id, 'Keep unsent draft')
	const files = await owner.addAttachments(session.id, [
		{ name: 'draft.txt', bytes: Buffer.from('kept') },
	])
	const paused = (await owner.openConversation(project.id, session.id)).thread
	expect(paused?.retry).toEqual({ turnId: 'original-turn', checkpointId: 'original-checkpoint' })
	const retryReview = wait((event) => event.kind === 'permission')
	await owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
	const second = await retryReview
	if (second.kind !== 'permission') throw new Error('Missing retry approval')
	expect((await owner.openConversation(project.id, session.id)).thread).toMatchObject({
		running: true,
		turn: 1,
		stopReason: undefined,
		queued: ['Keep authored follow-up'],
		messages: [{ role: 'user', text: 'Wait for pause' }],
	})
	const done = wait(settled)
	owner.respondPermission(session.id, second.request.id, { outcome: 'approve' })
	await done
	const restored = (await owner.openConversation(project.id, session.id)).thread
	expect(restored).toMatchObject({
		turn: 1,
		stopReason: 'end_turn',
		queued: ['Keep authored follow-up'],
	})
	expect(restored?.messages).toMatchObject([
		{ role: 'user', text: 'Wait for pause' },
		expect.objectContaining({ role: 'assistant', text: 'Continued original turn' }),
	])
	expect(owner.draft(session.id)).toBe('Keep unsent draft')
	expect(owner.attachments(session.id).map((file) => file.id)).toEqual(files.map((file) => file.id))
	expect(recorded.filter((event) => event.kind === 'prompt')).toHaveLength(1)
	expect(requests().filter((request) => request.method === 'session/prompt')).toHaveLength(1)
	expect(requests().find((request) => request.method === 'namzu/sessions/retry')?.params).toEqual({
		sessionId: session.id,
		turnId: 'original-turn',
		checkpointId: 'original-checkpoint',
	})
})

it('shows an authoritative unsafe-usage notice, refusing retry and new prompt before consuming its draft or files', async () => {
	const { owner, recorded, wait, requests } = harness('unsafe')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Build')
	await stopped
	owner.saveDraft(session.id, 'Do not consume this')
	const files = await owner.addAttachments(session.id, [
		{ name: 'proof.txt', bytes: Buffer.from('proof') },
	])
	const paused = (await owner.openConversation(project.id, session.id)).thread
	expect(paused?.retry).toBeUndefined()
	expect(paused?.retryNotice).toContain('unresolved token usage')
	await expect(owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')).rejects.toThrow(
		'unresolved token usage',
	)
	await expect(
		owner.send(session.id, 'Do not consume this', { attachmentIds: files.map((file) => file.id) }),
	).rejects.toThrow('unresolved token usage')
	expect(owner.draft(session.id)).toBe('Do not consume this')
	expect(owner.attachments(session.id).map((file) => file.id)).toEqual(files.map((file) => file.id))
	expect(recorded.filter((event) => event.kind === 'prompt')).toHaveLength(1)
	expect(requests().filter((request) => request.method === 'namzu/sessions/retry')).toHaveLength(0)
})

it('closes a paused turn it cannot repeat, puts the message and its file back in the composer, and keeps the conversation usable', async () => {
	const { owner, wait, requests } = harness('unsafe')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const files = await owner.addAttachments(session.id, [
		{ name: 'proof.txt', bytes: Buffer.from('proof') },
	])
	const stopped = wait(settled)
	await owner.send(session.id, 'Build with the proof', {
		attachmentIds: files.map((file) => file.id),
	})
	await stopped
	expect((await owner.openConversation(project.id, session.id)).thread?.retryNotice).toBeDefined()
	const restored = await owner.continueWithoutReply(session.id)
	expect(restored.text).toBe('Build with the proof')
	expect(restored.attachments.map((file) => file.id)).toEqual(files.map((file) => file.id))
	expect(owner.draft(session.id)).toBe('Build with the proof')
	expect(owner.attachments(session.id).map((file) => file.id)).toEqual(files.map((file) => file.id))
	const thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.retry).toBeUndefined()
	expect(thread?.retryNotice).toBeUndefined()
	expect(thread?.error).toBeUndefined()
	expect(
		requests().filter((request) => request.method === 'namzu/sessions/abandon-paused'),
	).toEqual([
		expect.objectContaining({
			params: { sessionId: expect.any(String), withdrawMessages: true },
		}),
	])
	// The message is in the box now, so it is no longer in the transcript.
	expect(thread?.messages.filter((message) => message.role === 'user')).toEqual([])
	// The message was only put back; the same conversation takes the next send.
	const again = wait(settled)
	await owner.send(session.id, owner.draft(session.id), {
		attachmentIds: files.map((file) => file.id),
	})
	await again
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.filter(
			(message) => message.role === 'user' && message.text === 'Build with the proof',
		),
	).toHaveLength(1)
	expect(requests().filter((request) => request.method === 'session/prompt')).toHaveLength(2)
})

it('closes a reply that stopped on a provider failure and sends the new message in the same conversation', async () => {
	const { owner, wait, requests } = harness('closable')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'First message')
	await stopped
	const paused = (await owner.openConversation(project.id, session.id)).thread
	expect(paused?.retry).toMatchObject({ original: { provider: 'zen', model: 'first-model' } })
	expect(paused?.retryClosable).toBe(true)
	// The person chose to go on, usually on another model: no Try again or Continue first.
	const closed = wait((event) => event.kind === 'turn-closed')
	const again = wait(settled)
	await owner.send(session.id, 'Second message, on another model')
	await closed
	await again
	const methods = requests().map((request) => request.method)
	const close = methods.indexOf('namzu/sessions/abandon-paused')
	expect(close).toBeGreaterThan(-1)
	expect(methods.indexOf('session/prompt', close)).toBeGreaterThan(close)
	// A different message goes on: the first stays in the transcript and in what the provider sees.
	expect(requests()[close]?.params).toMatchObject({ withdrawMessages: false })
	const kept = (await owner.openConversation(project.id, session.id)).thread
	expect(kept?.messages.filter((message) => message.role === 'user').map((m) => m.text)).toEqual([
		'First message',
		'Second message, on another model',
	])
	expect(
		requests()
			.filter((request) => request.method === 'session/prompt')
			.map((request) => request.params?.prompt),
	).toEqual(['First message', 'Second message, on another model'])
	expect(requests().filter((request) => request.method === 'namzu/sessions/retry')).toEqual([])
})

it('offers a turn a tool paused for the person as a handoff and continues it from its checkpoint', async () => {
	const { owner, recorded, wait, requests } = harness('handoff')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Open the login page')
	await stopped
	const paused = (await owner.openConversation(project.id, session.id)).thread
	expect(paused?.handoff).toMatchObject({
		turnId: 'original-turn',
		checkpointId: 'original-checkpoint',
		reason: 'The site asks you to sign in',
		origin: 'https://example.test',
		window: 'visible',
	})
	// Not a failure and not a retry: there is no "waiting for a decision" notice to show.
	expect(paused?.retry).toBeUndefined()
	expect(paused?.retryNotice).toBeUndefined()
	const review = wait((event) => event.kind === 'permission')
	await owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
	const asked = await review
	if (asked.kind !== 'permission') throw new Error('Missing approval')
	const done = wait(settled)
	owner.respondPermission(session.id, asked.request.id, { outcome: 'approve' })
	await done
	const after = (await owner.openConversation(project.id, session.id)).thread
	expect(after?.handoff).toBeUndefined()
	expect(after?.stopReason).toBe('end_turn')
	// Resumed in place: one prompt in all, and the retry call named the handoff's own checkpoint.
	expect(requests().filter((request) => request.method === 'session/prompt')).toHaveLength(1)
	expect(requests().find((request) => request.method === 'namzu/sessions/retry')?.params).toEqual({
		sessionId: session.id,
		turnId: 'original-turn',
		checkpointId: 'original-checkpoint',
	})
	expect(recorded.filter((event) => event.kind === 'prompt')).toHaveLength(1)
})

it('stops a handoff: the turn closes durably, the messages stay and the conversation is usable', async () => {
	const { owner, wait, requests } = harness('handoff')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Open the login page')
	await stopped
	const closed = wait((event) => event.kind === 'turn-closed')
	await owner.stopHandoff(session.id)
	await closed
	const abandon = requests().find((request) => request.method === 'namzu/sessions/abandon-paused')
	expect(abandon?.params).toMatchObject({ turnId: 'original-turn', withdrawMessages: false })
	expect(requests().filter((request) => request.method === 'namzu/sessions/retry')).toEqual([])
	const thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.handoff).toBeUndefined()
	expect(thread?.messages.filter((message) => message.role === 'user').map((m) => m.text)).toEqual([
		'Open the login page',
	])
	// Stopping twice has nothing left to stop.
	await expect(owner.stopHandoff(session.id)).rejects.toThrow('not waiting for you')
})

it('lets a message typed while a handoff waits move on without it, never the dead-end refusal', async () => {
	const { owner, wait, requests } = harness('handoff')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Open the login page')
	await stopped
	const closed = wait((event) => event.kind === 'turn-closed')
	const again = wait(settled)
	await owner.send(session.id, 'I signed in, go on')
	await closed
	await again
	const methods = requests().map((request) => request.method)
	const close = methods.indexOf('namzu/sessions/abandon-paused')
	expect(close).toBeGreaterThan(-1)
	expect(methods.indexOf('session/prompt', close)).toBeGreaterThan(close)
	expect(requests()[close]?.params).toMatchObject({ withdrawMessages: false })
})

it('still refuses a new message over a paused turn that waits for the person', async () => {
	// The runtime says nothing is closable here: an approval is the person's to answer.
	const { owner, wait, requests } = harness('unsafe')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'First message')
	await stopped
	await expect(owner.send(session.id, 'Second message')).rejects.toThrow('unresolved token usage')
	expect(requests().filter((request) => request.method.includes('abandon'))).toEqual([])
})

it('closes a provider-stopped turn that cannot be repeated when the person sends on', async () => {
	const { owner, wait, requests } = harness('closable-unsafe')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'First message')
	await stopped
	const again = wait(settled)
	await owner.send(session.id, 'Second message')
	await again
	expect(requests().filter((request) => request.method.includes('abandon'))).toHaveLength(1)
	expect(requests().filter((request) => request.method === 'session/prompt')).toHaveLength(2)
})

it('keeps what the person already typed after the message it puts back', async () => {
	const { owner, wait } = harness('unsafe')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Build')
	await stopped
	owner.saveDraft(session.id, 'and also this')
	expect((await owner.continueWithoutReply(session.id)).text).toBe('Build\n\nand also this')
})

it('does not close anything on a connection that cannot', async () => {
	const { owner, wait, requests } = harness('old')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	owner.send(session.id, 'Build')
	await stopped
	await expect(owner.continueWithoutReply(session.id)).rejects.toThrow('Update Namzu')
	expect(requests().filter((request) => request.method.includes('abandon'))).toEqual([])
})

it('rejects stale checkpoint identity and allows cancellation of an admitted retry without another turn', async () => {
	const { owner, recorded, wait, requests } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Build')
	await stopped
	await expect(owner.retryTurn(session.id, 'original-turn', 'stale-checkpoint')).rejects.toThrow(
		'no longer available',
	)
	const review = wait((event) => event.kind === 'permission')
	await owner.retryTurn(session.id, 'original-turn', 'original-checkpoint', {
		effort: 'low',
		permissionMode: 'plan',
	})
	await review
	expect(
		requests().find((request) => request.method === 'namzu/sessions/retry')?.params?.options,
	).toEqual({ effort: 'low', permissionMode: 'plan' })
	await expect(owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')).rejects.toThrow(
		'active work',
	)
	const cancelled = wait(settled)
	await owner.cancel(session.id)
	await cancelled
	expect((await owner.openConversation(project.id, session.id)).thread).toMatchObject({
		turn: 1,
		stopReason: 'cancelled',
		reason: 'cancelled',
		permissions: [],
	})
	expect(recorded.filter((event) => event.kind === 'prompt')).toHaveLength(1)
})

it.each([
	['ended without reading it', 'pending', 'Also check the logs'],
	['ended having read it', 'delivered', ''],
] as const)(
	'sends a message written during a retried reply once, where it %s',
	async (_, status, left) => {
		const request = RuntimeClient.prototype.request
		const taken: { id: unknown; status: 'pending' | 'delivered' }[] = []
		const sent: Record<string, unknown>[] = []
		vi.spyOn(RuntimeClient.prototype, 'supportsLiveInput').mockReturnValue(true)
		vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
			this: RuntimeClient,
			method,
			params,
			timeout,
		) {
			const { inputId, scopeId = 'retry-scope' } = (params ?? {}) as Record<string, unknown>
			if (method === 'namzu/conversations/input/status')
				return Promise.resolve({ available: true, scopeId, inputs: taken })
			if (method === 'namzu/conversations/input') {
				sent.push(params as Record<string, unknown>)
				taken.push({ id: inputId, status: 'pending' })
				return Promise.resolve({ accepted: true, scopeId, inputId })
			}
			return request.call(this, method, params, timeout)
		})
		const { owner, wait } = harness()
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const stopped = wait(settled)
		await owner.send(session.id, 'Build')
		await stopped
		const review = wait((event) => event.kind === 'permission')
		await owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
		const retried = await review
		if (retried.kind !== 'permission') throw new Error('Missing retry approval')
		owner.saveDraft(session.id, 'Also check the logs')
		expect(await owner.sendCurrent(session.id, 'Also check the logs')).toBe('accepted')
		expect(owner.draft(session.id)).toBe('')
		for (const input of taken) input.status = status
		const done = wait(settled)
		owner.respondPermission(session.id, retried.request.id, { outcome: 'approve' })
		await done
		const thread = (await owner.openConversation(project.id, session.id)).thread
		// Kept for the person where it was not read, and not given back where it was.
		expect(owner.draft(session.id)).toBe(left)
		expect(thread?.liveInputs).toEqual([])
		expect(thread?.queued ?? []).toEqual([])
		expect(sent).toEqual([expect.objectContaining({ prompt: 'Also check the logs' })])
	},
)

it('does not hand a stopped reply its files back to the composer, since the engine took the message', async () => {
	const { owner, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const files = await owner.addAttachments(session.id, [
		{ name: 'input.txt', bytes: Buffer.from('a,b') },
	])
	const review = wait((event) => event.kind === 'permission')
	await owner.send(session.id, 'Wait for pause', {
		permissionMode: 'prompt',
		attachmentIds: files.map((file) => file.id),
	})
	await review
	const stopped = wait(settled)
	await owner.cancel(session.id)
	await stopped
	expect(owner.attachments(session.id)).toEqual([])
})

it('keeps an older connection usable without inventing an unsupported retry route', async () => {
	const { owner, wait, requests } = harness('old')
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	owner.send(session.id, 'Build')
	await stopped
	expect((await owner.openConversation(project.id, session.id)).thread?.retry).toBeUndefined()
	await expect(owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')).rejects.toThrow(
		'Update Namzu',
	)
	expect(() => owner.send(session.id, 'New prompt')).toThrow('reply is paused')
	expect(requests().filter((request) => request.method.startsWith('namzu/sessions/retry'))).toEqual(
		[],
	)
})

it.each([
	['chosen since it stopped', undefined, 'second'],
	['kept for the next message', true, 'first'],
] as const)('names the model a retried reply runs on: one %s', async (_, modelPending, model) => {
	const { owner, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	owner.saveDraftSettings(session.id, { choice: { provider: 'fixture', model: 'first' } })
	const stopped = wait(settled)
	await owner.send(session.id, 'Build')
	await stopped
	owner.saveDraftSettings(session.id, {
		choice: { provider: 'fixture', model: 'second' },
		...(modelPending ? { modelPending } : {}),
	})
	const review = wait((event) => event.kind === 'permission')
	await owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
	const pending = await review
	expect((await owner.openConversation(project.id, session.id)).thread?.replyModel).toEqual({
		provider: 'fixture',
		model,
	})
	if (pending.kind !== 'permission') throw new Error('Missing approval')
	const done = wait(settled)
	owner.respondPermission(session.id, pending.request.id, { outcome: 'approve' })
	await done
})

it('keeps a message written during a retried reply that never read it', async () => {
	const { owner, wait } = harness('eligible', 'rpc-retry-process.mjs', { FIXTURE_LIVE_INPUT: '1' })
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const stopped = wait(settled)
	await owner.send(session.id, 'Build')
	await stopped
	const review = wait((event) => event.kind === 'permission')
	const retried = owner.retryTurn(session.id, 'original-turn', 'original-checkpoint')
	const pending = await review
	if (pending.kind !== 'permission') throw new Error('Missing approval')
	owner.saveDraft(session.id, 'Also check the second page')
	expect(await owner.sendCurrent(session.id, 'Also check the second page')).toBe('accepted')
	expect(owner.draft(session.id)).toBe('')
	const finished = wait(settled)
	owner.respondPermission(session.id, pending.request.id, { outcome: 'approve' })
	await finished
	await retried
	// Handed back to be sent, not dropped with the reply that ended without it.
	expect(owner.draft(session.id)).toBe('Also check the second page')
	expect((await owner.openConversation(project.id, session.id)).thread?.liveInputs).toEqual([])
})
