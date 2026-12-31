import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { ConversationView, DesktopEvent, PermissionView } from '../shared/protocol.js'
import { Operator } from './operator.js'

const owners: Operator[] = []
const directories: string[] = []
afterEach(async () => {
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
	await Promise.all(
		directories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })),
	)
})

async function harness(env: NodeJS.ProcessEnv = {}) {
	const directory = await mkdtemp(join(tmpdir(), 'namzu-suggestion-'))
	directories.push(directory)
	const log = join(directory, 'asked.log')
	const events = new EventEmitter()
	const recorded: DesktopEvent[] = []
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_SUGGESTION_LOG: log, ...env },
		},
		(event) => {
			recorded.push(event)
			events.emit('update', event)
		},
	)
	owners.push(owner)
	const wait = (predicate: (event: DesktopEvent) => boolean): Promise<DesktopEvent> =>
		new Promise((resolve) => {
			const receive = (event: DesktopEvent) => {
				if (!predicate(event)) return
				events.off('update', receive)
				resolve(event)
			}
			events.on('update', receive)
		})
	const finishTurn = async (sessionId: string, prompt: string) => {
		const asked = wait(
			(event) => event.kind === 'permission' && event.request.sessionId === sessionId,
		)
		owner.send(sessionId, prompt)
		const request = ((await asked) as { request: PermissionView }).request
		const ended = wait(
			(event) => event.kind === 'state' && event.sessionId === sessionId && !event.running,
		)
		owner.respondPermission(sessionId, request.id, { outcome: 'approve' })
		await ended
	}
	const asked = async () =>
		(await readFile(log, 'utf8').catch(() => ''))
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { turns: { role: string; text: string }[] })
	const updated = (id: string, has: (view: ConversationView) => boolean) =>
		wait(
			(event) => event.kind === 'conversation-updated' && event.sessionId === id && has(event.view),
		)
	return { owner, finishTurn, wait, asked, updated }
}

it('keeps the small model’s next message on the conversation after a reply, and sends only the last exchange', async () => {
	const h = await harness({ FIXTURE_SUGGESTION: 'Run the tests too' })
	const project = await h.owner.openProject(process.cwd())
	const a = await h.owner.newConversation(project.id)
	const shown = h.updated(a.id, (view) => view.promptSuggestion === 'Run the tests too')
	await h.finishTurn(a.id, 'Fix the build')
	await shown
	const sent = await h.asked()
	expect(sent).toHaveLength(1)
	expect(sent[0]?.turns.map((turn) => turn.role)).toEqual(['user', 'assistant'])
	expect(sent[0]?.turns[0]?.text).toBe('Fix the build')
	const listed = (await h.owner.listConversations(project.id)).find((row) => row.id === a.id)
	expect(listed?.promptSuggestion).toBe('Run the tests too')
})

it('drops the suggestion when the person sends the next message', async () => {
	const h = await harness({ FIXTURE_SUGGESTION: 'Run the tests too' })
	const project = await h.owner.openProject(process.cwd())
	const a = await h.owner.newConversation(project.id)
	const shown = h.updated(a.id, (view) => view.promptSuggestion !== undefined)
	await h.finishTurn(a.id, 'Fix the build')
	await shown
	const cleared = h.updated(a.id, (view) => view.promptSuggestion === undefined)
	h.owner.send(a.id, 'Something else')
	await cleared
	const listed = (await h.owner.listConversations(project.id)).find((row) => row.id === a.id)
	expect(listed?.promptSuggestion).toBeUndefined()
})

it('shows nothing when the host has nothing to suggest, and asks nothing of a host that cannot', async () => {
	const none = await harness({ FIXTURE_SUGGESTION: '' })
	const project = await none.owner.openProject(process.cwd())
	const a = await none.owner.newConversation(project.id)
	await none.finishTurn(a.id, 'Fix the build')
	// The host answers in order: once its next answer is in, the suggestion request has been answered.
	await none.owner.projectGit(project.id)
	expect(await none.asked()).toHaveLength(1)
	expect(
		(await none.owner.listConversations(project.id)).find((row) => row.id === a.id)
			?.promptSuggestion,
	).toBeUndefined()

	const old = await harness()
	const oldProject = await old.owner.openProject(process.cwd())
	const b = await old.owner.newConversation(oldProject.id)
	await old.finishTurn(b.id, 'Fix the build')
	expect(await old.asked()).toHaveLength(0)
})
