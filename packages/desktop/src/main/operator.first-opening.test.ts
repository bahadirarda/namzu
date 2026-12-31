import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { GOAL_METHODS } from '../shared/goal-protocol.js'
import type { DesktopEvent } from '../shared/protocol.js'
import { Operator } from './operator.js'
import { RuntimeClient } from './rpc-client.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

const row = {
	id: '0192b7a0-4f10-7c3a-9d2e-1a2b3c4d5e6f',
	title: 'A made-up conversation',
	updatedAt: '2026-10-04T00:00:00.000Z',
}
const turn = {
	turnId: 'turn-1',
	status: 'applied',
	files: 1,
	created: 0,
	deleted: 0,
	uncoveredShell: false,
	skipped: [],
}

function gate() {
	let open = () => {}
	const passed = new Promise<void>((resolve) => {
		open = resolve
	})
	return { open, passed }
}

/** A project whose list holds one conversation this app has not read yet. */
async function unread(history: 'answers' | 'fails once') {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-first-opening-'))
	directories.push(root)
	const log = join(root, 'requests.ndjson')
	const held = { history: gate(), undo: gate(), asked: gate() }
	vi.spyOn(RuntimeClient.prototype, 'supportsTurnUndo').mockReturnValue(true)
	vi.spyOn(RuntimeClient.prototype, 'supportsGoals').mockReturnValue(true)
	const sent: string[] = []
	let failures = history === 'fails once' ? 1 : 0
	const request = RuntimeClient.prototype.request
	vi.spyOn(RuntimeClient.prototype, 'request').mockImplementation(async function (
		this: RuntimeClient,
		method,
		params,
		timeout,
	) {
		sent.push(method)
		if (method === 'namzu/conversations/history') {
			held.asked.open()
			await held.history.passed
			if (failures-- > 0) throw new Error('The made-up history could not be read.')
		}
		if (method === 'namzu/turns/undo-status') {
			await held.undo.passed
			return { turns: [turn] }
		}
		if (method === GOAL_METHODS.get) return { goal: null }
		return await request.call(this, method, params, timeout)
	})
	const events: DesktopEvent[] = []
	let undoSeen = () => {}
	const undoArrived = new Promise<void>((resolve) => {
		undoSeen = resolve
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_LIST_ROWS: JSON.stringify([row]),
			},
		},
		(event) => {
			events.push(event)
			if (event.kind === 'undo-status') undoSeen()
		},
		root,
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	await owner.listConversations(project.id)
	const count = (method: string) => sent.filter((item) => item === method).length
	const loaded = async () =>
		(await readFile(log, 'utf8')).split('\n').filter((line) => line.includes('"session/load"'))
			.length
	return { owner, projectId: project.id, held, events, undoArrived, count, loaded }
}

it('asks for the history once when the goal is read while a conversation is first opened', async () => {
	const { owner, projectId, held, count } = await unread('answers')
	const opened = owner.openConversation(projectId, row.id)
	await held.asked.passed
	const goal = owner.readGoal(row.id)
	held.history.open()
	await opened
	await goal
	expect(count('namzu/conversations/history')).toBe(1)
})

it('gives the words before the undo status, which arrives when it is answered', async () => {
	const { owner, projectId, held, events, undoArrived } = await unread('answers')
	held.history.open()
	// Waiting for the undo status here would never end: its answer is held.
	await owner.openConversation(projectId, row.id)
	expect(events.filter((event) => event.kind === 'undo-status')).toEqual([])
	held.undo.open()
	await undoArrived
	expect(events.find((event) => event.kind === 'undo-status')).toMatchObject({
		sessionId: row.id,
		turns: [{ turnId: 'turn-1', status: 'applied' }],
	})
})

it('still reads the goal of a conversation whose first opening failed', async () => {
	const { owner, projectId, held, count } = await unread('fails once')
	const opened = owner.openConversation(projectId, row.id)
	await held.asked.passed
	const goal = owner.readGoal(row.id)
	held.history.open()
	await expect(opened).rejects.toThrow('could not be read')
	// It goes on to take the conversation on itself, which asks for the history again.
	await expect(goal).resolves.toMatchObject({ goal: null })
	expect(count('namzu/conversations/history')).toBe(2)
})

it('answers what the window asks once as it opens a conversation, though its first read is not over', async () => {
	vi.spyOn(RuntimeClient.prototype, 'supportsAgents').mockReturnValue(true)
	const { owner, projectId, held, count } = await unread('answers')
	const opened = owner.openConversation(projectId, row.id)
	await held.asked.passed
	// Nothing asks these again: a refusal here leaves the controls out until the next opening.
	const asked = Promise.all([
		owner.turnRestoreSupport(row.id),
		owner.toolOutputSupported(row.id),
		owner.agentSupport(row.id),
		owner.agentMessageSupport(row.id),
		owner.contextUsage(row.id),
	])
	held.history.open()
	await opened
	const [restore, output, agents] = await asked
	expect(restore).toMatchObject({ redo: expect.any(Boolean), rewind: expect.any(Boolean) })
	expect(output).toEqual(expect.any(Boolean))
	expect(agents).toBe(true)
	expect(count('namzu/conversations/history')).toBe(1)
})
