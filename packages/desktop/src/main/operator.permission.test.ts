import { EventEmitter } from 'node:events'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { allowKey } from '../shared/conversation-allows.js'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { liveSelectionFeedback } from './control-session.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'
import { tmpRoot } from './test-temp-root.js'

const operators: Operator[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	vi.restoreAllMocks()
})

function harness(
	env?: NodeJS.ProcessEnv,
	directory?: string,
	fullAccess?: () => boolean,
	previewApplicationIcon?: (id: string, point: { x: number; y: number }) => Promise<boolean>,
) {
	const events = new EventEmitter()
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			...(env ? { env: { ...process.env, ...env } } : {}),
		},
		(event) => events.emit('update', event),
		directory,
		undefined,
		undefined,
		undefined,
		undefined,
		{ screenTaskFullAccess: fullAccess, previewApplicationIcon },
	)
	operators.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean): Promise<DesktopEvent> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (predicate(event)) {
					events.off('update', receive)
					resolve(event)
				}
			}
			events.on('update', receive)
		})
	const permission = async (): Promise<PermissionView> => {
		const event = await wait((event) => event.kind === 'permission')
		if (event.kind !== 'permission') throw new Error('Missing review')
		return event.request
	}
	return { owner, permission, wait, events }
}

it('passes a valid preview to the window and answers a reject with the written note', async () => {
	const preview = { path: '/work/a.ts', before: 'one\n', after: 'two\n' }
	const { owner, permission, wait } = harness({ FIXTURE_PREVIEW: JSON.stringify(preview) })
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	expect(review.calls[0]?.preview).toEqual(preview)
	const ended = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, review.id, {
		outcome: 'reject',
		feedback: 'The user declined this change and said: use tabs',
	})
	await ended
	// The fixture echoes the note as the assistant's reply, so the round trip reached the wire.
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1),
	).toMatchObject({
		role: 'assistant',
		text: 'Declined: The user declined this change and said: use tabs',
	})
})

it('carries the agent’s always-ask mark to the window, and sends none for an ordinary call', async () => {
	for (const [env, marked] of [
		[{ FIXTURE_ALWAYS_ASK: '1' }, true],
		[undefined, false],
	] as const) {
		const { owner, permission } = harness(env)
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const asked = permission()
		owner.send(session.id, 'Change it')
		const review = await asked
		expect(review.calls[0]?.alwaysAsk).toBe(marked ? true : undefined)
		owner.respondPermission(session.id, review.id, { outcome: 'approve' })
	}
})

it('drops a malformed preview instead of showing it, and refuses an over-long or misplaced note', async () => {
	const { owner, permission } = harness({
		FIXTURE_PREVIEW: JSON.stringify({ path: '/work/a.ts', before: 7, after: 'two' }),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	expect(review.calls[0]?.preview).toBeUndefined()
	expect(() =>
		owner.respondPermission(session.id, review.id, {
			outcome: 'reject',
			feedback: 'x'.repeat(4001),
		}),
	).toThrow('under 4,000')
	expect(() =>
		owner.respondPermission(session.id, review.id, {
			outcome: 'approve',
			feedback: 'sneaky',
		} as never),
	).toThrow('Invalid approval')
	// Neither refusal consumed the request: it is still answerable.
	owner.respondPermission(session.id, review.id, { outcome: 'approve' })
})

it('never tells the agent to allow everything: an old blanket yes is one plain yes', async () => {
	const { owner, permission, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	const ended = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
	await ended
	// The fixture echoes the outcome it received, so a blanket yes would read differently.
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1),
	).toMatchObject({ role: 'assistant', text: 'Approved answer' })
	// The request is answered once: a second answer finds nothing pending.
	expect(() => owner.respondPermission(session.id, review.id, { outcome: 'approve' })).toThrow(
		'no longer pending',
	)
})

const prefix = { kind: 'prefix', tool: 'bash', prefix: 'git status' } as const

it.each(['takes', 'refuses'])(
	'hands a kept allowance to an engine that %s it before the call is answered, and can take it back',
	async (engine) => {
		const { owner, permission, wait } = harness({
			FIXTURE_COMPUTER_CALLS: JSON.stringify([
				{ name: 'bash', input: { command: 'git status' }, isDestructive: false, allows: [prefix] },
			]),
		})
		vi.spyOn(RuntimeClient.prototype, 'supportsConversationAllows').mockReturnValue(true)
		const told: unknown[] = []
		const order: string[] = []
		const outcomes: unknown[] = []
		// The engine's reply to the allowance waits until the case has looked.
		let reply: () => void = () => undefined
		const held = new Promise<void>((done) => {
			reply = done
		})
		let reached: () => void = () => undefined
		const sent = new Promise<void>((done) => {
			reached = done
		})
		const request = RuntimeClient.prototype.request
		vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
			this: RuntimeClient,
			method,
			params,
			timeout,
		) {
			if (method !== 'namzu/session/conversation-allows')
				return await request.call(this, method, params, timeout)
			told.push((params as { allows: unknown }).allows)
			order.push('allows')
			reached()
			await held
			if (engine === 'refuses') throw new Error('Not kept.')
			return {}
		})
		const answer = RuntimeClient.prototype.answer
		vi.spyOn(RuntimeClient.prototype, 'answer').mockImplementation(function (
			this: RuntimeClient,
			...args
		) {
			order.push('answer')
			outcomes.push((args[1] as { outcome: string }).outcome)
			return answer.apply(this, args)
		})
		const project = await owner.openProject(process.cwd())
		const session = await owner.newConversation(project.id)
		const asked = permission()
		owner.send(session.id, 'Look at the tree')
		const review = await asked
		const ended = wait(
			(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
		)
		owner.respondPermission(session.id, review.id, { outcome: 'approve', remember: true })
		await sent
		await new Promise((done) => setImmediate(done))
		// Nothing is answered while the engine has neither taken nor refused the allowance.
		expect(order).toEqual(['allows'])
		reply()
		await ended
		expect(order).toEqual(['allows', 'answer'])
		// One plain yes either way, never the engine's blanket one.
		expect(outcomes).toEqual(['approve'])
		expect(told).toEqual([[prefix]])
		const listed = async () =>
			(await owner.openConversation(project.id, session.id)).thread?.conversationAllows ?? []
		// One the engine refused is not listed as in force: the next such call asks.
		expect(await listed()).toEqual(engine === 'takes' ? [prefix] : [])
		if (engine === 'refuses') return
		await owner.removeConversationAllow(session.id, allowKey(prefix))
		expect(told).toEqual([[prefix], []])
		expect(await listed()).toEqual([])
	},
)

it('refuses a note on allow for this conversation without consuming the request', async () => {
	const { owner, permission } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	expect(() =>
		owner.respondPermission(session.id, review.id, {
			outcome: 'approve_all',
			feedback: 'sneaky',
		} as never),
	).toThrow('Invalid approval')
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
})

const computerCall = (extra: Record<string, unknown> = {}) => ({
	computer: { app: 'Notepad' },
	...extra,
})

it('isolates a computer session from chat, drafts and earlier app grants, sharing only the model', async () => {
	const directory = tmpRoot('namzu-computer-session-')
	onTestFinished(() =>
		rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
	)
	const env = {
		FIXTURE_COMPUTER_SESSION: '1',
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
	}
	const { owner, permission, wait } = harness(env, directory)
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	const project = await owner.openProject(process.cwd())
	const chat = await owner.newConversation(project.id)
	await owner.selectProvider(chat.id, 'fixture', 'chosen-model')
	const grant = async (id: string) => {
		const asked = permission()
		await owner.send(id, 'Open Notepad')
		const review = await asked
		expect(review).toMatchObject({ sessionId: id, appRequest: { apps: ['Notepad'] } })
		const ended = wait(
			(event) => event.kind === 'state' && event.sessionId === id && !event.running,
		)
		owner.respondPermission(id, review.id, { outcome: 'approve_all' })
		await ended
	}
	await grant(chat.id)
	const control = await owner.newComputerSession(project.id, chat.id)
	expect(control.id).not.toBe(chat.id)
	expect(owner.isComputerSession(control.id)).toBe(true)
	expect(request).toHaveBeenCalledWith('namzu/providers/select', {
		sessionId: control.id,
		provider: 'fixture',
		model: 'chosen-model',
	})
	expect(() => owner.send(control.id, 'Open', { permissionMode: 'bypass' })).toThrow(/permission/)
	await grant(control.id)
	owner.saveDraft(control.id, 'Only in the floating bar')
	expect((await owner.listConversations(project.id)).map((row) => row.id)).toEqual([chat.id])
	expect(owner.usageConversations(project.id).map((row) => row.id)).toEqual([chat.id])
	expect(owner.exportConversations().map((row) => row.id)).toEqual([chat.id])
	expect(owner.conversationUnread().ids).not.toContain(control.id)
	expect(readFileSync(join(directory, 'desktop-conversations.json'), 'utf8')).not.toContain(
		control.id,
	)
	const next = harness(env, directory).owner
	expect(next.savedConversationViews([chat.id, control.id]).map((row) => row.id)).toEqual([chat.id])
	await owner.closeComputerSession(control.id)
	expect(owner.isComputerSession(control.id)).toBe(false)
	expect(request).toHaveBeenCalledWith('namzu/computer/session', {
		sessionId: control.id,
		action: 'close',
	})
	expect(owner.computerApps(chat.id).granted).toEqual(['Notepad'])
})

it('answers a pointer preview only on the active private session and rechecks it after paint', async () => {
	let painted!: (ok: boolean) => void
	const paint = new Promise<boolean>((resolve) => {
		painted = resolve
	})
	const preview = vi.fn(() => paint)
	const { owner, permission, wait } = harness(
		{ FIXTURE_COMPUTER_SESSION: '1', FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]) },
		undefined,
		undefined,
		preview,
	)
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	const project = await owner.openProject(process.cwd())
	const chat = await owner.newConversation(project.id)
	const control = await owner.newComputerSession(project.id)
	const index = request.mock.calls.findIndex(([method]) => method === 'namzu/computer/session')
	const client = request.mock.contexts[index] as RuntimeClient
	const answer = vi.spyOn(client, 'answer')
	const previewRequest = (id: number, sessionId: string, kind = 'move') =>
		client.emit('frame', {
			method: 'namzu/session/preview-app-icon',
			id,
			params: {
				sessionId,
				kind,
				x: -10.5,
				y: 77,
			},
		})
	previewRequest(1, control.id)
	expect(answer).toHaveBeenCalledWith(1, { painted: false })
	const pending = permission()
	await owner.send(control.id, 'Open Notepad')
	const review = await pending
	previewRequest(2, chat.id)
	previewRequest(3, control.id, 'control')
	expect(preview).not.toHaveBeenCalled()
	previewRequest(4, control.id)
	expect(preview).toHaveBeenCalledExactlyOnceWith(control.id, { x: -10.5, y: 77 })
	const idle = wait((e) => e.kind === 'state' && e.sessionId === control.id && !e.running)
	owner.respondPermission(control.id, review.id, { outcome: 'reject' })
	await idle
	painted(true)
	await paint
	expect(answer).toHaveBeenCalledWith(4, { painted: false })
})

it('sends a scoped center only to the live computer extension and never reuses it on another turn', async () => {
	const { owner, wait } = harness({ FIXTURE_COMPUTER_SESSION: '1' })
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	const chat = await owner.newConversation(project.id)
	const point = {
		x: -64,
		y: 132,
		expiresAt: Date.now() + 5000,
		screenId: 'remote',
		current: () => true,
	}
	const prompt = 'Click "Overview".'
	const rpc = vi.spyOn(RuntimeClient.prototype, 'request')
	expect(() => owner.send(chat.id, prompt, undefined, point)).toThrow(/screen target/)
	expect(() =>
		owner.send(control.id, prompt, undefined, { ...point, current: () => false }),
	).toThrow(/screen target/)
	const done = () => wait((e) => e.kind === 'state' && e.sessionId === control.id && !e.running)
	const finished = done()
	rpc.mockResolvedValueOnce({ stopReason: 'end_turn' })
	await owner.send(control.id, prompt, { permissionMode: 'prompt' }, point)
	await finished
	expect(rpc).toHaveBeenCalledWith(
		'namzu/computer/live-select',
		{
			sessionId: control.id,
			screenId: 'remote',
			prompt,
			livePoint: { x: -64, y: 132, expiresAt: point.expiresAt },
		},
		0,
	)
	expect(rpc.mock.calls.some(([m]) => m === 'session/prompt')).toBe(false)
	const pair = 'Click "Bold".\nClick "Italic".'
	const second = { x: -20, y: 139 }
	const paired = done()
	rpc.mockResolvedValueOnce({ stopReason: 'end_turn' })
	await owner.send(
		control.id,
		pair,
		{ permissionMode: 'prompt' },
		{ ...point, following: [second] },
	)
	await paired
	second.y = 0
	expect(rpc).toHaveBeenCalledWith(
		'namzu/computer/live-select',
		{
			sessionId: control.id,
			screenId: 'remote',
			prompt: pair,
			livePoint: { x: -64, y: 132, expiresAt: point.expiresAt, following: [{ x: -20, y: 139 }] },
		},
		0,
	)
	const next = done()
	rpc.mockResolvedValueOnce({ stopReason: 'end_turn' })
	await owner.send(control.id, 'Open Notes.')
	await next
	expect(rpc.mock.calls.filter(([m]) => m === 'namzu/computer/live-select')).toHaveLength(2)
	const ordinary = rpc.mock.calls.find(([m]) => m === 'session/prompt')?.[1]
	expect(ordinary).toMatchObject({ prompt: 'Open Notes.' })
	expect(ordinary).not.toHaveProperty('livePoint')
	expect(ordinary).not.toHaveProperty('screenId')
})

it('ends a refused live selection safely after a successful turn, without fallback or retry', async () => {
	const { owner, wait, events } = harness({ FIXTURE_COMPUTER_SESSION: '1' })
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	const point = {
		x: 4,
		y: 8,
		expiresAt: Date.now() + 5000,
		screenId: 'remote',
		current: () => true,
	}
	const rpc = vi.spyOn(RuntimeClient.prototype, 'request')
	const seen: DesktopEvent[] = []
	events.on('update', (event: DesktopEvent) => seen.push(event))
	const turn = async (prompt: string, target?: typeof point) => {
		rpc.mockClear()
		seen.length = 0
		const done = wait((e) => e.kind === 'state' && e.sessionId === control.id && !e.running)
		await owner.send(control.id, prompt, { permissionMode: 'prompt' }, target)
		await done
	}
	const sent = () =>
		rpc.mock.calls
			.map(([method]) => method)
			.filter((method) =>
				['namzu/computer/live-select', 'session/prompt', 'namzu/sessions/retry-last-turn'].includes(
					method,
				),
			)
	const ends = () =>
		seen.flatMap((e) => (e.kind === 'update' && e.update.kind === 'turn_ended' ? [e.update] : []))

	rpc.mockResolvedValueOnce({ stopReason: 'end_turn' })
	await turn('Click "Bold".', point)

	const raw = 'The live click label requires review.'
	rpc.mockRejectedValueOnce(new Error(raw))
	await turn('Click "Italic".', point)
	const error = liveSelectionFeedback(new Error(raw), false)
	expect(error).toBeDefined()
	expect(ends()).toEqual([{ kind: 'turn_ended', stopReason: 'error', error }])
	// The prompt event is the person's own message; nothing else may repeat its label.
	const reported = JSON.stringify(seen.filter((e) => e.kind !== 'prompt'))
	expect(reported).not.toContain('Italic')
	expect(reported).not.toContain(raw)
	expect(sent()).toEqual(['namzu/computer/live-select'])

	rpc.mockResolvedValueOnce({ stopReason: 'end_turn' })
	await turn('Open Notes.')
	expect(sent()).toEqual(['session/prompt'])
	expect(ends()).toEqual([{ kind: 'turn_ended', stopReason: 'end_turn' }])
})

it('honours a confirmed full access session for the bar only and checks revocation on every turn', async () => {
	let enabled = true
	const { owner, events, wait, permission } = harness(
		{
			FIXTURE_COMPUTER_SESSION: '1',
			FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
		},
		undefined,
		() => enabled,
	)
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	expect(request).toHaveBeenCalledWith('namzu/computer/session', {
		sessionId: control.id,
		action: 'open',
		fullAccess: true,
	})
	const cards: string[] = []
	const answer = vi.spyOn(RuntimeClient.prototype, 'answer')
	events.on('update', (e: DesktopEvent) => {
		if (e.kind === 'permission') cards.push(e.request.sessionId)
	})
	const finished = wait((e) => e.kind === 'state' && e.sessionId === control.id && !e.running)
	await owner.send(control.id, 'Open Notepad')
	await finished
	expect(cards).toEqual([])
	expect(answer).toHaveBeenCalledWith(expect.anything(), {
		outcome: 'approve',
	})
	expect(owner.computerApps(control.id).granted).toEqual([])
	const chat = await owner.newConversation(project.id)
	const pending = permission()
	await owner.send(chat.id, 'Open Notepad')
	const review = await pending
	expect(review.sessionId).toBe(chat.id)
	owner.respondPermission(chat.id, review.id, { outcome: 'reject' })
	enabled = false
	expect(() => owner.send(control.id, 'Open Notepad')).toThrow(/Full access ended/)
	await owner.closeComputerSession(control.id)
})

it.each([
	['a send', computerCall({ computer: { app: 'Notepad', consequence: 'presses ctrl+enter' } })],
	['a deletion', computerCall({ computer: { app: 'Notepad', consequence: 'presses Delete' } })],
	[
		'a payment by place',
		computerCall({ computer: { app: 'Notepad', consequence: 'acts on what is at that point' } }),
	],
	[
		'a batch that holds one',
		computerCall({
			computer: { app: 'Notepad', consequence: 'presses ENTER' },
			input: { type: 'batch', actions: [] },
		}),
	],
	// The window list changed between the engine's judgement and the card's words.
	['a step the engine marked and the card cannot name', computerCall({ alwaysAsk: true })],
])('draws one card for %s under the bar’s full access, and waits for it', async (_, call) => {
	const { owner, events, wait, permission } = harness(
		{ FIXTURE_COMPUTER_SESSION: '1', FIXTURE_COMPUTER_CALLS: JSON.stringify([call]) },
		undefined,
		() => true,
	)
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	const answer = vi.spyOn(RuntimeClient.prototype, 'answer')
	let cards = 0
	events.on('update', (e: DesktopEvent) => {
		if (e.kind === 'permission') cards += 1
	})
	const asked = permission()
	const finished = wait((e) => e.kind === 'state' && e.sessionId === control.id && !e.running)
	await owner.send(control.id, 'Do it')
	const review = await asked
	// Nothing is answered for the person.
	expect(answer).not.toHaveBeenCalled()
	owner.respondPermission(control.id, review.id, { outcome: 'approve' })
	await finished
	expect(cards).toBe(1)
	expect(answer).toHaveBeenCalledTimes(1)
})

it('requires the engine to acknowledge full access before the bar can operate', async () => {
	const { owner } = harness(
		{ FIXTURE_COMPUTER_SESSION: '1', FIXTURE_OLD_COMPUTER: '1' },
		undefined,
		() => true,
	)
	const project = await owner.openProject(process.cwd())
	await expect(owner.newComputerSession(project.id)).rejects.toThrow('matching Namzu engine')
	expect(await owner.listConversations(project.id)).toEqual([])
})

it('stops the pending computer request on close and releases its session once', async () => {
	const { owner, permission } = harness({ FIXTURE_COMPUTER_SESSION: '1' })
	const request = vi.spyOn(RuntimeClient.prototype, 'request')
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	const asked = permission()
	await owner.send(control.id, 'Open Notepad')
	await asked
	expect(owner.needsYou()).toEqual([])
	await Promise.all([
		owner.closeComputerSession(control.id),
		owner.closeComputerSession(control.id),
	])
	expect(request).toHaveBeenCalledWith('session/cancel', { sessionId: control.id })
	expect(
		request.mock.calls.filter(
			([method, params]) => method === 'namzu/computer/session' && params?.action === 'close',
		),
	).toHaveLength(1)
	expect(owner.isComputerSession(control.id)).toBe(false)
})

it('releases the local computer session even if the engine fails to acknowledge close', async () => {
	const { owner } = harness({ FIXTURE_COMPUTER_SESSION: '1' })
	const project = await owner.openProject(process.cwd())
	const control = await owner.newComputerSession(project.id)
	vi.spyOn(RuntimeClient.prototype, 'request').mockRejectedValueOnce(new Error('Disconnected'))
	await expect(owner.closeComputerSession(control.id)).rejects.toThrow('Disconnected')
	expect(owner.isComputerSession(control.id)).toBe(false)
})

it.each(['', 'refused'])(
	'requires an explicit ephemeral handshake before sending (%s)',
	async (support) => {
		const { owner } = harness({ FIXTURE_COMPUTER_SESSION: support })
		const project = await owner.openProject(process.cwd())
		await expect(owner.newComputerSession(project.id)).rejects.toThrow(/updated|temporary/)
		expect(await owner.listConversations(project.id)).toEqual([])
	},
)

it('asks once about an application, keeps the yes for the conversation, and answers its later actions itself', async () => {
	const { owner, permission, wait, events } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Open Notepad')
	const review = await asked
	// A question about the application, not about one click.
	expect(review.appRequest).toEqual({ apps: ['Notepad'] })
	const ended = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
	await ended
	// The engine got one plain yes: its own "approve all" is never set by this question.
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1),
	).toMatchObject({ text: 'Approved answer' })
	expect(owner.computerApps(session.id)).toEqual({ granted: ['Notepad'], used: ['Notepad'] })

	// The next action in the same application raises no card at all.
	let cards = 0
	events.on('update', (event: DesktopEvent) => {
		if (event.kind === 'permission') cards++
	})
	const second = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.send(session.id, 'Type hello')
	await second
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1),
	).toMatchObject({ text: 'Approved answer' })
	expect(cards).toBe(0)
})

it('lists an application the person took back, and asks about it again', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Open Notepad')
	const review = await first
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
	await wait((event) => event.kind === 'state' && !event.running)
	expect(owner.revokeComputerApp(session.id, 'notepad').granted).toEqual([])
	const again = permission()
	owner.send(session.id, 'Type hello')
	expect((await again).appRequest).toEqual({ apps: ['Notepad'] })
	owner.respondPermission(session.id, (await again).id, { outcome: 'reject' })
})

it('answers Allow once for this action only and keeps nothing', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Open Notepad')
	const review = await asked
	owner.respondPermission(session.id, review.id, { outcome: 'approve' })
	await wait((event) => event.kind === 'state' && !event.running)
	expect(owner.computerApps(session.id).granted).toEqual([])
})

it('tells the agent why an application was refused, and never grants it', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Open Notepad')
	const review = await asked
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, review.id, { outcome: 'reject' })
	await ended
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1)?.text,
	).toContain('did not allow Namzu to use Notepad')
	expect(owner.computerApps(session.id).granted).toEqual([])
})

it('keeps the ordinary card for an action that closes or deletes, even in an allowed application', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([
			computerCall({ computer: { app: 'Notepad', consequence: 'presses ALT+F4' } }),
		]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Close it')
	const review = await first
	// Not an application question: it is about this action.
	expect(review.appRequest).toBeUndefined()
	expect(review.calls[0]?.computer?.consequence).toBe('presses ALT+F4')
	owner.respondPermission(session.id, review.id, { outcome: 'approve' })
	await wait((event) => event.kind === 'state' && !event.running)
})

it('never lets the agent into Namzu’s own window', async () => {
	const { owner, permission } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall({ computer: { app: 'Namzu' } })]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click Accept')
	const review = await asked
	expect(review.appRequest).toBeUndefined()
	owner.respondPermission(session.id, review.id, { outcome: 'reject' })
	// Nothing about Namzu itself was granted or listed as an application the agent may drive.
	expect(owner.computerApps(session.id).granted).toEqual([])
})

const braveCall = (extra: Record<string, unknown> = {}) =>
	computerCall({ computer: { app: 'brave-browser', browserAsk: ['brave-browser'] }, ...extra })

it('asks once about a browser the engine will ask about, in the browser’s words, and its yes covers the conversation', async () => {
	const { owner, permission, wait, events } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([braveCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click in Brave')
	const review = await asked
	expect(review.appRequest).toEqual({ apps: ['Brave'], browser: true })
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
	await ended
	expect(owner.computerApps(session.id).granted).toEqual(['Brave'])
	// The next action in this browser raises no card of Desktop's.
	let cards = 0
	events.on('update', (event: DesktopEvent) => {
		if (event.kind === 'permission') cards++
	})
	const second = wait((event) => event.kind === 'state' && !event.running)
	owner.send(session.id, 'Click again')
	await second
	expect(cards).toBe(0)
})

it('tells the agent not now for a browser and grants nothing', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([braveCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click in Brave')
	const review = await asked
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, review.id, { outcome: 'reject' })
	await ended
	expect(
		(await owner.openConversation(project.id, session.id)).thread?.messages.at(-1)?.text,
	).toContain('not now to clicking and typing in Brave for this action')
	expect(owner.computerApps(session.id).granted).toEqual([])
})

it('keeps the ordinary card for a browser the engine will not ask about', async () => {
	const { owner, permission } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([computerCall({ computer: { app: 'brave-browser' } })]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Look at Brave')
	const review = await asked
	expect(review.appRequest).toEqual({ apps: ['Brave'] })
	owner.respondPermission(session.id, review.id, { outcome: 'reject' })
})

it('reports an unanswered browser approval when the conversation is idle', async () => {
	vi.spyOn(RuntimeClient.prototype, 'start').mockResolvedValue()
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async (method) => {
		if (method === 'namzu/project/status') return { trusted: true }
		if (method === 'session/new') return { sessionId: 'idle-session' }
		throw new Error(`Unexpected request ${method}`)
	})
	const { owner, events } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const { client, runtimeSessionId } = (
		owner as unknown as {
			session(id: string): { client: RuntimeClient; runtimeSessionId: string }
		}
	).session(session.id)
	const answer = vi.spyOn(client, 'answer').mockImplementation(() => {})
	const onEvent = vi.fn()
	events.on('update', onEvent)
	client.emit('frame', {
		id: 'idle-browser-approval',
		method: 'session/request_permission',
		params: {
			sessionId: runtimeSessionId,
			toolCalls: [{ name: 'browser_window', input: { app: 'Chrome' }, alwaysAsk: true }],
		},
	})
	expect(answer).toHaveBeenCalledWith('idle-browser-approval', {
		outcome: 'reject',
		feedback: expect.stringContaining('the approval request for this call could not be shown'),
	})
	expect(onEvent).not.toHaveBeenCalled()
	expect(owner.computerApps(session.id).granted).toEqual([])
})

it('draws the engine’s browser question once, and a yes to it also allows the application', async () => {
	const { owner, permission, wait, events } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([
			{ name: 'browser_window', input: { app: 'brave-browser' }, alwaysAsk: true },
		]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click in Brave')
	const review = await asked
	expect(review.appRequest).toBeUndefined()
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, review.id, { outcome: 'approve' })
	await ended
	expect(owner.computerApps(session.id).granted).toEqual(['Brave'])
	// Asked again in the same conversation: the person's yes answers it, no second card.
	let cards = 0
	events.on('update', (event: DesktopEvent) => {
		if (event.kind === 'permission') cards++
	})
	const again = wait((event) => event.kind === 'state' && !event.running)
	owner.send(session.id, 'And again')
	await again
	expect(cards).toBe(0)
	// Taken back, it is asked again.
	owner.revokeComputerApp(session.id, 'Brave')
	const third = permission()
	owner.send(session.id, 'Once more')
	const card = await third
	expect(card.calls[0]?.name).toBe('browser_window')
	owner.respondPermission(session.id, card.id, { outcome: 'reject' })
})

it('asks again for a named window of a browser the person already allowed', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([
			{
				name: 'browser_window',
				input: { app: 'brave-browser', windowId: '0x32b09ae' },
				alwaysAsk: true,
			},
		]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const first = permission()
	owner.send(session.id, 'Open the issue')
	const card = await first
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, card.id, { outcome: 'approve' })
	await ended
	expect(owner.computerApps(session.id).granted).toEqual(['Brave'])
	// A yes to one window is not the engine's answer for the next window: it is drawn again.
	const second = permission()
	owner.send(session.id, 'And the next one')
	const again = await second
	expect(again.calls[0]?.name).toBe('browser_window')
	owner.respondPermission(session.id, again.id, { outcome: 'reject' })
})

it('forgets the open browser and application cards of a turn that was stopped', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([braveCall()]),
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click in Brave')
	await asked
	const held = owner as unknown as {
		conversations: Map<string, { turn: { permissions: ReadonlyMap<string, unknown> } }>
	}
	const prompts = () => held.conversations.get(session.id)?.turn.permissions.size
	expect(prompts()).toBe(1)
	const ended = wait((event) => event.kind === 'permission-cleared')
	await owner.cancel(session.id)
	await ended
	expect(prompts()).toBe(0)
})

it('tells the engine when the person takes a browser back, so both sides drop the yes', async () => {
	const { owner, permission, wait } = harness({
		FIXTURE_COMPUTER_CALLS: JSON.stringify([braveCall()]),
		FIXTURE_REVOKE_BROWSER: '1',
	})
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Click in Brave')
	const review = await asked
	const ended = wait((event) => event.kind === 'state' && !event.running)
	owner.respondPermission(session.id, review.id, { outcome: 'approve_all' })
	await ended
	const client = (
		owner as unknown as {
			session(id: string): {
				client: { request(method: string, params: unknown): Promise<unknown> }
			}
		}
	).session(session.id).client
	const request = vi.spyOn(client, 'request')
	owner.revokeComputerApp(session.id, 'Brave')
	expect(owner.computerApps(session.id).granted).toEqual([])
	expect(request).toHaveBeenCalledWith(
		'namzu/session/revoke-browser',
		expect.objectContaining({ app: 'Brave' }),
		expect.anything(),
	)
	// Revoking an application that was never a browser yes sends the engine nothing.
	request.mockClear()
	owner.revokeComputerApp(session.id, 'Notepad')
	expect(request).not.toHaveBeenCalled()
})

it('closes an open approval card the moment the reply is told to stop, not when the reply settles', async () => {
	// The engine keeps the reply open while it winds down: the card must not wait for that.
	const { owner, permission } = harness({ FIXTURE_CANCEL_KEEPS_PROMPT: '1' })
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	await owner.cancel(session.id)
	const thread = (await owner.openConversation(project.id, session.id)).thread
	expect(thread).toMatchObject({ running: true, permissions: [] })
	// The stop still remembers which call was waiting, so the closing line can say it never ran.
	expect(thread?.unanswered?.calls.length).toBeGreaterThan(0)
	// Answering a card the engine no longer waits on reaches nothing and says so.
	expect(() => owner.respondPermission(session.id, review.id, { outcome: 'approve' })).toThrow(
		'no longer pending',
	)
})

it('numbers the events a window applies in one unbroken row, and leaves the list-only notices out of it', async () => {
	const { owner, permission, wait } = harness()
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = permission()
	owner.send(session.id, 'Change it')
	const review = await asked
	// A window applies the list-only notice elsewhere; it must not leave a hole in the thread's row.
	await owner.renameConversation(session.id, 'Renamed mid-reply')
	const ended = wait(
		(event) => event.kind === 'state' && event.sessionId === session.id && !event.running,
	)
	owner.respondPermission(session.id, review.id, { outcome: 'approve' })
	await ended
	const thread = (await owner.openConversation(project.id, session.id)).thread
	// Main's own count is the row a window must follow: renaming added nothing to it.
	const before = thread?.revision ?? 0
	await owner.renameConversation(session.id, 'Renamed again')
	expect((await owner.openConversation(project.id, session.id)).thread?.revision).toBe(before)
})
