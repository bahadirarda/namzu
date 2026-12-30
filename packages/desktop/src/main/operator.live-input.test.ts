import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { LiveInputNotSent } from '../shared/expected-host-answer.js'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { Operator, readLiveInputReply } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0)) {
		for (const name of ['delivery', 'mode']) {
			const path = join(directory, name)
			if (existsSync(path)) unlinkSync(path)
		}
		rmdirSync(directory)
	}
})

function harness(live = true) {
	const directory = mkdtempSync(join(tmpdir(), 'namzu-live-input-'))
	directories.push(directory)
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				...(live ? { FIXTURE_LIVE_INPUT: '1' } : {}),
				FIXTURE_LIVE_INPUT_DELIVERY_FILE: join(directory, 'delivery'),
				FIXTURE_LIVE_INPUT_MODE_FILE: join(directory, 'mode'),
			},
		},
		(event) => {
			recorded.push(event)
			events.emit('event', event)
		},
	)
	operators.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean): Promise<DesktopEvent> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				events.off('event', receive)
				resolve(event)
			}
			events.on('event', receive)
		})
	const permission = async (): Promise<PermissionView> => {
		const event = await wait((item) => item.kind === 'permission')
		if (event.kind !== 'permission') throw new Error('Missing fixture review')
		return event.request
	}
	return { owner, recorded, wait, permission, directory }
}

it.each([
	['takes them', true, { effort: 'high', speed: null }],
	['is older and refuses them', false, {}],
])(
	'sends the effort and speed chosen for a message with it when the engine %s',
	async (_, takes, expected) => {
		const request = RuntimeClient.prototype.request
		const sent: unknown[] = []
		const spy = vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
			this: RuntimeClient,
			method,
			params,
			timeout,
		) {
			if (method === 'namzu/conversations/input') sent.push(params)
			const reply = await request.call(this, method, params, timeout)
			return method === 'namzu/conversations/input/status' && takes
				? { ...(reply as object), settings: true }
				: reply
		})
		onTestFinished(() => spy.mockRestore())
		const { owner, permission } = harness()
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const review = permission()
		owner.send(session.id, 'Original request', { effort: 'low' })
		await review
		expect(await owner.sendCurrent(session.id, 'Think harder', { effort: 'high' })).toBe('accepted')
		expect(sent).toHaveLength(1)
		const { effort, speed } = sent[0] as { effort?: unknown; speed?: unknown }
		expect({
			...(effort !== undefined ? { effort } : {}),
			...(speed !== undefined ? { speed } : {}),
		}).toEqual(expected)
	},
)

it('delivers text to the active Namzu turn once without starting another prompt', async () => {
	const { owner, recorded, wait, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = permission()
	owner.send(session.id, 'Original request')
	const pending = await review
	owner.saveDraft(session.id, 'Please answer me while the task works')
	expect(await owner.sendCurrent(session.id, 'Please answer me while the task works')).toBe(
		'accepted',
	)
	let thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.queued).toEqual([])
	expect(thread?.liveInputs).toMatchObject([{ status: 'pending' }])
	expect(owner.draft(session.id)).toBe('')
	writeFileSync(join(directory, 'delivery'), 'deliver')
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
	await settled
	thread = (await owner.openConversation(project.id, session.id)).thread
	// A settled turn keeps the delivered message in the transcript but not as a receipt.
	expect(thread?.liveInputs).toEqual([])
	expect(
		thread?.messages.filter((message) => message.role === 'user').map((message) => message.text),
	).toEqual(['Original request', 'Please answer me while the task works'])
	expect(thread?.turn).toBe(1)
	expect(owner.draft(session.id)).toBe('')
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(1)
})

it.each(['taken-after-ack', 'taken-before-ack'])(
	'ends the waiting row as soon as the engine says the model has the message (%s)',
	async (mode) => {
		const { owner, recorded, wait, permission, directory } = harness()
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const review = permission()
		owner.send(session.id, 'Original request')
		const pending = await review
		owner.saveDraft(session.id, 'Use the other file')
		writeFileSync(join(directory, 'mode'), mode)
		const told = wait((event) => event.kind === 'live-input' && event.status === 'delivered')
		expect(await owner.sendCurrent(session.id, 'Use the other file')).toBe('accepted')
		await told
		// The reply is still held and has written nothing since: the message is in the transcript.
		const thread = (await owner.openConversation(project.id, session.id)).thread
		expect(thread?.running).toBe(true)
		expect(thread?.liveInputs).toMatchObject([{ status: 'delivered' }])
		expect(thread?.messages.map((message) => message.text)).toContain('Use the other file')
		expect(owner.draft(session.id)).toBe('')
		const settled = wait(
			(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
		)
		owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
		await settled
		expect(owner.draft(session.id)).toBe('')
		expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([])
		expect(
			recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
		).toHaveLength(1)
	},
)

it('returns accepted but undelivered text to the draft after stopping the turn', async () => {
	const { owner, wait, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = permission()
	owner.send(session.id, 'Original request')
	await review
	owner.saveDraft(session.id, 'Wait for me')
	expect(await owner.sendCurrent(session.id, 'Wait for me')).toBe('accepted')
	expect(owner.draft(session.id)).toBe('')
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	await owner.cancel(session.id)
	await settled
	expect(owner.draft(session.id)).toBe('Wait for me')
	expect((await owner.openConversation(project.id, session.id)).thread?.liveInputs).toEqual([])
	expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([])
})

it('retains uncertain admission after a lost ACK and failed status without replaying it', async () => {
	const { owner, recorded, wait, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = permission()
	owner.send(session.id, 'Original request')
	const pending = await review
	const text = 'Keep this uncertain message'
	owner.saveDraft(session.id, text)
	writeFileSync(join(directory, 'mode'), 'lost-ack-and-status')
	await expect(owner.sendCurrent(session.id, text)).rejects.toThrow('ACK lost')
	expect((await owner.openConversation(project.id, session.id)).thread?.liveInputs).toMatchObject([
		{ status: 'unknown' },
	])
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
	await settled
	expect(owner.draft(session.id)).toBe(text)
	expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([])
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(1)
})

it('holds uncertain text behind an authored edit until the operator explicitly takes it', async () => {
	const { owner, recorded, wait, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = permission()
	owner.send(session.id, 'Original request')
	const pending = await review
	owner.saveDraft(session.id, 'Unconfirmed live text')
	writeFileSync(join(directory, 'mode'), 'lost-ack-and-status')
	await expect(owner.sendCurrent(session.id, 'Unconfirmed live text')).rejects.toThrow('ACK lost')
	owner.saveDraft(session.id, 'New authored draft')
	const firstSettled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
	await firstSettled
	expect(owner.draft(session.id)).toBe('New authored draft')
	expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([
		'Unconfirmed live text',
	])
	owner.send(session.id, 'Separate explicit prompt')
	const nextReview = await permission()
	const secondSettled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, nextReview.id, { outcome: 'approve' })
	await secondSettled
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(2)
	expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([
		'Unconfirmed live text',
	])
	owner.saveDraft(session.id, '')
	expect(owner.takeQueued(session.id)).toBe('Unconfirmed live text')
	expect(owner.draft(session.id)).toBe('Unconfirmed live text')
})

it('does not retain a false live attempt when the exact scope confirms it was never admitted', async () => {
	const { owner, wait, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const review = permission()
	owner.send(session.id, 'Original request')
	const pending = await review
	owner.saveDraft(session.id, 'Rejected input')
	writeFileSync(join(directory, 'mode'), 'reject-before-admit')
	await expect(owner.sendCurrent(session.id, 'Rejected input')).rejects.toThrow(
		'Input refused before admission',
	)
	expect((await owner.openConversation(project.id, session.id)).thread?.liveInputs).toEqual([])
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
	await settled
	expect(owner.draft(session.id)).toBe('Rejected input')
	expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([])
})

it('keeps explicit and unsupported submissions in the normal next-turn queue', async () => {
	for (const live of [true, false]) {
		const { owner, wait, permission } = harness(live)
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const review = permission()
		owner.send(session.id, 'Original request')
		await review
		if (live) owner.send(session.id, 'Explicit queue')
		else expect(await owner.sendCurrent(session.id, 'Unsupported live input')).toBe('queued')
		expect((await owner.openConversation(project.id, session.id)).thread?.queued).toEqual([
			live ? 'Explicit queue' : 'Unsupported live input',
		])
		const settled = wait(
			(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
		)
		await owner.cancel(session.id)
		await settled
	}
})

it('send now stops the reply and starts the waiting message at once when the engine cannot take it in', async () => {
	const { owner, recorded, permission } = harness(false)
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'Wait for the reply')
	owner.send(session.id, 'Then this one')
	const queued = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	expect(queued.map((item) => item.prompt)).toEqual(['Wait for the reply', 'Then this one'])
	// The later message jumps the line: it is the one asked for.
	const next = permission()
	await owner.sendNow(session.id, queued[1]?.id)
	await next
	expect(
		recorded
			.filter((event) => event.kind === 'prompt' && event.sessionId === session.id)
			.map((event) => (event.kind === 'prompt' ? event.prompt : '')),
	).toEqual(['Original request', 'Then this one'])
	const after = (await owner.openConversation(project.id, session.id)).thread
	expect(after?.queued).toEqual(['Wait for the reply'])
})

it('send now takes only the message pressed into the running reply without stopping it', async () => {
	const { owner, recorded, wait, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	const pending = await first
	owner.send(session.id, 'First waiting')
	owner.send(session.id, 'Second waiting')
	owner.send(session.id, 'Third waiting')
	const queued = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	expect(queued).toHaveLength(3)
	await owner.sendNow(session.id, queued[1]?.id)
	let thread = (await owner.openConversation(project.id, session.id)).thread
	// The one pressed is in the reply under its own id; the ones ahead of and behind it still wait.
	expect(thread?.liveInputs.map((item) => [item.id, item.prompt, item.status])).toEqual([
		[queued[1]?.id, 'Second waiting', 'pending'],
	])
	expect(thread?.queuedItems.map((item) => item.prompt)).toEqual(['First waiting', 'Third waiting'])
	expect(thread?.running).toBe(true)
	// Nothing was stopped and nothing started.
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(1)
	// The same press again, on a message already in the reply, does nothing.
	await owner.sendNow(session.id, queued[1]?.id)
	thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.liveInputs).toHaveLength(1)
	expect(thread?.queuedItems).toHaveLength(2)
	expect(thread?.running).toBe(true)
	// Once the model reads them they are ordinary messages in the transcript.
	writeFileSync(join(directory, 'delivery'), 'deliver')
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, pending.id, { outcome: 'approve' })
	await settled
	thread = (await owner.openConversation(project.id, session.id)).thread
	expect(
		thread?.messages.filter((message) => message.role === 'user').map((message) => message.text),
	).toEqual(expect.arrayContaining(['Original request', 'Second waiting']))
})

it('send now with no id takes the oldest waiting message into the running reply', async () => {
	const { owner, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'One')
	owner.send(session.id, 'Two')
	await owner.sendNow(session.id)
	const thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.liveInputs.map((item) => item.prompt)).toEqual(['One'])
	expect(thread?.queuedItems.map((item) => item.prompt)).toEqual(['Two'])
})

it('send now stops the reply and runs the message when the live input scope is closed', async () => {
	const { owner, recorded, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'Held')
	// The engine says it cannot take a message in now.
	writeFileSync(join(directory, 'mode'), 'closed')
	const next = permission()
	await owner.sendNow(session.id)
	await next
	expect(
		recorded
			.filter((event) => event.kind === 'prompt' && event.sessionId === session.id)
			.map((event) => (event.kind === 'prompt' ? event.prompt : '')),
	).toEqual(['Original request', 'Held'])
})

const promptsOf = (recorded: DesktopEvent[], sessionId: string) =>
	recorded
		.filter((event) => event.kind === 'prompt' && event.sessionId === sessionId)
		.map((event) => (event.kind === 'prompt' ? event.prompt : ''))

it('send now keeps every waiting message, under its own id and in order, when the engine closes the scope half way', async () => {
	const { owner, recorded, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'A waiting')
	owner.send(session.id, 'B waiting')
	owner.send(session.id, 'C waiting')
	const before = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	// The first read of the scope finds it open; the engine closes it before the next.
	writeFileSync(join(directory, 'mode'), 'closes-after-first-status')
	const next = permission()
	await owner.sendNow(session.id, before[1]?.id)
	await next
	// The message started once, nothing was copied to the end, and what was behind it still waits in order.
	expect(promptsOf(recorded, session.id)).toEqual(['Original request', 'B waiting'])
	const thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread?.queuedItems.map((item) => [item.id, item.prompt])).toEqual([
		[before[0]?.id, 'A waiting'],
		[before[2]?.id, 'C waiting'],
	])
	expect(thread?.liveInputs).toEqual([])
})

it('send now never lets a message behind the chosen one start first when the reply ends during the hand-over', async () => {
	const { owner, recorded, permission, directory } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'A waiting')
	owner.send(session.id, 'B waiting')
	owner.send(session.id, 'C waiting')
	const before = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	// The reply ends in the moment the engine answers the first read of the scope.
	writeFileSync(join(directory, 'mode'), 'settles-on-status')
	const next = permission()
	await owner.sendNow(session.id, before[1]?.id)
	await next
	const prompts = promptsOf(recorded, session.id)
	expect(prompts[0]).toBe('Original request')
	// One message starts, it is not the one that waited behind the chosen one, and none ran twice.
	expect(prompts[1]).not.toBe('C waiting')
	expect(new Set(prompts).size).toBe(prompts.length)
	const thread = (await owner.openConversation(project.id, session.id)).thread
	const everything = [
		...prompts.slice(1),
		...(thread?.queuedItems.map((item) => item.prompt) ?? []),
		...(thread?.liveInputs.map((item) => item.prompt) ?? []),
	].sort()
	expect(everything).toEqual(['A waiting', 'B waiting', 'C waiting'])
})

it('send now after a stopped reply starts the waiting message without a new turn first', async () => {
	const { owner, recorded, wait, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'Held message')
	const settled = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	await owner.cancel(session.id)
	await settled
	// A stopped reply parks what waited; nothing started on its own.
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(1)
	const next = permission()
	await owner.sendNow(session.id)
	await next
	expect(
		recorded.filter((event) => event.kind === 'prompt' && event.sessionId === session.id),
	).toHaveLength(2)
})

it('send now refuses a message that already started or was removed', async () => {
	const { owner, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	await expect(owner.sendNow(session.id, 'gone')).rejects.toThrow('already started or was removed')
})

it('rewrites a waiting message in place, and refuses one that already started', async () => {
	const { owner, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Original request')
	await first
	owner.send(session.id, 'One')
	owner.send(session.id, 'Two')
	const before = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	owner.updateQueued(session.id, before[0]?.id ?? '', 'One, changed')
	const after = (await owner.openConversation(project.id, session.id)).thread?.queuedItems ?? []
	expect(after.map((item) => [item.id, item.prompt])).toEqual([
		[before[0]?.id, 'One, changed'],
		[before[1]?.id, 'Two'],
	])
	expect(() => owner.updateQueued(session.id, before[0]?.id ?? '', '  ')).toThrow('Enter a message')
	expect(() => owner.updateQueued(session.id, 'gone', 'x')).toThrow(
		'already started or was removed',
	)
})

it('refuses a live key for a conversation with no computer session as one that sent nothing', async () => {
	const { owner } = harness()
	await expect(
		owner.computerLiveInput('missing', 'screen', {
			kind: 'key',
			key: 'a',
			modifiers: [],
			expiresAt: Date.now() + 4000,
		}),
	).rejects.toBeInstanceOf(LiveInputNotSent)
})

it('refuses a live input the engine marks as refused before it sent anything as one that sent nothing, and nothing else', async () => {
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env },
		},
		() => {},
		undefined,
		undefined,
		undefined,
		undefined,
		undefined,
		{ screenTaskFullAccess: () => true },
	)
	operators.push(owner)
	let failure: unknown
	const conversations = (owner as unknown as { conversations: Map<string, unknown> }).conversations
	conversations.set('live', {
		computerSession: true,
		computerFullAccess: true,
		computerClosing: false,
		needsLoad: false,
		runtimeSessionId: 'runtime',
		client: {
			request: async () => {
				throw failure
			},
		},
	})
	const key = { kind: 'key', key: 'a', modifiers: [], expiresAt: Date.now() + 4000 } as const
	try {
		// The engine's refusal before its send carries its mark through the connection.
		failure = Object.assign(new Error('Invalid or expired live input.'), { notSent: true })
		await expect(owner.computerLiveInput('live', 'screen', key)).rejects.toBeInstanceOf(
			LiveInputNotSent,
		)
		// A lost connection, or a failure without that mark, may come after the input went out.
		for (const error of [
			new Error('The engine connection was lost.'),
			Object.assign(new Error('Invalid live input.'), { engineCode: 'other' }),
		]) {
			failure = error
			const outcome = await owner.computerLiveInput('live', 'screen', key).catch((e) => e)
			expect(outcome).toBe(error)
			expect(outcome).not.toBeInstanceOf(LiveInputNotSent)
		}
	} finally {
		conversations.delete('live')
	}
})

it("keeps a live click's window and process from the engine's answer only when both are well formed", () => {
	expect(readLiveInputReply({ status: 'sent', hwnd: 9, pid: 501 }, 'click')).toEqual({
		status: 'sent',
		hwnd: 9,
		pid: 501,
	})
	for (const reply of [
		{ status: 'sent', hwnd: 9 },
		{ status: 'sent', hwnd: 0, pid: 501 },
		{ status: 'sent', hwnd: 2 ** 32, pid: 501 },
		{ status: 'sent', hwnd: 9, pid: 2 ** 31 },
		{ status: 'sent', hwnd: '9', pid: 501 },
		{ status: 'sent', hwnd: 9.5, pid: 501 },
	])
		expect(readLiveInputReply(reply, 'click')).toEqual({ status: 'sent' })
	// Only a click names the window it went to.
	expect(readLiveInputReply({ status: 'sent', hwnd: 9, pid: 501 }, 'text')).toEqual({
		status: 'sent',
	})
	expect(readLiveInputReply({ status: 'refused', cause: 'visual_owner' }, 'text')).toEqual({
		status: 'refused',
		cause: 'visual_owner',
	})
	// A refusal without a plain cause word may have come after the input went out.
	expect(readLiveInputReply({ status: 'refused', cause: 'Private words' }, 'text')).toEqual({
		status: 'uncertain',
	})
	expect(readLiveInputReply({ status: 'uncertain', cause: 'drag_cut' }, 'drag')).toEqual({
		status: 'uncertain',
		cause: 'drag_cut',
	})
	expect(readLiveInputReply(undefined, 'key')).toEqual({ status: 'uncertain' })
	// A text that stopped partway says both how far it got and what stopped it.
	const part = { status: 'uncertain', cause: 'visual_owner', typed: 3 }
	expect(readLiveInputReply(part, 'text')).toEqual(part)
	expect(readLiveInputReply(part, 'key')).toEqual({ status: 'uncertain', cause: 'visual_owner' })
})
