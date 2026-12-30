import { describe, expect, it } from 'vitest'
import type { KeptRow, KeptSource } from '../../keep/rows.js'
import type { SessionRequest } from '../host.js'
import { setup } from './support/harness.js'

const CTRL_X = '\x18'
const UP = '\x1b[A'
const DOWN = '\x1b[B'

/** Conversations left running, as the agents screen lists and ends them. */
function rig(first: KeptRow) {
	let rows: KeptRow[] = [first]
	const stopped: string[] = []
	const forgotten: string[] = []
	const said: [string, string][] = []
	const source: KeptSource = {
		rows: () => rows,
		say: async (id, text) => {
			said.push([id, text])
			return true
		},
		tidy: async () => {},
		// As the holder does: the program ends and the record stays, saying so.
		stop: async (id) => {
			stopped.push(id)
			rows = rows.map((row) => (row.id === id ? { ...row, state: 'done' } : row))
		},
		forget: async (id) => {
			forgotten.push(id)
			rows = rows.filter((row) => row.id !== id)
		},
	}
	const requests: SessionRequest[] = []
	const t = setup(
		{ columns: 120, rows: 36 },
		{
			agentsScreen: true,
			kept: source,
			spec: (request) => {
				requests.push(request)
				return { file: 'node', args: ['bin.js'], cwd: request.cwd, env: {} }
			},
		},
	)
	t.host.start()
	const entry = () => t.host.roster.entries.find((each) => each.kept?.id === first.id)
	const text = async () => {
		await t.frame()
		return (await t.screen()).join('\n')
	}
	const becomes = (over: Partial<KeptRow>) => {
		rows = rows.map((row) => ({ ...row, ...over }))
		;(t.host as unknown as { syncKept(): void }).syncKept()
	}
	return { ...t, requests, stopped, forgotten, said, entry, text, becomes }
}

const row = (over: Partial<KeptRow> = {}): KeptRow => ({
	id: 'ab12cd34',
	folder: '/work/site',
	name: 'billing work',
	conversationId: 'c1',
	state: 'waiting',
	...over,
})

describe('a conversation left running on the agents screen', () => {
	it('is listed in its folder under its name, as waiting for an answer', async () => {
		const t = rig(row())

		expect(t.entry()?.activity()).toBe('needs-approval')
		expect(t.host.roster.workspaceOf(t.entry() as never)?.cwd).toBe('/work/site')
		expect(await t.text()).toContain('billing work')
		// Listing it starts nothing on the conversation.
		expect(t.requests.filter((request) => request.kept !== undefined)).toEqual([])
	})

	it('is opened by attaching to it', () => {
		const t = rig(row({ state: 'idle' }))
		const entry = t.entry() as NonNullable<ReturnType<typeof t.entry>>

		t.host.roster.select(entry)
		t.host.openWorkspaces()
		;(t.host as unknown as { ensureStarted(e: unknown): void }).ensureStarted(entry)

		expect(t.requests.at(-1)).toMatchObject({ kept: 'ab12cd34' })
	})

	it('goes by the conversation the program is on now', () => {
		const t = rig(row({ state: 'idle' }))
		const entry = t.entry()

		t.becomes({ conversationId: 'c2' })
		expect(entry?.conversationId).toBe('c2')
		expect(entry?.resume).toBe('c2')

		// Cleared, it is on none that is saved.
		t.becomes({ conversationId: undefined })
		expect(entry?.conversationId).toBeUndefined()
	})

	const settled = () => new Promise<void>((resolve) => setImmediate(resolve))
	/** Up from the folder's own new session, past its folder, to the row above. */
	const onIt = (t: ReturnType<typeof rig>) => {
		t.type(UP)
		t.type(UP)
	}

	it('is ended by ctrl+x and stays listed until a second press takes it off', async () => {
		const t = rig(row({ state: 'working' }))
		await t.text()
		onIt(t)

		t.type(CTRL_X)
		await settled()

		expect(t.stopped).toEqual(['ab12cd34'])
		expect(t.forgotten).toEqual([])
		const screen = await t.text()
		expect(screen).toContain('ctrl+x again to delete billing work from the list')
		expect(screen).toContain('billing work')

		t.type(CTRL_X)
		await settled()

		expect(t.forgotten).toEqual(['ab12cd34'])
		expect(t.entry()).toBeUndefined()
	})

	it('is not taken off by a second press that comes after two seconds', async () => {
		const t = rig(row({ state: 'working' }))
		await t.text()
		onIt(t)
		t.type(CTRL_X)
		await settled()

		t.tick(2000)
		t.type(CTRL_X)
		await settled()

		expect(t.forgotten).toEqual([])
		// It has ended already, so nothing is asked to stop twice.
		expect(t.stopped).toEqual(['ab12cd34'])
	})
})

describe('a reply to a conversation left running', () => {
	/** An idle row lies below the folder's own sessions, a waiting one above them. */
	const reply = (t: ReturnType<typeof rig>, ...to: string[]) => {
		for (const key of to) t.type(key)
		t.type(' ')
		t.type('go on')
		t.type('\r')
	}

	it('is handed over as a message, never typed into its terminal', async () => {
		const t = rig(row({ state: 'idle' }))
		await t.text()

		reply(t, DOWN, DOWN)

		expect(t.said).toEqual([['ab12cd34', 'go on']])
		expect(t.spawned.flatMap((pty) => (pty as unknown as { writes: string[] }).writes)).toEqual([])
	})

	it('stays in the panel while the conversation waits on the person', async () => {
		const t = rig(row({ state: 'waiting' }))
		await t.text()

		reply(t, UP, UP)

		expect(t.said).toEqual([])
		const screen = await t.text()
		expect(screen).toContain('is waiting on an answer: open it')
		expect(screen).toContain('go on')
	})
})

describe('a terminal onto a conversation left running', () => {
	function opened() {
		const t = rig(row({ state: 'idle' }))
		const entry = t.entry() as NonNullable<ReturnType<typeof t.entry>>
		t.host.roster.select(entry)
		t.host.openWorkspaces()
		;(t.host as unknown as { openFull(): void }).openFull()
		return { ...t, pane: entry, viewer: () => t.spawned.at(-1) }
	}

	it('is closed once it is off the screen, since it counts as someone looking', async () => {
		const t = opened()
		const viewer = t.viewer()
		await t.frame()
		expect(viewer?.kills).toEqual([])
		;(t.host as unknown as { leaveFull(e: unknown): void }).leaveFull(t.pane)
		;(t.host as unknown as { setView(v: string): void }).setView('agents')
		await t.frame()

		expect(viewer?.kills).toEqual(['SIGHUP'])
		expect(t.pane.child).toBeUndefined()
		expect(t.pane.conversationId).toBe('c1')
	})

	it('is closed when nobody looks at the process that shows it', () => {
		const t = opened()

		t.host.closeViewers()

		expect(t.viewer()?.kills).toEqual(['SIGHUP'])
		expect(t.pane.child).toBeUndefined()
	})

	it('is opened anew after it has let go', () => {
		const t = opened()
		const first = t.viewer() as unknown as { end(code: number): void }
		first.end(0)
		const before = t.requests.length
		;(t.host as unknown as { ensureStarted(e: unknown): void }).ensureStarted(t.pane)

		expect(t.requests).toHaveLength(before + 1)
		expect(t.requests.at(-1)).toMatchObject({ kept: 'ab12cd34' })
		expect(t.pane.child?.status).not.toBe('exited')
	})
})

describe('what counts as work that leaving would cut off', () => {
	it('includes, for a process nobody is asked about, a session starting or with an agent going', () => {
		const t = setup()
		t.host.start()
		const entry = t.host.roster.selected as NonNullable<typeof t.host.roster.selected>
		;(t.host as unknown as { ensureStarted(e: unknown): void }).ensureStarted(entry)

		expect(entry.activity()).toBe('starting')
		expect(t.host.othersWorking()).toBe(false)
		expect(t.host.othersBusy()).toBe(true)

		entry.reported = 'idle'
		expect(t.host.othersBusy()).toBe(false)

		entry.agents = [{ id: 'a', kind: 'task', state: 'working', name: 'sleep', since: 0 }]
		expect(t.host.othersWorking()).toBe(false)
		expect(t.host.othersBusy()).toBe(true)
	})

	it('is not a conversation left running, which goes on without this process', () => {
		const t = rig(row({ state: 'working' }))
		const entry = t.entry() as NonNullable<ReturnType<typeof t.entry>>
		t.host.openWorkspaces()
		;(t.host as unknown as { ensureStarted(e: unknown): void }).ensureStarted(entry)

		expect(entry.activity()).toBe('working')
		expect(t.host.othersWorking()).toBe(false)
		// The same pane, were it a session of this process, is.
		entry.kept = undefined
		entry.reported = 'busy'
		expect(t.host.othersWorking()).toBe(true)
	})
})
