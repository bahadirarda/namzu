import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Message, type SessionId, createUserMessage } from '@namzu/sdk'
import type { Key } from 'ink'
import { render } from 'ink-testing-library'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { recordTurn } from '../__fixtures__/session-log.js'
import { readSavedFolders, saveFolders } from '../integrations/sessions/saved-folders.js'
import { savedPermissionMode } from '../integrations/sessions/saved-mode.js'
import {
	type CliSessions,
	type RecentConversation,
	conversationDir,
	listOtherFolders,
	listRecent,
	loadConversation,
	openSessions,
	readConversationRecords,
	recordAccountBound,
	recordPermissionMode,
	startConversation,
} from '../integrations/sessions/store.js'
import { holdWorking } from '../integrations/sessions/working.js'
import { namzuHomePath, resolveNamzuHome } from '../integrations/state/home.js'
import { trustDir } from '../integrations/trust/store.js'
import { createPal } from '../pals/store.js'
import { type ConversationMovesDeps, useConversationMoves } from './conversation-moves.js'

type Moves = ReturnType<typeof useConversationMoves>

/**
 * `/cd`, the folder question of `/resume`, and what the list does to a conversation: each acts on a
 * person's saved conversation, so each is held to the real store here, with the App's side faked.
 */

beforeEach(() => {
	// One home per test file; the "always" answer of one test must not decide the next.
	const config = join(resolveNamzuHome(), 'config.yaml')
	if (existsSync(config)) writeFileSync(config, '')
})

function folder(): string {
	return realpathSync(mkdtempSync(join(tmpdir(), 'namzu-moves-')))
}

const said = (content: string): Message => ({ role: 'assistant', content }) as Message

async function conversation(sessions: CliSessions, words: string): Promise<SessionId> {
	const id = await startConversation(sessions)
	await recordTurn(sessions, id, [createUserMessage(words), said(`answer to ${words}`)])
	return id
}

async function texts(sessions: CliSessions, id: SessionId): Promise<string> {
	return JSON.stringify(await loadConversation(sessions, id))
}

interface Setup {
	readonly here: string
	readonly there: string
	readonly sessions: CliSessions
	readonly current: SessionId
}

async function setup(): Promise<Setup> {
	const here = folder()
	const there = folder()
	trustDir(here)
	const sessions = await openSessions(here)
	const current = await conversation(sessions, 'the words of this folder')
	return { here, there, sessions, current }
}

/** The App's side of the hook: what it holds, and what it was told. */
function app(at: Setup, over: Partial<ConversationMovesDeps> = {}) {
	const told: string[] = []
	const errors: string[] = []
	const notices: (string | undefined)[] = []
	const phases: string[] = []
	const events: string[] = []
	let locked = false
	let entered: (context: unknown) => void = () => {}
	const enter = new Promise<Record<string, unknown>>((resolve) => {
		entered = resolve as (context: unknown) => void
	})
	let failed: () => void = () => {}
	const failure = new Promise<void>((resolve) => {
		failed = resolve
	})
	const contextFor = vi.fn((cwd: string, _carry?: object) => ({ cwd }) as never)
	let rows: readonly RecentConversation[] = []
	const open = vi.fn(async (_row: RecentConversation) => {})
	const deps: ConversationMovesDeps = {
		initial: { cwd: at.here } as never,
		folders: {
			contextFor,
			enter: (next) => {
				events.push('enter')
				entered(next)
			},
		},
		onOpenSession: undefined,
		ctxRef: { current: { cwd: at.here } as never },
		sessionsRef: { current: at.sessions },
		scopeRef: { current: { sessionId: at.current } },
		materializedRef: { current: true },
		palRef: { current: null },
		committedRef: { current: false },
		modeSourceRef: { current: 'default' },
		modeRef: { current: 'default' as never },
		// A question that has been on screen for longer than any settling beat.
		trustShownAtRef: { current: 0 },
		busy: () => false,
		lock: () => {
			if (locked) return false
			locked = true
			return true
		},
		unlock: () => {
			locked = false
		},
		settled: async () => {},
		unsaved: () => false,
		account: () => undefined,
		opened: () => events.push('opened'),
		backgroundRunning: () => 0,
		showIfRunning: async () => false,
		replyRunning: () => false,
		say: (text) => told.push(text),
		sayError: (text) => {
			errors.push(text)
			failed()
		},
		close: async () => {
			events.push('close')
		},
		clearScreen: () => {},
		setPhase: (phase) => phases.push(phase),
		setNotice: (text) => notices.push(text),
		open,
		order: () => 'updated' as never,
		setList: (update) => {
			rows = typeof update === 'function' ? update(rows) : update
		},
		setOthers: () => {},
		selectPrevious: () => {},
		changed: () => {},
		preview: () => {},
		...over,
	}
	let moves: Moves | undefined
	function Harness() {
		moves = useConversationMoves(deps)
		return null
	}
	render(<Harness />)
	return {
		get moves(): Moves {
			if (!moves) throw new Error('not mounted')
			return moves
		},
		told,
		errors,
		notices,
		phases,
		events,
		contextFor,
		open,
		enter,
		failure,
		locked: () => locked,
		setRows: (next: readonly RecentConversation[]) => {
			rows = next
		},
		rows: () => rows,
	}
}

const key = (over: Partial<Key> = {}) => over as Key

/** One turn of the event loop: what was queued before this, a render among it, has run. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

describe('/cd', () => {
	it('copies the conversation into the folder with the chosen mode, account and added folders, and leaves the original', async () => {
		const at = await setup()
		trustDir(at.there)
		await recordAccountBound(at.sessions, at.current, {
			accountId: 'work-account',
			provider: 'anthropic',
			reason: 'user_switch' as never,
		})
		saveFolders(conversationDir(at.sessions, at.current), ['/added/by/hand'])
		const before = await texts(at.sessions, at.current)
		const t = app(at, {
			modeRef: { current: 'plan' as never },
			modeSourceRef: { current: 'session' },
			account: () => 'work-account',
		})

		t.moves.changeFolder(`"${at.there}"`)
		const next = await t.enter

		expect(t.contextFor).toHaveBeenCalledWith(at.there, { mode: 'plan', account: 'work-account' })
		expect(t.events).toEqual(['close', 'enter'])
		const there = await openSessions(at.there)
		const id = next.initialConversationId as SessionId
		expect(id).not.toBe(at.current)
		expect(await texts(there, id)).toContain('the words of this folder')
		const records = (await readConversationRecords(there, id))?.records
		expect(savedPermissionMode(records)).toBe('plan')
		expect(records).toContainEqual(
			expect.objectContaining({ type: 'account_bound', accountId: 'work-account' }),
		)
		expect(readSavedFolders(conversationDir(there, id))).toEqual(['/added/by/hand'])
		expect(await texts(at.sessions, at.current)).toBe(before)
	})

	it("leaves the hooks of this folder's skills behind, and takes the person's own", async () => {
		const at = await setup()
		trustDir(at.there)
		const hooks = (skill: string, directory: string) => ({
			type: 'skill_hooks_attached',
			ignorable: true,
			skill,
			directory,
			grantsWithheld: false,
		})
		await recordTurn(at.sessions, at.current, [createUserMessage('use the skills')], {
			records: [
				hooks('of-this-project', join(at.here, '.namzu', 'skills', 'of-this-project')),
				hooks('of-the-person', join(folder(), 'skills', 'of-the-person')),
			],
		})
		const t = app(at)

		t.moves.changeFolder(at.there)
		const next = await t.enter

		const there = await openSessions(at.there)
		const facts = await readConversationRecords(there, next.initialConversationId as SessionId)
		expect(facts?.skillHooks.map((fact) => fact.skill)).toEqual(['of-the-person'])
	})

	it('leaves the mode to the folder when nobody chose one', async () => {
		const at = await setup()
		trustDir(at.there)
		const t = app(at, {
			modeRef: { current: 'auto' as never },
			modeSourceRef: { current: 'config-default' },
		})

		t.moves.changeFolder(at.there)
		await t.enter

		expect(t.contextFor).toHaveBeenCalledWith(at.there, {})
	})

	it.each([
		['a reply or command is running', { busy: () => true }, /Wait for the current reply/],
		['a shell or agent is running', { backgroundRunning: () => 1 }, /Stop the running shells/],
		['it is a Pal conversation', { palRef: { current: {} } }, /stays in its own folder/],
		['its history was never saved', { unsaved: () => true }, /could not be saved/],
	] as const)('stays put when %s', async (_why, over, message) => {
		const at = await setup()
		trustDir(at.there)
		const t = app(at, over)

		t.moves.changeFolder(at.there)

		expect(t.told.join('\n')).toMatch(message)
		expect(t.events).toEqual([])
		expect(t.locked()).toBe(false)
		expect(await listRecent(await openSessions(at.there))).toEqual([])
	})

	it('says so for the folder it is already in and for what is not a folder', async () => {
		const at = await setup()
		const t = app(at)

		t.moves.changeFolder(at.here)
		t.moves.changeFolder('no-such-folder')

		expect(t.told[0]).toBe(`Already working in ${at.here}`)
		expect(t.told[1]).toBe(`No folder at ${join(at.here, 'no-such-folder')}.`)
		expect(t.events).toEqual([])
	})

	it('asks before a folder never trusted, and refusing closes and copies nothing', async () => {
		const at = await setup()
		const t = app(at)

		t.moves.changeFolder(at.there)
		expect(t.phases).toEqual(['trust'])
		t.moves.trustKey('n', key())

		expect(t.phases).toEqual(['trust', 'ready'])
		expect(t.events).toEqual([])
		expect(await listRecent(await openSessions(at.there))).toEqual([])
	})

	it('moves once the folder is trusted at that question', async () => {
		const at = await setup()
		const t = app(at)

		t.moves.changeFolder(at.there)
		t.moves.trustKey('y', key())
		const next = await t.enter

		expect(next.cwd).toBe(at.there)
		expect(await listRecent(await openSessions(at.there))).toHaveLength(1)
	})

	it('lets go of the session again when the move fails, so it can be asked again', async () => {
		const at = await setup()
		trustDir(at.there)
		let broken = true
		const t = app(at, {
			settled: async () => {
				if (broken) throw new Error('disk went away')
			},
		})

		t.moves.changeFolder(at.there)
		await t.failure
		expect(t.locked()).toBe(false)
		expect(t.events).toEqual([])

		broken = false
		t.moves.changeFolder(at.there)
		await t.enter
		expect(t.events).toEqual(['close', 'enter'])
	})
})

describe('a conversation of another folder', () => {
	async function other() {
		const at = await setup()
		trustDir(at.there)
		const sessions = await openSessions(at.there)
		const id = await conversation(sessions, 'the words of the other folder')
		await recordPermissionMode(sessions, id, 'plan')
		saveFolders(conversationDir(sessions, id), ['/added/there'])
		const row = (await listOtherFolders(at.sessions)).find((each) => each.id === id)
		if (!row) throw new Error('not listed')
		return { at, theirs: sessions, id, row }
	}

	it('is asked about, and answering its own folder opens that conversation there', async () => {
		const { at, theirs, id, row } = await other()
		const t = app(at)

		t.moves.openOtherRow(row)
		await turn()
		expect(t.moves.folderQuestion?.conv.id).toBe(id)
		t.moves.questionKey('1', key())
		const next = await t.enter

		expect(next.cwd).toBe(at.there)
		expect(next.initialConversationId).toBe(id)
		expect(await listRecent(theirs)).toHaveLength(1)
		expect(await listRecent(at.sessions)).toHaveLength(1)
	})

	it('is copied here with its name, mode and added folders when that is the answer', async () => {
		const { at, theirs, id, row } = await other()
		let opened: (row: RecentConversation) => void = () => {}
		const copy = new Promise<RecentConversation>((resolve) => {
			opened = resolve
		})
		const t = app(at, { open: async (conv) => opened(conv) })

		t.moves.openOtherRow(row)
		t.moves.questionKey('2', key())
		const here = await copy

		expect(here.id).not.toBe(id)
		expect(here.folder).toBeUndefined()
		expect(await texts(at.sessions, here.id)).toContain('the words of the other folder')
		const records = (await readConversationRecords(at.sessions, here.id))?.records
		expect(savedPermissionMode(records)).toBe('plan')
		expect(readSavedFolders(conversationDir(at.sessions, here.id))).toEqual(['/added/there'])
		expect(await listRecent(theirs)).toHaveLength(1)
		expect(t.events).toEqual([])
	})

	it('is not moved to when it runs in the background: it is shown where it runs', async () => {
		const { at, id, row } = await other()
		let asked: (conversationId: string) => void = () => {}
		const shown = new Promise<string>((resolve) => {
			asked = resolve
		})
		const t = app(at, {
			showIfRunning: async (conversationId) => {
				asked(conversationId)
				return true
			},
		})

		t.moves.openOtherRow(row)
		t.moves.questionKey('1', key())

		expect(await shown).toBe(id)
		await new Promise((resolve) => setImmediate(resolve))
		expect(t.events).toEqual([])
		expect(t.phases).not.toContain('trust')
		expect(t.told).toEqual([])
	})

	it('writes an "always" answer to the config and does not ask again', async () => {
		const { at, row } = await other()
		const t = app(at)

		t.moves.openOtherRow(row)
		t.moves.questionKey('3', key())
		await t.enter

		expect(readFileSync(join(resolveNamzuHome(), 'config.yaml'), 'utf8')).toMatch(
			/resumeFolder: session/,
		)
		const phases = t.phases.length
		t.moves.openOtherRow(row)
		await turn()
		expect(t.moves.folderQuestion).toBeNull()
		expect(t.phases.length).toBeGreaterThan(phases)
	})

	it('forks into a folder no longer trusted only after the trust question is answered yes', async () => {
		const at = await setup()
		const sessions = await openSessions(at.there)
		const id = await conversation(sessions, 'never trusted there')
		const row = (await listOtherFolders(at.sessions)).find((each) => each.id === id)
		if (!row) throw new Error('not listed')

		const refused = app(at)
		refused.moves.openOtherRow(row, true)
		refused.moves.questionKey('1', key())
		// The question follows the look for a running one.
		await vi.waitFor(() => expect(refused.phases).toContain('trust'))
		refused.moves.trustKey('n', key())
		expect(await listRecent(sessions)).toHaveLength(1)

		const accepted = app(at)
		accepted.moves.openOtherRow(row, true)
		accepted.moves.questionKey('1', key())
		await vi.waitFor(() => expect(accepted.phases).toContain('trust'))
		accepted.moves.trustKey('y', key())
		const next = await accepted.enter

		expect(next.initialConversationId).not.toBe(id)
		expect(await listRecent(sessions)).toHaveLength(2)
	})

	it('is not opened in its folder when it works in its own worktree, and the session stays', async () => {
		const { at, theirs, id, row } = await other()
		writeFileSync(
			join(conversationDir(theirs, id), 'worktree.json'),
			JSON.stringify({
				version: 1,
				label: 'w',
				path: '/somewhere/w',
				branch: 'b',
				baseCommit: 'c',
				repoRoot: at.there,
			}),
		)
		const t = app(at)

		t.moves.openOtherRow(row)
		t.moves.questionKey('1', key())
		await t.failure

		expect(t.errors.join('\n')).toContain('works in its own worktree')
		expect(t.events).toEqual([])
		expect(t.locked()).toBe(false)
	})

	it("of a Pal's folder is left where it is", async () => {
		const at = await setup()
		mkdirSync(namzuHomePath(), { recursive: true })
		const pal = createPal({ name: 'Keeper' })
		const t = app(at)

		t.moves.openOtherRow({
			...({} as RecentConversation),
			folder: 'Keeper',
			folderPath: pal.workspace,
		})

		expect(t.notices.at(-1)).toMatch(/Open Namzu in that folder/)
		expect(t.phases).toEqual([])
	})
})

describe('the list: archive, delete and fork', () => {
	async function listed() {
		const at = await setup()
		const id = await conversation(at.sessions, 'the one acted on')
		const rows = await listRecent(at.sessions)
		const row = rows.find((each) => each.id === id)
		if (!row) throw new Error('not listed')
		return { at, id, row, rows }
	}

	it('deletes only the row asked for', async () => {
		const { at, row, rows } = await listed()
		const t = app(at)
		t.setRows(rows)

		await t.moves.remove(row)

		expect(t.notices.at(-1)).toMatch(/^Deleted/)
		expect(t.rows().map((each) => each.id)).toEqual([at.current])
		expect((await listRecent(at.sessions)).map((each) => each.id)).toEqual([at.current])
	})

	it('keeps a conversation that still has work running', async () => {
		const { at, id, row, rows } = await listed()
		const t = app(at)
		t.setRows(rows)
		const release = holdWorking(namzuHomePath(), id)

		await t.moves.remove(row)
		release()

		expect(t.notices.at(-1)).toMatch(/^Not deleted\. Stop this conversation/)
		expect(t.rows()).toHaveLength(2)
		expect(await texts(at.sessions, id)).toContain('the one acted on')
	})

	it('archives the row asked for, and refuses in a Pal conversation', async () => {
		const { at, id, row, rows } = await listed()
		const pal = app(at, { palRef: { current: {} } })
		await pal.moves.archive(row)
		expect(await listRecent(at.sessions)).toHaveLength(2)

		const t = app(at)
		t.setRows(rows)
		await t.moves.archive(row)

		expect(t.notices.at(-1)).toMatch(/^Archived/)
		expect((await listRecent(at.sessions)).map((each) => each.id)).toEqual([at.current])
		expect(await texts(at.sessions, id)).toContain('the one acted on')
	})

	it('forks with the saved mode and added folders, leaving the original', async () => {
		const { at, id, row } = await listed()
		await recordPermissionMode(at.sessions, id, 'plan')
		saveFolders(conversationDir(at.sessions, id), ['/added'])
		const t = app(at)

		await t.moves.fork(row)

		const copy = t.open.mock.calls[0]?.[0]
		expect(copy?.id).not.toBe(id)
		const records = (await readConversationRecords(at.sessions, copy?.id as SessionId))?.records
		expect(savedPermissionMode(records)).toBe('plan')
		expect(readSavedFolders(conversationDir(at.sessions, copy?.id as SessionId))).toEqual([
			'/added',
		])
		expect(await listRecent(at.sessions)).toHaveLength(3)
	})
})

describe('/new and /resume while a reply runs', () => {
	it('open another session and leave the conversation being answered out of its list', async () => {
		const at = await setup()
		const onOpenSession = vi.fn(async () => true)
		const wait = vi.fn()
		const t = app(at, { onOpenSession, replyRunning: () => true })

		t.moves.openBeside('/new', wait)
		t.moves.openBeside('/resume "billing"', wait)
		await turn()

		expect(t.events).toEqual(['opened', 'opened'])

		expect(onOpenSession).toHaveBeenNthCalledWith(1, at.here, undefined)
		expect(onOpenSession).toHaveBeenNthCalledWith(2, at.here, {
			query: 'billing',
			beside: at.current,
		})
		expect(wait).not.toHaveBeenCalled()
	})

	it.each<[string, Partial<ConversationMovesDeps>, string]>([
		['no session can be shown beside this one', { onOpenSession: undefined }, '/resume'],
		[
			'the host does not open one',
			{ onOpenSession: () => Promise.resolve(false) },
			'/resume words',
		],
		['opening it fails', { onOpenSession: () => Promise.reject(new Error('x')) }, '/new'],
		['it is a Pal conversation', { palRef: { current: {} } }, '/new'],
		['the command is another one', {}, '/clear'],
	])('wait for the reply when %s', async (_why, over, typed) => {
		const at = await setup()
		let waited: () => void = () => {}
		const waiting = new Promise<void>((resolve) => {
			waited = resolve
		})
		const t = app(at, {
			onOpenSession: async () => true,
			replyRunning: () => true,
			...over,
		})

		t.moves.openBeside(typed, () => waited())
		await waiting

		expect(t.events).toEqual([])
	})
})
