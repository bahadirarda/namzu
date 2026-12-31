import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { GOAL_METHODS, GOAL_WAKE_PREFIX, type GoalView } from '../shared/goal-protocol.js'
import { FAST_MODEL_CARD_ID } from '../shared/projection.js'
import type { DesktopEvent, PermissionView } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

/**
 * A goal's turns as the app runs them: with what the message box shows, with no message of the
 * person's, never over a Stop, and not past a message of theirs that failed.
 */

const owners: Operator[] = []
const roots: string[] = []
afterEach(async () => {
	vi.useRealTimers()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	for (const root of roots.splice(0))
		rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
	vi.restoreAllMocks()
})

async function goalConversation(
	/** `held`: the engine says something of its own holds the goal, so no turn is asked for. */
	options: {
		env?: Record<string, string>
		held?: true
		/** The project's own chat, with this answering the question after its threads. */
		threads?: () => Promise<unknown>
	} = {},
) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-operator-goal-'))
	roots.push(root)
	const log = join(root, 'requests.jsonl')
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const actions: string[] = []
	let goal: GoalView | null = null
	let rounds = 0
	vi.spyOn(RuntimeClient.prototype, 'supportsGoals').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'supportsPromptOptions').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'supportsAbandonPaused').mockReturnValue(true)
	if (options.threads)
		vi.spyOn(RuntimeClient.prototype, 'supportsProjectThreads').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === 'session/prompt' && (params as { prompt?: string }).prompt === GOAL_WAKE_PREFIX)
			// The engine counts a round as it admits the turn.
			goal = goal && { ...goal, rounds: ++rounds }
		const held = options.held ? { waiting: true } : {}
		if (method === GOAL_METHODS.get) return Promise.resolve({ goal, ...held })
		if (method === 'namzu/sessions/abandon-paused') return Promise.resolve({})
		if (method === 'namzu/project/threads/list' && options.threads) return options.threads()
		if (method === GOAL_METHODS.change) {
			const { action, text } = params as { action: string; text?: string }
			actions.push(action)
			if (action === 'line')
				goal = {
					objective: text ?? '',
					phase: 'active',
					continuing: true,
					rounds,
					tokensUsed: 0,
				}
			if (action === 'halt' && goal) goal = { ...goal, continuing: false }
			return Promise.resolve({ goal, ...held })
		}
		return request.call(this, method, params, timeout)
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, ...options.env, FIXTURE_REQUEST_LOG: log },
		},
		(event) => {
			recorded.push(event)
			events.emit('event', event)
		},
	)
	owners.push(owner)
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
	const ended = () => next((event) => (event.kind === 'state' && !event.running ? true : undefined))
	const project = await owner.openProject(process.cwd())
	const session = options.threads
		? await owner.openOverview(project.id)
		: await owner.newConversation(project.id)
	const approve = (asked: PermissionView) =>
		owner.respondPermission(session.id, asked.id, { outcome: 'approve' })
	const sent = () =>
		readFileSync(log, 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })
			.filter((line) => line.method === 'session/prompt')
			.map((line) => line.params)
	const prompts = () => sent().map((params) => params.prompt)
	return {
		owner,
		project,
		id: session.id,
		recorded,
		actions,
		next,
		review,
		approve,
		ended,
		sent,
		prompts,
	}
}

const OBJECTIVE = 'Make the tests pass'

it('reads the goal of a restored conversation once the engine holds it again', async () => {
	// Nothing was sent in it, so it has no journal: a new engine refuses the id of the last run.
	const held = new Set<string>()
	vi.spyOn(RuntimeClient.prototype, 'supportsGoals').mockReturnValue(true)
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		if (method === GOAL_METHODS.get) {
			if (!held.has((params as { sessionId: string }).sessionId))
				throw new Error('This conversation does not belong to this project.')
			return { goal: null }
		}
		const result = await request.call(this, method, params, timeout)
		if (method === 'session/new') held.add((result as { sessionId: string }).sessionId)
		return result
	})
	const root = mkdtempSync(join(tmpdir(), 'namzu-operator-goal-'))
	roots.push(root)
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [{ id: 'goal-project', path: process.cwd() }],
		conversations: [
			{
				view: {
					id: 'unsent-ui-session',
					projectId: 'goal-project',
					title: 'New conversation',
					updatedAt: '2026-10-04T00:00:00.000Z',
				},
				runtimeSessionId: 'last-runs-runtime',
				hasPrompted: false,
				draft: 'half written',
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: join(root, 'requests.jsonl') },
		},
		() => {},
		root,
	)
	owners.push(owner)
	await owner.openProject(process.cwd())
	// The window asks once, as soon as it shows the restored tab.
	await expect(owner.readGoal('unsent-ui-session')).resolves.toEqual({
		supported: true,
		goal: null,
	})
})

it('starts a goal as the first thing said, in the shown mode, with no message of the person’s', async () => {
	const { owner, project, id, recorded, review, sent } = await goalConversation()
	owner.saveDraftSettings(id, { options: { permissionMode: 'plan' } })
	const asked = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await asked
	expect(sent()).toHaveLength(1)
	expect(sent()[0]).toMatchObject({
		prompt: GOAL_WAKE_PREFIX,
		options: { permissionMode: 'plan' },
	})
	// The turn is marked as the app's own: no words are drawn as the person's.
	expect(recorded.filter((event) => event.kind === 'prompt')).toMatchObject([
		{ prompt: '', wake: true },
	])
	const listed = (await owner.listConversations(project.id)).find((item) => item.id === id)
	expect(listed?.title).toBe(OBJECTIVE)
})

it('keeps the starting mode for the turns after the first', async () => {
	const { owner, id, review, approve, sent } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const asked = await first
	const second = review()
	approve(asked)
	await second
	expect(sent().map((params) => params.options)).toEqual([
		expect.objectContaining({ permissionMode: 'prompt' }),
		expect.objectContaining({ permissionMode: 'prompt' }),
	])
	expect(owner.draftSettings(id).options?.permissionMode).toBe('prompt')
})

it('takes no further turn once the person stops it', async () => {
	const { owner, id, actions, review, ended, prompts } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await first
	const over = ended()
	await owner.cancel(id)
	await over
	await vi.waitFor(() => expect(actions).toContain('halt'))
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX])
})

it('ends the goal’s turns when a waiting message is sent now', async () => {
	const { owner, id, actions, review, approve, prompts } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await first
	await owner.send(id, 'Do this instead')
	const theirs = review()
	await owner.sendNow(id)
	const asked = await theirs
	await vi.waitFor(() => expect(actions).toContain('halt'))
	const settled = new Promise<void>((resolve) => setImmediate(resolve))
	approve(asked)
	await settled
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, 'Do this instead'])
})

it('waits behind a message of the person’s that failed, until another one goes through', async () => {
	const { owner, id, actions, review, approve, ended, prompts } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const goalTurn = await first
	await owner.send(id, 'Fail turn with fixture')
	const over = ended()
	approve(goalTurn)
	await over
	// The waiting message goes next and fails; the goal is neither stopped nor taken further.
	await vi.waitFor(() => expect(prompts()).toHaveLength(2))
	const later = review()
	await owner.send(id, 'A message that works')
	approve(await later)
	const resumed = await review()
	expect(resumed).toBeDefined()
	expect(prompts()).toEqual([
		GOAL_WAKE_PREFIX,
		'Fail turn with fixture',
		'A message that works',
		GOAL_WAKE_PREFIX,
	])
	expect(actions).not.toContain('halt')
})

it('goes on after “Continue without this reply”, which leaves nothing to try again', async () => {
	const { owner, id, review, approve, ended, prompts } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const goalTurn = await first
	await owner.send(id, 'Pause turn with fixture')
	// The goal's own turn ends, then the person's, which stops paused and leaves the goal waiting.
	let endings = 0
	const over = new Promise<void>((resolve) => {
		const look = () => void ended().then(() => (++endings === 2 ? resolve() : look()))
		look()
	})
	// The look at a waiting goal is on a timer: the clock is the test's from here.
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
	approve(goalTurn)
	await over
	await vi.advanceTimersByTimeAsync(5_000)
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, 'Pause turn with fixture'])

	await owner.continueWithoutReply(id)
	const next = review()
	await vi.advanceTimersByTimeAsync(5_000)
	await next
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, 'Pause turn with fixture', GOAL_WAKE_PREFIX])
})

it('takes away an armed goal’s leave to go on when its conversation is archived', async () => {
	const { owner, id, actions } = await goalConversation({
		env: { FIXTURE_ARCHIVE: 'archived' },
		held: true,
	})
	await owner.changeGoal(id, 'line', OBJECTIVE)
	expect(actions).toEqual(['line'])
	await owner.removeConversation(id)
	expect(actions).toEqual(['line', 'halt'])
})

it('takes no turn between a reply that asked to archive its conversation and the archive', async () => {
	const { owner, id, actions, next, prompts } = await goalConversation({
		env: {
			FIXTURE_ARCHIVE: 'archived',
			FIXTURE_HOST_REQUESTS: JSON.stringify([
				{ method: 'namzu/app/act', params: { action: 'archive', conversationId: 'self' } },
			]),
		},
	})
	// The archive, or the words that say it could not be done.
	const outcome = next((event) =>
		event.kind === 'conversation-removed' || (event.kind === 'state' && event.error)
			? event
			: undefined,
	)
	await owner.changeGoal(id, 'line', OBJECTIVE)
	expect(await outcome).toMatchObject({ kind: 'conversation-removed', archived: true })
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX])
	expect(actions).toEqual(['line', 'halt'])
})

it('calls off a waiting archive when the person sets a goal while that reply runs', async () => {
	const { owner, id, next, prompts } = await goalConversation({
		env: {
			FIXTURE_ARCHIVE: 'archived',
			// The password box holds each reply open until the test answers it.
			FIXTURE_HOST_REQUESTS: JSON.stringify([
				{ method: 'namzu/app/act', params: { action: 'archive', conversationId: 'self' } },
				{
					method: 'namzu/secret/ask',
					params: { requestId: 'r1', prompt: 'Password:', program: 'ssh', command: 'ssh host' },
				},
			]),
		},
	})
	const heldOrGone = () =>
		next((event) =>
			event.kind === 'secret-prompt' || event.kind === 'conversation-removed'
				? event.kind
				: undefined,
		)
	const first = heldOrGone()
	const sending = owner.send(id, 'Archive this')
	expect(await first).toBe('secret-prompt')
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const second = heldOrGone()
	owner.answerSecret(id, 'r1', null)
	await sending
	expect(await second).toBe('secret-prompt')
	expect(prompts()).toEqual(['Archive this', GOAL_WAKE_PREFIX])
})

const ASKS_TO_ARCHIVE = {
	method: 'namzu/app/act',
	params: { action: 'archive', conversationId: 'self' },
}
/** The password box holds a reply open until the test answers it. */
const HOLDS = {
	method: 'namzu/secret/ask',
	params: { requestId: 'r1', prompt: 'Password:', program: 'ssh', command: 'ssh host' },
}

it.each([true, false])(
	'archives once the card that came after the asking reply is answered (goal: %s)',
	async (withGoal) => {
		const { owner, id, next, prompts } = await goalConversation({
			env: {
				FIXTURE_ARCHIVE: 'archived',
				FIXTURE_HOST_REQUESTS: JSON.stringify([ASKS_TO_ARCHIVE]),
				FIXTURE_CARD_AFTER: JSON.stringify({
					questions: [
						{
							id: FAST_MODEL_CARD_ID,
							question: 'Use a faster model?',
							options: [{ id: 'yes', label: 'Use it' }],
						},
					],
				}),
			},
		})
		const card = next((event) => (event.kind === 'permission' ? event.request : undefined))
		const ended = next((event) => (event.kind === 'state' && !event.running ? true : undefined))
		const gone = next((event) => (event.kind === 'conversation-removed' ? event : undefined))
		if (withGoal) await owner.changeGoal(id, 'line', OBJECTIVE)
		else await owner.send(id, 'Archive this')
		const asked = await card
		await ended
		await owner.answerQuestion(id, asked.id, { kind: 'skip' })
		expect(await gone).toMatchObject({ archived: true })
		expect(prompts()).toEqual([withGoal ? GOAL_WAKE_PREFIX : 'Archive this'])
	},
)

it.each([true, false])(
	'archives once the message that waited behind the asking reply is removed (goal: %s)',
	async (withGoal) => {
		const { owner, id, next, ended, prompts } = await goalConversation({
			env: {
				FIXTURE_ARCHIVE: 'archived',
				FIXTURE_HOST_REQUESTS: JSON.stringify([HOLDS, ASKS_TO_ARCHIVE]),
			},
		})
		const box = next((event) => (event.kind === 'secret-prompt' ? true : undefined))
		const over = ended()
		const gone = next((event) => (event.kind === 'conversation-removed' ? event : undefined))
		const sending = withGoal
			? owner.changeGoal(id, 'line', OBJECTIVE)
			: owner.send(id, 'Archive this')
		await box
		// Written before the reply asks, and open in its row when the reply ends.
		const listed = next((event) =>
			event.kind === 'state' ? event.queuedItems?.[0]?.id : undefined,
		)
		await owner.send(id, 'A message that waits')
		const waiting = await listed
		owner.holdQueued('window', id, waiting, true)
		owner.answerSecret(id, 'r1', null)
		await sending
		await over
		owner.removeQueued(id, waiting)
		expect(await gone).toMatchObject({ archived: true })
		expect(prompts()).toEqual([withGoal ? GOAL_WAKE_PREFIX : 'Archive this'])
	},
)

it('calls off a waiting archive when the person takes the waiting message back', async () => {
	const { owner, id, recorded, next, ended, prompts } = await goalConversation({
		env: {
			FIXTURE_ARCHIVE: 'archived',
			FIXTURE_HOST_REQUESTS: JSON.stringify([HOLDS, ASKS_TO_ARCHIVE]),
		},
	})
	const heldBox = () => next((event) => (event.kind === 'secret-prompt' ? true : undefined))
	const first = heldBox()
	const over = ended()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await first
	const listed = next((event) => (event.kind === 'state' ? event.queuedItems?.[0]?.id : undefined))
	await owner.send(id, 'A message that waits')
	const waiting = await listed
	owner.holdQueued('window', id, waiting, true)
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
	owner.answerSecret(id, 'r1', null)
	await over
	expect(owner.takeQueued(id, waiting)).toBe('A message that waits')
	// Nothing keeps the goal from its next turn, and the conversation stays.
	const second = heldBox()
	await vi.advanceTimersByTimeAsync(5_000)
	await second
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, GOAL_WAKE_PREFIX])
	expect(recorded.filter((event) => event.kind === 'conversation-removed')).toEqual([])
})

it('takes no turn while a project chat’s archive still asks after its threads', async () => {
	const unanswered: (() => void)[] = []
	let answering = false
	const { owner, id, actions, next, ended, prompts } = await goalConversation({
		env: {
			FIXTURE_ARCHIVE: 'archived',
			FIXTURE_HOST_REQUESTS: JSON.stringify([ASKS_TO_ARCHIVE]),
		},
		threads: () =>
			answering
				? Promise.resolve([])
				: new Promise((resolve) => unanswered.push(() => resolve([]))),
	})
	const over = ended()
	const outcome = next((event) =>
		event.kind === 'conversation-removed' || (event.kind === 'state' && event.error)
			? event
			: undefined,
	)
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await over
	// The goal has had its own answer by now; the threads’ answer comes after it.
	await new Promise<void>((resolve) => setImmediate(resolve))
	answering = true
	for (const answer of unanswered.splice(0)) answer()
	expect(await outcome).toMatchObject({ kind: 'conversation-removed', archived: true })
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX])
	expect(actions).toEqual(['line', 'halt'])
})

it('does not take approving completion gates with their key as going on', async () => {
	const { owner, id, review, approve, ended, prompts } = await goalConversation()
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const goalTurn = await first
	await owner.send(id, 'Fail turn with fixture')
	// The goal's own turn ends, then the person's, which fails and leaves the goal waiting.
	let endings = 0
	const over = new Promise<void>((resolve) => {
		const look = () => void ended().then(() => (++endings === 2 ? resolve() : look()))
		look()
	})
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
	approve(goalTurn)
	await over
	await owner.changeGoal(id, 'line', 'approve gates 1a2b3c')
	await vi.advanceTimersByTimeAsync(5_000)
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, 'Fail turn with fixture'])
})

/** The fixture as an engine that can move a conversation into a worktree, or fails to. */
function worktreeEnv(checkout: 'ok' | 'fail'): Record<string, string> {
	const root = mkdtempSync(join(tmpdir(), 'namzu-operator-goal-copy-'))
	roots.push(root)
	// A linked worktree as far as the app looks: its `.git` file and the entry that points back.
	const path = join(root, 'copy')
	mkdirSync(path)
	mkdirSync(join(root, 'admin'))
	writeFileSync(join(path, '.git'), 'gitdir: ../admin\n')
	writeFileSync(join(root, 'admin', 'gitdir'), join(path, '.git'))
	return {
		FIXTURE_WORKTREE_MANAGEMENT: '1',
		FIXTURE_CHECKOUT:
			checkout === 'fail'
				? 'fail'
				: JSON.stringify({ path, folder: path, label: 'copy', branch: 'namzu/copy' }),
	}
}

type Moving = {
	conversations: Map<string, { carriesIntoWorktree?: true }>
	idleForGoal(session: unknown): boolean
}

/** Every request to the engine passes `seen` first, which may answer it with other words. */
function watchRequests(
	seen: (method: string, params: Record<string, unknown>) => Record<string, unknown> | undefined,
) {
	const mocked = vi.mocked(RuntimeClient.prototype.request)
	const base = mocked.getMockImplementation() as typeof RuntimeClient.prototype.request
	mocked.mockImplementation(function (this: RuntimeClient, method, params, timeout) {
		const given = params as Record<string, unknown>
		return base.call(this, method, seen(method, given) ?? given, timeout)
	})
}

it('takes no turn while its conversation is moved into a worktree, and goes on after the reply there', async () => {
	const { owner, id, review, approve, next, prompts } = await goalConversation({
		env: worktreeEnv('ok'),
	})
	const inside = owner as unknown as Moving
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const goalTurn = await first
	await owner.send(id, 'Move into a worktree')
	let idle: boolean | undefined
	// Said when the move has let the conversation go, before the request has gone on in it.
	void next((event) => {
		const session = inside.conversations.get(id)
		if (event.kind !== 'project-committed' || !session?.carriesIntoWorktree) return undefined
		idle = inside.idleForGoal(session)
		return true
	})
	const after = review()
	approve(goalTurn)
	await after
	expect(idle).toBe(false)
	expect(prompts()).toEqual([
		GOAL_WAKE_PREFIX,
		'Move into a worktree',
		'\u0001worktree-moved',
		GOAL_WAKE_PREFIX,
	])
})

it('is halted, to be resumed, when its conversation’s move cannot be made', async () => {
	const { owner, id, actions, review, approve, next, prompts } = await goalConversation({
		env: worktreeEnv('fail'),
	})
	const first = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const goalTurn = await first
	await owner.send(id, 'Move into a worktree')
	const halted = next((event) =>
		event.kind === 'goal' && event.state.goal?.continuing === false ? event.state.goal : undefined,
	)
	approve(goalTurn)
	expect(await halted).toMatchObject({ phase: 'active', objective: OBJECTIVE })
	expect(actions).toEqual(['line', 'halt'])
	expect(prompts()).toEqual([GOAL_WAKE_PREFIX, 'Move into a worktree'])
})

it('makes a change asked for during the move once the move is done', async () => {
	const { owner, id, actions, next } = await goalConversation({
		env: worktreeEnv('ok'),
		held: true,
	})
	const inside = owner as unknown as Moving
	await owner.changeGoal(id, 'line', OBJECTIVE)
	const movingAtChange: boolean[] = []
	watchRequests((method) => {
		if (method === GOAL_METHODS.change)
			movingAtChange.push(inside.conversations.get(id)?.carriesIntoWorktree === true)
		return undefined
	})
	let paused: Promise<unknown> | undefined
	const moving = next((event) => {
		if (event.kind !== 'conversation-updated' || !event.view.makingWorktree) return undefined
		paused = owner.changeGoal(id, 'pause')
		return true
	})
	await owner.send(id, 'Move into a worktree')
	await moving
	await paused
	expect(actions).toEqual(['line', 'pause'])
	expect(movingAtChange).toEqual([false])
})

it('keeps the effort of a goal’s turn that asked, when the request goes on in the worktree', async () => {
	const { owner, id, review, sent } = await goalConversation({ env: worktreeEnv('ok') })
	let asked = false
	// The goal's own turn is the one that asks: no message of the person's was ever sent here.
	watchRequests((method, params) => {
		if (method !== 'session/prompt' || params.prompt !== GOAL_WAKE_PREFIX || asked) return undefined
		asked = true
		return { ...params, prompt: 'Move into a worktree' }
	})
	await owner.saveDraftSettings(id, { options: { effort: 'high', permissionMode: 'prompt' } })
	const after = review()
	await owner.changeGoal(id, 'line', OBJECTIVE)
	await after
	expect(sent()[1]).toMatchObject({
		prompt: '\u0001worktree-moved',
		options: { effort: 'high', permissionMode: 'prompt' },
	})
})
