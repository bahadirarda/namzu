import { existsSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { DesktopConversationStore } from './desktop-conversation-store.js'
import { Operator } from './operator.js'
import { tmpRoot } from './test-temp-root.js'
import type { FolderTrustGuard } from './trusted-folders.js'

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

const rows = [
	{ role: 'user', text: 'Which one?', messageId: 'asked' },
	{ role: 'assistant', text: 'This one.', messageId: 'answered' },
]
const history = { messages: rows, partial: false }

/** One saved project, whose engine tells the conversation it is started for. */
function setup({
	tells = [{ history }] as object[],
	view = {} as object,
	hasPrompted = true,
	changed = [] as string[],
	paused = false,
} = {}) {
	const root = tmpRoot('namzu-first-')
	const path = tmpRoot('namzu-first-folder-')
	const log = join(tmpRoot('namzu-first-log-'), 'requests')
	directories.push(root, path, join(log, '..'))
	const updatedAt = '2026-10-04T00:00:00.000Z'
	new DesktopConversationStore(root).write({
		version: 1,
		projects: [{ id: 'project', path }],
		conversations: [
			{
				view: { id: 'saved', projectId: 'project', title: 'Saved', updatedAt, ...view },
				runtimeSessionId: 'runtime-saved',
				hasPrompted,
				draft: '',
			},
			{
				view: { id: 'beside', projectId: 'project', title: 'Beside', updatedAt },
				runtimeSessionId: 'runtime-beside',
				hasPrompted: true,
				draft: '',
			},
		],
		projectDrafts: [],
		attachments: [],
	})
	const owner = new Operator(
		{
			program: process.execPath,
			args: [fileURLToPath(new URL('./__fixtures__/rpc-process.mjs', import.meta.url))],
			env: {
				...process.env,
				FIXTURE_REQUEST_LOG: log,
				FIXTURE_HISTORY_ROWS: JSON.stringify(rows),
				FIXTURE_FIRST_READ: JSON.stringify(tells),
			},
		},
		() => undefined,
		root,
		undefined,
		undefined,
		undefined,
		{ check: async () => changed, record: async () => undefined } as unknown as FolderTrustGuard,
		{
			environment: {
				paused: () => paused,
				directories: () => [],
				engineStarted: () => undefined,
			} as never,
		},
	)
	owners.push(owner)
	owner.expectProjects([path])
	const reads = () =>
		existsSync(log)
			? readFileSync(log, 'utf8')
					.split('\n')
					.filter(Boolean)
					.map((line) => JSON.parse(line))
					.filter((row) => row.method === 'namzu/conversations/history').length
			: 0
	return { owner, path, reads }
}

it('gives the window what the starting engine told, and reads it all the same', async () => {
	const { owner, path, reads } = setup()
	owner.nameFirstReads(['saved', 'beside'])
	const [early, beside, elsewhere] = [
		owner.firstTold('project', 'saved'),
		owner.firstTold('project', 'beside'),
		owner.firstTold('another project', 'saved'),
	]
	const opening = owner.openProject(path)
	const told = await early
	expect(told?.messages.map((message) => message.text)).toEqual(['Which one?', 'This one.'])
	expect(await beside).toBeNull()
	expect(await elsewhere).toBeNull()
	await opening
	expect(await owner.openConversation('project', 'saved')).toEqual(told)
	expect(reads()).toBe(1)
	// Only the start had something to tell.
	owner.restoreAnswered(path)
	expect(await owner.firstTold('project', 'saved')).toBeNull()
})

it('answers with nothing once the start is over where the engine tells nothing', async () => {
	const { owner, path } = setup({ tells: [] })
	owner.nameFirstReads(['saved'])
	const waiting = owner.firstTold('project', 'saved')
	await owner.openProject(path)
	expect(await waiting).toBeNull()
})

it('answers with nothing where the folder could not be opened at all', async () => {
	const { owner, path } = setup()
	owner.nameFirstReads(['saved'])
	const waiting = owner.firstTold('project', 'saved')
	owner.settleExpectedProject(path)
	expect(await waiting).toBeNull()
})

it('keeps it back when the settings of the folder are not those the person trusted', async () => {
	const { owner, path } = setup({ changed: ['hooks'] })
	owner.nameFirstReads(['saved'])
	const waiting = owner.firstTold('project', 'saved')
	await owner.openProject(path)
	expect(await waiting).toBeNull()
})

for (const [what, options] of [
	['a Pal', { view: { palId: 'pal' } }],
	['a conversation nothing was sent in', { hasPrompted: false }],
	['a paused project', { paused: true }],
] as const)
	it(`does not name ${what} to an engine`, async () => {
		const { owner, path } = setup(options)
		owner.nameFirstReads(['saved'])
		const waiting = owner.firstTold('project', 'saved')
		await owner.openProject(path)
		expect(await waiting).toBeNull()
	})
