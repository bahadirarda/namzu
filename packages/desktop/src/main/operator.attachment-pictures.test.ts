import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import type { DesktopEvent } from '../shared/protocol.js'
import { DesktopConversationStore } from './desktop-conversation-store.js'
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

const PNG =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
const THUMB = Buffer.from('small copy')
const shrinkPicture = (_bytes: Buffer, _type: string, edge: number) => ({
	mediaType: 'image/jpeg',
	data: Buffer.concat([THUMB, Buffer.from(String(edge))]),
})

async function setup(env: NodeJS.ProcessEnv = {}, withShrink = true) {
	const root = await mkdtemp(join(tmpdir(), 'namzu-desktop-pictures-'))
	directories.push(root)
	const log = join(root, 'requests.ndjson')
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [{ id: 'project', path: process.cwd() }],
		conversations: [
			{
				view: {
					id: 'saved',
					projectId: 'project',
					title: 'Saved title',
					updatedAt: '2026-10-04T00:00:00.000Z',
				},
				runtimeSessionId: 'runtime-saved',
				hasPrompted: true,
				draft: '',
				draftSettings: {},
				providerSelection: { provider: 'fixture', model: 'model' },
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const events: DesktopEvent[] = []
	const waiting: {
		match: (event: DesktopEvent) => boolean
		resolve: (event: DesktopEvent) => void
	}[] = []
	const next = (match: (event: DesktopEvent) => boolean) =>
		new Promise<DesktopEvent>((resolve) => waiting.push({ match, resolve }))
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: { ...process.env, FIXTURE_REQUEST_LOG: log, ...env },
		},
		(event) => {
			events.push(event)
			for (const waiter of waiting.splice(0)) {
				if (waiter.match(event)) waiter.resolve(event)
				else waiting.push(waiter)
			}
		},
		root,
		undefined,
		undefined,
		undefined,
		undefined,
		withShrink ? { shrinkPicture } : {},
	)
	owners.push(owner)
	const project = await owner.openProject(process.cwd())
	const requests = async () =>
		(await readFile(log, 'utf8'))
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as { method: string; params?: Record<string, unknown> })
	return { owner, project, next, requests }
}

const savedRows = JSON.stringify([
	{
		role: 'user',
		text: 'Look\n\nAttached image: "dot.png"',
		messageId: 'journal-1',
		attachmentRefs: [{ index: 0, mediaType: 'image/png', bytes: 70 }],
	},
	{ role: 'assistant', text: 'A dot.' },
])
const engine = {
	FIXTURE_HISTORY_ROWS: savedRows,
	FIXTURE_ATTACHMENT_IMAGE: JSON.stringify({ mediaType: 'image/png', data: PNG, bytes: 70 }),
}

it('ties a reopened conversation’s picture chips to the engine, with their size and no copy yet', async () => {
	const { owner, project } = await setup(engine)
	const thread = (await owner.openConversation(project.id, 'saved')).thread
	expect(thread?.messages[0]?.attachments).toEqual([
		{
			id: 'history-0-0',
			name: 'dot.png',
			kind: 'image',
			size: 70,
			mediaType: 'image/png',
			source: { messageId: 'journal-1', index: 0 },
		},
	])
})

it('reads a small copy once, keeps it, and reads the whole picture only when asked', async () => {
	const { owner, project, requests } = await setup(engine)
	await owner.openConversation(project.id, 'saved')
	const small = await owner.readAttachmentImage('saved', 'journal-1', 0, false)
	expect(small).toBe(
		`data:image/jpeg;base64,${Buffer.concat([THUMB, Buffer.from('480')]).toString('base64')}`,
	)
	expect(await owner.readAttachmentImage('saved', 'journal-1', 0, false)).toBe(small)
	const reads = async () =>
		(await requests()).filter((request) => request.method === 'namzu/conversations/attachment')
	expect(await reads()).toHaveLength(1)
	expect(await owner.readAttachmentImage('saved', 'journal-1', 0, true)).toBe(
		`data:image/png;base64,${PNG}`,
	)
	expect(await reads()).toHaveLength(2)
})

it('shows the whole picture when it cannot be made smaller, and refuses what the engine does not hold', async () => {
	const { owner, project } = await setup(engine, false)
	await owner.openConversation(project.id, 'saved')
	expect(await owner.readAttachmentImage('saved', 'journal-1', 0, false)).toBe(
		`data:image/png;base64,${PNG}`,
	)
	await expect(owner.readAttachmentImage('saved', 'journal-1', 1, false)).rejects.toThrow(
		'unavailable',
	)
	await expect(owner.readAttachmentImage('saved', 'live:abc', 0, false)).rejects.toThrow(
		'unavailable',
	)
	await expect(owner.readAttachmentImage('saved', '', 0, false)).rejects.toThrow('unavailable')
})

it('never asks an engine that does not offer the read', async () => {
	const { owner, project, requests } = await setup({ FIXTURE_HISTORY_ROWS: savedRows })
	await owner.openConversation(project.id, 'saved')
	await expect(owner.readAttachmentImage('saved', 'journal-1', 0, false)).rejects.toThrow(
		'unavailable',
	)
	expect(
		(await requests()).some((request) => request.method === 'namzu/conversations/attachment'),
	).toBe(false)
})

it('keeps a small copy of a sent picture in the transcript while the engine gets the whole picture', async () => {
	const { owner, project, next } = await setup({})
	const conversation = await owner.newConversation(project.id)
	const bytes = Buffer.from(PNG, 'base64')
	const files = owner.addAttachments(conversation.id, [{ name: 'dot.png', bytes }])
	expect(files[0]?.preview).toBe(`data:image/png;base64,${PNG}`)
	const sent = next((event) => event.kind === 'prompt' && event.sessionId === conversation.id)
	owner.send(conversation.id, 'Look', { attachmentIds: files.map((file) => file.id) })
	const prompt = await sent
	if (prompt?.kind !== 'prompt') throw new Error('Missing prompt event')
	expect(prompt.attachments?.[0]?.preview).toBe(
		`data:image/jpeg;base64,${Buffer.concat([THUMB, Buffer.from('1024')]).toString('base64')}`,
	)
	// The chip in the composer's own list is untouched.
	expect(files[0]?.preview).toBe(`data:image/png;base64,${PNG}`)
})
