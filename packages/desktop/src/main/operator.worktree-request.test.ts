import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { WORKTREE_SETUP_FAILED } from '../shared/worktrees.js'
import { Operator } from './operator.js'

const operators: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(operators.splice(0).map((owner) => owner.close()))
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

/** A linked worktree as far as the app looks: its `.git` file and the entry that points back. */
function copy(root: string) {
	const path = join(root, 'copy')
	mkdirSync(path)
	mkdirSync(join(root, 'admin'))
	writeFileSync(join(path, '.git'), 'gitdir: ../admin\n')
	writeFileSync(join(root, 'admin', 'gitdir'), join(path, '.git'))
	return { path, folder: path, label: 'copy', branch: 'namzu/copy' }
}

async function setup(
	checkout: 'ok' | 'fail',
	setupFailure?: string,
	env: Record<string, string> = {},
) {
	const root = mkdtempSync(join(tmpdir(), 'namzu-worktree-request-'))
	directories.push(root)
	const log = join(root, 'requests')
	const events: DesktopEvent[] = []
	let heard: ((event: DesktopEvent) => void) | undefined
	let wanted: { match: (event: DesktopEvent) => boolean; done: () => void } | undefined
	/** Resolves at the first event, past or coming, that matches. */
	const until = (match: (event: DesktopEvent) => boolean) =>
		new Promise<void>((done) => {
			if (events.some(match)) done()
			else wanted = { match, done }
		})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_WORKTREE_MANAGEMENT: '1',
				FIXTURE_ARCHIVE: '1',
				FIXTURE_CHECKOUT:
					checkout === 'ok' ? JSON.stringify({ ...copy(root), setupFailure }) : 'fail',
				...env,
			},
		},
		(event) => {
			events.push(event)
			heard?.(event)
			if (wanted?.match(event)) wanted.done()
		},
	)
	operators.push(owner)
	const project = await owner.openProject(process.cwd())
	const session = await owner.newConversation(project.id)
	const asked = (method: string) =>
		readFileSync(log, 'utf8')
			.split('\n')
			.filter((line) => line.includes(`"method":"${method}"`))
			.map((line) => JSON.parse(line).params)
	const failure = (event: DesktopEvent) => event.kind === 'state' && Boolean(event.error)
	const onEvent = (listener: (event: DesktopEvent) => void) => {
		heard = listener
	}
	/** What the operator keeps to itself and these tests look at or set. */
	const inside = owner as unknown as {
		selfArchive: Set<string>
		restartingProjects: Map<string, Promise<unknown>>
		archiveForReply(sessionId: string): Promise<void>
		appActions(self: string): { running(sessionId: string): boolean }
	}
	return {
		owner,
		id: session.id,
		projectId: project.id,
		inside,
		events,
		until,
		asked,
		failure,
		onEvent,
	}
}

it('moves the conversation when the reply ends and goes on there without a second message', async () => {
	const { owner, id, events, until, asked } = await setup('ok')
	await owner.send(id, 'Move into a worktree')
	// The reply of the turn that goes on has ended.
	await until(
		(event) => event.kind === 'state' && !event.running && asked('session/prompt').length === 2,
	)
	expect(asked('namzu/conversations/checkout')).toEqual([
		expect.objectContaining({ continue: true }),
	])
	expect(asked('session/prompt').map((params) => params.prompt)).toEqual([
		'Move into a worktree',
		'\u0001worktree-moved',
	])
	// Nothing is drawn for the turn the app started itself.
	expect(events.filter((event) => event.kind === 'prompt' && !event.wake)).toHaveLength(1)
})

it('leaves the conversation where it is and says why when no worktree can be made', async () => {
	const { owner, id, events, until, asked, failure } = await setup('fail')
	await owner.send(id, 'Move into a worktree')
	await until(failure)
	expect(events.find(failure)).toMatchObject({
		error: expect.stringContaining('No worktree could be made here.'),
	})
	expect(asked('session/prompt')).toHaveLength(1)
})

it('does not go on by itself when the new copy’s setup command failed', async () => {
	const { owner, id, until, asked, failure } = await setup('ok', 'pnpm install exited with 1')
	await owner.send(id, 'Move into a worktree')
	await until(failure)
	await until((event) => event.kind === 'state' && event.error === WORKTREE_SETUP_FAILED)
	expect(asked('namzu/conversations/checkout')).toHaveLength(1)
	expect(asked('session/prompt')).toHaveLength(1)
})

it('stays a reply in progress while the move is made, and Stop keeps it from going on', async () => {
	const { owner, id, inside, events, until, asked, onEvent } = await setup('ok')
	let stopped: Promise<void> | undefined
	let listedAsRunning: boolean | undefined
	onEvent((event) => {
		// Said from inside the move, while the copy is made.
		if (event.kind === 'conversation-updated' && event.view.makingWorktree) {
			// What a conversation list asked for by a reply says of this one.
			listedAsRunning ??= inside.appActions(id).running(id)
			stopped ??= owner.cancel(id)
		}
	})
	await owner.send(id, 'Move into a worktree')
	await until(
		(event) => event.kind === 'state' && !event.running && asked('session/cancel').length > 0,
	)
	await stopped
	expect(listedAsRunning).toBe(true)
	const states = events.filter((event) => event.kind === 'state')
	// Never idle between the reply's end and the end of the move.
	expect(states.filter((event) => !event.running)).toHaveLength(1)
	expect(states.at(-1)?.running).toBe(false)
	expect(asked('namzu/conversations/checkout')).toHaveLength(1)
	expect(asked('session/prompt')).toHaveLength(1)
})

it('keeps what is sent during the move behind the request, under the mode chosen meanwhile', async () => {
	const { owner, id, until, asked, onEvent } = await setup('ok')
	let sent: unknown
	onEvent((event) => {
		if (event.kind !== 'conversation-updated' || !event.view.makingWorktree || sent) return
		sent = Promise.all([
			owner.send(id, 'Then this', { permissionMode: 'bypass' }),
			owner.saveDraftSettings(id, { options: { permissionMode: 'plan' } }),
		])
	})
	await owner.send(id, 'Move into a worktree')
	await until((event) => event.kind === 'permission' && asked('session/prompt').length === 3)
	await sent
	expect(
		asked('session/prompt').map((params) => [params.prompt, params.options?.permissionMode]),
	).toEqual([
		['Move into a worktree', undefined],
		['\u0001worktree-moved', 'plan'],
		['Then this', 'plan'],
	])
})

it('moves nothing after a reply that did not end well', async () => {
	const { owner, id, until, asked } = await setup('ok')
	await owner.send(id, 'Move into a worktree then fail')
	await until((event) => event.kind === 'state' && event.sessionId === id && !event.running)
	expect(asked('namzu/conversations/checkout')).toEqual([])
	expect(asked('session/prompt')).toHaveLength(1)
})

it('archives a conversation that asked for it only after the reply that went on has ended', async () => {
	const { owner, id, events, until, asked, failure } = await setup('ok')
	await owner.send(id, 'Move into a worktree and archive')
	await until((event) => event.kind === 'conversation-removed')
	expect(asked('session/prompt').map((params) => params.prompt)).toEqual([
		'Move into a worktree and archive',
		'\u0001worktree-moved',
	])
	expect(asked('namzu/conversations/archive')).toHaveLength(1)
	expect(events.filter(failure)).toEqual([])
})

it('calls off the pending archive when the person goes on during the move', async () => {
	const { owner, id, until, asked, onEvent } = await setup('ok')
	let sent: unknown
	onEvent((event) => {
		if (event.kind === 'conversation-updated' && event.view.makingWorktree)
			sent ??= owner.send(id, 'Stop by itself with fixture')
	})
	await owner.send(id, 'Move into a worktree and archive')
	await until(
		(event) => event.kind === 'state' && !event.running && asked('session/prompt').length === 3,
	)
	await sent
	// The request goes on first, then the message that waited; the conversation stays.
	expect(asked('session/prompt').map((params) => params.prompt)).toEqual([
		'Move into a worktree and archive',
		'\u0001worktree-moved',
		'Stop by itself with fixture',
	])
	expect((owner as unknown as { selfArchive: Set<string> }).selfArchive.has(id)).toBe(false)
	expect(asked('namzu/conversations/archive')).toEqual([])
})

it('does not archive by itself a conversation whose move could not be made', async () => {
	const { owner, id, until, asked, failure } = await setup('fail')
	await owner.send(id, 'Move into a worktree and archive')
	await until(failure)
	expect(asked('namzu/conversations/archive')).toEqual([])
	// Nothing is left waiting either: a later turn the app starts itself would archive it then.
	expect((owner as unknown as { selfArchive: Set<string> }).selfArchive.has(id)).toBe(false)
})

it.each(['refuse', 'error', 'hang'])(
	'does not archive by itself when the turn that goes on does not end well (%s)',
	async (wake) => {
		const { owner, id, inside, events, until, asked, onEvent } = await setup('ok', undefined, {
			FIXTURE_WORKTREE_WAKE: wake,
		})
		const archive = vi.spyOn(inside, 'archiveForReply')
		let stopped: Promise<void> | undefined
		onEvent((event) => {
			// Stop is pressed once the turn that went on is at work.
			if (event.kind === 'update' && event.update.kind === 'agent_message_chunk')
				stopped ??= owner.cancel(id)
		})
		await owner.send(id, 'Move into a worktree and archive')
		await until(
			(event) => event.kind === 'state' && !event.running && asked('session/prompt').length === 2,
		)
		await stopped
		expect(archive).not.toHaveBeenCalled()
		expect(inside.selfArchive.has(id)).toBe(false)
		expect(events.filter((event) => event.kind === 'conversation-removed')).toEqual([])
	},
)

it('does not archive by itself when the project is restarting as the move would be made', async () => {
	const { owner, id, projectId, inside, until, asked, onEvent } = await setup('ok')
	const archive = vi.spyOn(inside, 'archiveForReply')
	onEvent((event) => {
		// Said when the reply has ended and before what follows it is decided.
		if (event.kind === 'permission-cleared')
			inside.restartingProjects.set(projectId, Promise.resolve())
	})
	await owner.send(id, 'Move into a worktree and archive')
	await until((event) => event.kind === 'state' && !event.running)
	inside.restartingProjects.delete(projectId)
	expect(asked('namzu/conversations/checkout')).toEqual([])
	expect(archive).not.toHaveBeenCalled()
	expect(inside.selfArchive.has(id)).toBe(false)
})

it.each([
	['archived', 'namzu/conversations/archive'],
	['deleted', 'namzu/conversations/delete'],
] as const)(
	'stops the move first when the person has the conversation %s during it',
	async (how, method) => {
		const { owner, id, until, asked, onEvent } = await setup('ok', undefined, {
			FIXTURE_DELETE: '1',
		})
		let removed: Promise<unknown> | undefined
		onEvent((event) => {
			// The row is shown as running, so the person is offered to stop first.
			if (event.kind === 'conversation-updated' && event.view.makingWorktree)
				removed ??=
					how === 'archived'
						? owner.removeConversation(id, { stop: true })
						: owner.deleteConversation(id, { stop: true })
		})
		await owner.send(id, 'Move into a worktree')
		await until((event) => event.kind === 'conversation-updated' && !!event.view.makingWorktree)
		await removed
		expect(asked('session/cancel')).toHaveLength(1)
		expect(asked(method)).toHaveLength(1)
		// The request does not go on in the copy.
		expect(asked('session/prompt')).toHaveLength(1)
	},
)
