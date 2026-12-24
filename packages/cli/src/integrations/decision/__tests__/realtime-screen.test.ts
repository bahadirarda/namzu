import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseScreenOperator, computerDecisionConfig } from '../../computer-use/task-routing.js'
import { PROVIDER_REGISTRY } from '../../providers/registry.js'
import { maybeCreateDecisionModel } from '../model.js'
import { exchangeDataChannel } from '../realtime-peer.js'
import { ScreenTaskDeclined, classifyScreenTask, signalScreenSession } from '../realtime-screen.js'
import { createSubscriptionRoute } from '../subscription.js'

vi.mock('../realtime-peer.js', () => ({ exchangeDataChannel: vi.fn() }))
const peer = vi.mocked(exchangeDataChannel)
const credential = (plan = 'plus') => ({
	accessToken: `header.${Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_plan_type: plan } })).toString('base64url')}.sig`,
	accountId: 'fake-account',
})
const request = () => ({
	signal: new AbortController().signal,
	system: 'Only classify',
	user: 'short brief',
	schema: {},
	maxTokens: 48,
})
const answer = { session: { id: 'session1' }, transport: { type: 'webrtc', sdp: 'answer' } }
const created = { type: 'session.created', session: answer.session }
const yes = { text: JSON.stringify({ answers: { q1: { answer: 'yes', confidence: 'high' } } }) }
const commands = (text: string) => ({
	type: 'computer.commands',
	updates: [{ op: 'ready', command: { type: 'computer.text', text } }],
})

function mockExchange(events: unknown[], status = 201, body: unknown = answer) {
	const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json(body, { status }))
	vi.stubGlobal('fetch', post)
	peer.mockImplementationOnce(async ({ signalOffer, onEvent }) => {
		expect(await signalOffer('offer')).toBe('answer')
		for (const event of events) {
			const result = onEvent(event)
			if (result !== undefined) return result
		}
		throw new Error('No result')
	})
	return post
}
afterEach(() => {
	vi.unstubAllGlobals()
	vi.clearAllMocks()
	vi.useRealTimers()
})

it.each([undefined, 'What is visible?'])(
	'signals inspect only for an explicitly enabled screen session (brief=%s)',
	async (brief) => {
		const post = vi.fn(async (_url: string, _init: RequestInit) =>
			Response.json(answer, { status: 201 }),
		)
		vi.stubGlobal('fetch', post)
		const signal = new AbortController().signal
		for (const options of [{ inspect: true } as const, undefined]) {
			await expect(
				signalScreenSession(credential(), 'offer', signal, 'Computer controls', brief, options),
			).resolves.toEqual({ id: 'session1', sdp: 'answer' })
			const body = JSON.parse(String(post.mock.calls.at(-1)?.[1].body))
			expect(body.transport).toEqual({ type: 'webrtc', dcid: 0, sdp: 'offer' })
			// A session that may look closer also asks for the timing of the frames it is sent.
			expect(Object.keys(body.session).sort()).toEqual(
				options
					? ['computer', 'context', 'frame_telemetry', 'input', 'type']
					: ['computer', 'context', 'input', 'type'],
			)
			expect(body.session.frame_telemetry).toBe(options ? true : undefined)
			expect(body.session.context).toBe('Computer controls')
			expect(body.session.computer).not.toHaveProperty('language')
			expect(body.session.input).toEqual(
				brief
					? [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: brief }] }]
					: [],
			)
			if (options) expect(body.session.computer).toHaveProperty('inspect', true)
			else expect(body.session.computer).not.toHaveProperty('inspect')
		}
		expect(post).toHaveBeenCalledTimes(2)
		expect(peer).not.toHaveBeenCalled()
	},
)

it('sends what is kept of the memory beside the context, and only then', async () => {
	const post = vi.fn(async (_url: string, _init: RequestInit) =>
		Response.json(answer, { status: 201 }),
	)
	vi.stubGlobal('fetch', post)
	const signal = new AbortController().signal
	const memory = { history: { id: 'history' }, state_snapshot: { revision: 2 } }
	await signalScreenSession(credential(), 'offer', signal, 'Computer controls', undefined, {
		memory,
	})
	const { session } = JSON.parse(String(post.mock.calls[0]?.[1].body))
	expect(session.history).toEqual(memory.history)
	expect(session.state_snapshot).toEqual(memory.state_snapshot)
})

it.each([
	['invalid_session', 'Unsupported field in session.history.', true],
	['invalid_session', 'Unsupported field in session.state_snapshot.', true],
	['invalid_session', 'Unsupported field in session.context.', false],
	['invalid_request', 'Unsupported field in session.history.', false],
])('says whether a refused offer (%s, %s) was for its history', async (code, message, history) => {
	mockExchange([], 400, { error: { code, message } })
	const refused = await signalScreenSession(
		credential(),
		'offer',
		new AbortController().signal,
		'Computer controls',
	).catch((error: unknown) => error)
	expect(refused).toMatchObject({ status: 400 })
	expect(refused && typeof refused === 'object' && 'unsupportedHistory' in refused).toBe(history)
	peer.mockReset()
})

it('sends a reasoning level and pressable keys only when asked, and checks both', async () => {
	const post = vi.fn(async (_url: string, _init: RequestInit) =>
		Response.json(answer, { status: 201 }),
	)
	vi.stubGlobal('fetch', post)
	const signal = new AbortController().signal
	await signalScreenSession(credential(), 'offer', signal, 'Computer controls', undefined, {
		inspect: true,
		reasoningEffort: 'xhigh',
		keys: ['f1', 'f12'],
		extensions: ['hangup'],
	})
	const { computer } = JSON.parse(String(post.mock.calls[0]?.[1].body)).session
	expect(computer.reasoning_effort).toBe('xhigh')
	// In this order: the platform, then the reasoning level.
	expect(Object.keys(computer).indexOf('reasoning_effort')).toBe(
		Object.keys(computer).indexOf('platform') + 1,
	)
	expect(computer.keyboard).toEqual({ keys: ['f1', 'f12'], symbolic_hotkeys: [] })
	expect(computer.command_extensions).toEqual(['hangup'])
	await signalScreenSession(credential(), 'offer', signal, 'Computer controls')
	const plain = JSON.parse(String(post.mock.calls[1]?.[1].body)).session.computer
	expect(plain).not.toHaveProperty('reasoning_effort')
	expect(plain.keyboard).toEqual({ keys: [], symbolic_hotkeys: [] })
	expect(plain.command_extensions).toEqual([])
	for (const options of [
		{ reasoningEffort: 'extreme' as 'max' },
		{ keys: ['F1'] },
		{ keys: ['a b'] },
		{ extensions: ['confirm' as 'hangup'] },
	])
		await expect(
			signalScreenSession(credential(), 'offer', signal, 'Computer controls', undefined, options),
		).rejects.toThrow()
	expect(post).toHaveBeenCalledTimes(2)
})

describe('the isolated screen sizing session', () => {
	it('sends one offer with a bounded brief, takes only text from the matching session and keeps auth in Node', async () => {
		const post = mockExchange([
			created,
			{ type: 'computer.commands', updates: [{ op: 'begin' }] },
			commands(yes.text),
		])
		const spend = vi.fn()
		await expect(classifyScreenTask(credential(), request(), spend)).resolves.toEqual(yes)
		expect(spend).toHaveBeenCalledOnce()
		expect(post).toHaveBeenCalledExactlyOnceWith(
			'https://chatgpt.com/realtime/sd',
			expect.objectContaining({
				method: 'POST',
				redirect: 'error',
				headers: expect.objectContaining({
					Authorization: `Bearer ${credential().accessToken}`,
					'ChatGPT-Account-ID': 'fake-account',
				}),
			}),
		)
		const raw = String(post.mock.calls[0]?.[1].body)
		expect(raw).not.toContain(credential().accessToken)
		expect(JSON.parse(raw).session.computer).not.toHaveProperty('inspect')
		expect(JSON.parse(raw)).toMatchObject({
			session: {
				type: 'skydive',
				computer: {
					drawing: { supported: [] },
					previews: [],
					timing: { client_monotonic: true, client_action_freshness: true },
				},
				input: [
					{ role: 'user', type: 'message', content: [{ type: 'input_text', text: 'short brief' }] },
				],
			},
			transport: { type: 'webrtc', dcid: 0, sdp: 'offer' },
		})
		expect(Object.keys(peer.mock.calls[0]?.[0] ?? {}).sort()).toEqual([
			'onEvent',
			'signal',
			'signalOffer',
		])
	})
	it.each([
		[commands(yes.text)],
		[{ type: 'session.created', session: { id: 'other' } }, commands(yes.text)],
		[
			created,
			{
				type: 'computer.commands',
				updates: [{ op: 'ready', command: { type: 'click', text: yes.text } }],
			},
		],
		[created, commands('{"answers":{"q1":{"answer":"yes","confidence":"certain"}}}')],
		[created, commands('bad')],
	] as unknown[][])('rejects unbound, non-text or malformed input %#', async (...events) => {
		mockExchange(events)
		await expect(classifyScreenTask(credential(), request(), vi.fn())).rejects.toThrow()
	})
	it('rejects malformed signaling and does not expose provider text', async () => {
		mockExchange([], 201, { session: { id: 'a' }, transport: { type: 'audio', sdp: 'invalid' } })
		await expect(classifyScreenTask(credential(), request(), vi.fn())).rejects.toThrow(
			'Unsupported',
		)
		mockExchange([], 403, { error: 'private' })
		await expect(classifyScreenTask(credential(), request(), vi.fn())).rejects.toMatchObject({
			status: 403,
			message: 'Realtime screen session unavailable',
		})
	})
	it('aborts a stalled peer inside the plan deadline', async () => {
		vi.useFakeTimers()
		peer.mockImplementationOnce(
			({ signal }) =>
				new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
		)
		const failed = expect(
			classifyScreenTask(credential(), request(), vi.fn()),
		).rejects.toMatchObject({ name: 'AbortError' })
		await vi.advanceTimersByTimeAsync(3000)
		await failed
		expect(vi.getTimerCount()).toBe(0)
	})
})

function fixture(options: { plan?: string; baseURL?: string; maxCalls?: number } = {}) {
	const listModels = vi.fn(async () => [{ id: 'small' }])
	const run = vi.fn(async () => yes)
	const route = createSubscriptionRoute({
		credential: async () => ({ ...credential(options.plan), baseURL: options.baseURL }),
		transport: () => ({ listModels, run }),
		maxCalls: options.maxCalls,
	})
	const model = maybeCreateDecisionModel(
		{ provider: 'subscription', route: 'codex' },
		{},
		{ subscriptionRoute: route, screenTask: {} },
	)
	if (!model) throw new Error('missing model')
	return { route, listModels, run, ask: () => model.yesno('short brief', 'simple?') }
}
describe('subscription model integration', () => {
	it('routes a task through the active plan with the default URL returned by discovery', async () => {
		const { accountId, accessToken } = credential()
		const plan = {
			entry: PROVIDER_REGISTRY.codex,
			source: { kind: 'session' } as const,
			alternatives: [],
			baseUrl: PROVIDER_REGISTRY.codex.defaultBaseUrl,
			apiKey: accessToken,
			codex: { accountId, origin: 'codex-file' } as const,
		}
		const cfg = computerDecisionConfig({
			activeProvider: 'codex',
			plan,
			disabled: false,
			declined: () => false,
		})
		const post = mockExchange([created, commands(yes.text)])
		const model = maybeCreateDecisionModel(
			cfg,
			{},
			{
				screenTask: { expectedAccount: accountId },
				subscriptionRoute: createSubscriptionRoute({ detect: async () => [plan] }),
			},
		)
		const fast = { providerId: 'codex', model: 'mini' }
		const reasoning = { providerId: 'codex', model: 'large' }
		const chosen = await chooseScreenOperator(
			{ kind: 'decision', fast, reasoning },
			{ goal: 'Open Settings', done_when: 'The settings panel appears' },
			model,
			cfg?.provider,
		)
		expect(chosen).toEqual(fast)
		expect(post).toHaveBeenCalledOnce()
		const body = String(post.mock.calls[0]?.[1].body)
		expect(body).toContain('Open Settings')
		expect(body).toContain('The settings panel appears')
	})
	it('sizes bar tasks on the plan without negotiating a second realtime session', async () => {
		const { route, run } = fixture()
		const model = maybeCreateDecisionModel(
			{ provider: 'subscription', route: 'codex' },
			{},
			{ subscriptionRoute: route, screenTask: { textOnly: true, expectedAccount: 'fake-account' } },
		)
		await model?.yesno('short brief', 'simple?')
		expect(peer).not.toHaveBeenCalled()
		expect(run).toHaveBeenCalledTimes(1)
		await expect(route.completeScreenTask?.(request(), 'other', true)).rejects.toThrow('changed')
		expect(run).toHaveBeenCalledTimes(1)
	})
	it('uses realtime first for screen tasks and leaves ordinary decisions alone', async () => {
		mockExchange([created, commands(yes.text)])
		const { route, listModels, run, ask } = fixture()
		expect(await ask()).toEqual({ p: 0.9, calibrated: 'self-reported' })
		expect(listModels).not.toHaveBeenCalled()
		expect(route.status().calls).toBe(1)
		await route.complete(request())
		expect(peer).toHaveBeenCalledTimes(1)
		expect(run).toHaveBeenCalledOnce()
		expect(route.status().calls).toBe(3)
	})
	it('falls back to the same plan and remembers an unavailable realtime session', async () => {
		const post = mockExchange([], 403)
		const { route, run, ask } = fixture()
		await ask()
		await ask()
		expect(post).toHaveBeenCalledTimes(1)
		expect(run).toHaveBeenCalledTimes(2)
		expect(route.status().calls).toBe(4)
	})
	it('stops before any request if the implicit plan changes account or becomes free', async () => {
		for (const plan of ['plus', 'free']) {
			const { route, listModels } = fixture({ plan })
			await expect(
				route.completeScreenTask?.(request(), plan === 'free' ? 'fake-account' : 'other'),
			).rejects.toThrow('changed')
			expect(listModels).not.toHaveBeenCalled()
			expect(route.status().calls).toBe(0)
		}
		expect(peer).not.toHaveBeenCalled()
	})
	it('avoids realtime on free plans and private service overrides', async () => {
		await fixture({ plan: 'free' }).ask()
		await fixture({ baseURL: 'https://example.invalid' }).ask()
		expect(peer).not.toHaveBeenCalled()
	})
	it('never retries a refusal or a plan limit and counts an attempted offer against the cap', async () => {
		for (const status of [401, 429, 404]) {
			mockExchange([], status)
			const { route, listModels, ask } = fixture({ maxCalls: status === 404 ? 1 : 3 })
			await expect(ask()).rejects.toThrow()
			expect(listModels).not.toHaveBeenCalled()
			expect(route.status()).toMatchObject({
				calls: 1,
				state: status === 429 ? 'limit' : status === 404 ? 'capped' : 'ready',
			})
		}
		peer.mockRejectedValueOnce(new ScreenTaskDeclined())
		const { listModels, ask } = fixture()
		await expect(ask()).rejects.toThrow()
		expect(listModels).not.toHaveBeenCalled()
	})
})
