import type { PeerRecord } from '@namzu/sdk'
import { describe, expect, it } from 'vitest'
import type { FakePty } from '../../terminal/__tests__/support/fake-pty.js'
import { HeadlessScreen } from '../../terminal/screen.js'
import type { WorkspaceConversations } from '../conversations.js'
import type { SessionRequest } from '../host.js'
import { recordForPid } from '../peers.js'
import type { LocalPaneSession } from '../session.js'
import { workspacesFolderSignal, workspacesSignal } from '../signal.js'
import type { SavedLayout } from '../store.js'
import { FakePeers } from './support/fake-peers.js'
import { setup } from './support/harness.js'

const CTRL_R = '\x12'
const CTRL_O = '\x0f'
const CTRL_G = '\x07'
const CTRL_D = '\x04'
const CTRL_W = '\x17'

/**
 * Rename, fork, archive, delete and a new worktree from the agents screen. Each acts on a saved
 * conversation, so the test reads which one, in which folder, reached the store.
 */

function fakeConversations(over: Partial<WorkspaceConversations> = {}) {
	const calls: unknown[][] = []
	const made: WorkspaceConversations = {
		rename: async (...args) => void calls.push(['rename', ...args]),
		archive: async (...args) => void calls.push(['archive', ...args]),
		remove: async (...args) => void calls.push(['remove', ...args]),
		fork: async (...args) => {
			calls.push(['fork', ...args])
			return 'the-copy'
		},
		worktree: async (cwd) => {
			calls.push(['worktree', cwd])
			return '/work/namzu-w1'
		},
		...over,
	}
	return { calls, made }
}

/** The host with one session, on conversation `c1`, seen from the list. */
async function list(
	conversations: WorkspaceConversations,
	extra: Parameters<typeof setup>[1] = {},
) {
	const peers = new FakePeers()
	const requests: SessionRequest[] = []
	const t = setup(
		{ columns: 120, rows: 36 },
		{
			agentsScreen: true,
			peers,
			conversations,
			spec: (request) => {
				requests.push(request)
				return { file: 'node', args: ['bin.js'], cwd: request.cwd, env: {} }
			},
			...extra,
		},
	)
	t.host.start()
	t.type('\r')
	const slot = requests[0]?.slot as string
	const publish = (more: Record<string, unknown> = {}) => {
		peers.publish(slot, 'idle', {
			cwd: '/work/namzu',
			title: 'billing work',
			conversationId: 'c1',
			...more,
		} as Partial<PeerRecord>)
		t.host.readStatus()
	}
	publish()
	const pty = t.spawned[0] as FakePty
	const leave = async () => {
		pty.print(workspacesSignal('zoom-out'))
		await t.frame()
	}
	await leave()
	const text = async () => {
		await t.frame()
		return (await t.screen()).join('\n')
	}
	/** Lets the program that was asked to stop end, and what waited for that go on. */
	const stop = async () => {
		pty.end(0)
		await new Promise<void>((resolve) => setImmediate(resolve))
	}
	const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
	return { ...t, peers, requests, slot, pty, publish, text, stop, settle, leave }
}

describe.each([
	['archive', CTRL_G, 'archive', 'Archive billing work?', 'Archived billing work'],
	['delete', CTRL_D, 'remove', 'Permanently delete billing work', 'Deleted billing work'],
] as const)('%s from the agents screen', (_name, pressed, method, asks, done) => {
	it('asks first, stops the program, and only then acts on that conversation', async () => {
		const store = fakeConversations()
		const t = await list(store.made)

		t.type(pressed)
		expect(await t.text()).toContain(asks)
		expect(store.calls).toEqual([])
		t.type(pressed)
		await t.settle()
		expect(t.pty.kills).toContain('SIGHUP')
		expect(store.calls).toEqual([])
		await t.stop()

		expect(store.calls).toEqual([[method, '/work/namzu', 'c1']])
		expect(await t.text()).toContain(done)
	})

	it('asks again when the row is on another conversation by the second key', async () => {
		const store = fakeConversations()
		const t = await list(store.made)

		t.type(pressed)
		t.publish({ conversationId: 'c2' })
		t.type(pressed)
		await t.settle()

		expect(t.pty.kills).toEqual([])
		expect(store.calls).toEqual([])
		expect(await t.text()).toContain(asks)

		t.type(pressed)
		await t.settle()
		await t.stop()
		expect(store.calls).toEqual([[method, '/work/namzu', 'c2']])
	})

	it('says why it was refused and leaves the conversation startable', async () => {
		const refuse = async () => {
			throw new Error('Stop its work first.')
		}
		const t = await list(fakeConversations({ archive: refuse, remove: refuse }).made)

		t.type(pressed)
		t.type(pressed)
		await t.settle()
		await t.stop()

		expect(await t.text()).toContain('Stop its work first.')
		expect(await t.text()).toContain('billing work')
		t.type('\r')
		expect(t.requests.at(-1)).toMatchObject({ slot: t.slot, resume: 'c1' })
	})
})

describe('renaming from the agents screen', () => {
	it('names the conversation it was typed for, though the row moved on meanwhile', async () => {
		const store = fakeConversations()
		const t = await list(store.made)

		t.type(CTRL_R)
		for (const c of 'invoices') t.type(c)
		t.publish({ conversationId: 'c2', title: 'another talk' })
		t.type('\r')
		await t.settle()

		expect(store.calls).toEqual([['rename', '/work/namzu', 'c1', 'invoices']])
		const after = await t.text()
		expect(after).toContain('another talk')
		expect(after).toContain('Renamed to invoices')
	})

	it('drops the new name from the row once the pane is on another conversation', async () => {
		const t = await list(fakeConversations().made)

		t.type(CTRL_R)
		for (const c of 'invoices') t.type(c)
		t.type('\r')
		await t.settle()
		expect(await t.text()).toMatch(/^❯ .*invoices/mu)

		t.publish({ conversationId: 'c2', title: undefined })

		expect(await t.text()).not.toMatch(/^❯ .*invoices/mu)
	})
})

describe('a click while a name is being typed', () => {
	it('puts the name away, so it does not go to the row clicked', async () => {
		const store = fakeConversations()
		const t = await list(store.made)
		// A second row to click: the copy of this one.
		t.type(CTRL_O)
		await t.settle()
		await t.leave()
		const lines = (await t.text()).split('\n')
		const other = lines.findIndex((line) => /^ .*∙ billing work/u.test(line))
		expect(other).toBeGreaterThan(-1)

		t.type(CTRL_R)
		for (const c of 'invoices') t.type(c)
		expect(await t.text()).toContain('invoices')
		t.type(`\x1b[<0;10;${other + 1}M`)
		t.type(`\x1b[<0;10;${other + 1}m`)
		const after = await t.text()
		expect(after).toMatch(/^❯ .*∙ billing work/mu)
		expect(after).not.toContain('invoices')
		t.type('\r')
		await t.settle()

		expect(store.calls.filter(([what]) => what === 'rename')).toEqual([])
	})
})

describe('forking from the agents screen', () => {
	it('copies the conversation in the folder the session moved to and opens the copy there', async () => {
		const store = fakeConversations()
		const t = await list(store.made)
		t.pty.print(workspacesFolderSignal('/work/other'))

		t.type(CTRL_O)
		await t.settle()

		expect(store.calls).toEqual([['fork', '/work/other', 'c1']])
		expect(t.requests.at(-1)).toMatchObject({ cwd: '/work/other', resume: 'the-copy' })
		expect(await t.text()).toContain('Forked billing work')
	})
})

describe('the session the agents screen was opened from', () => {
	function started(conversations: WorkspaceConversations) {
		const screen = new HeadlessScreen(120, 36, 100)
		const events: string[] = []
		const session: LocalPaneSession = {
			local: true,
			status: 'running',
			ending: undefined,
			pid: 4242,
			screen,
			attach: () => {},
			detach: () => {},
			observe: () => {},
			write: () => {},
			resize: () => {},
			stop: () => void events.push('stop'),
			dispose: () => screen.dispose(),
		}
		const t = setup(
			{ columns: 120, rows: 36 },
			{
				agentsScreen: true,
				conversations,
				local: { session, conversationId: () => 'c1', cwd: () => '/work/moved' },
			},
		)
		t.host.start()
		t.host.openWorkspaces()
		const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
		return { ...t, events, settle }
	}

	it.each([CTRL_G, CTRL_D])('is not archived or deleted from the list', async (pressed) => {
		const store = fakeConversations()
		const t = started(store.made)
		await t.frame()

		t.type(pressed)
		t.type(pressed)
		await t.settle()
		await t.frame()

		expect(store.calls).toEqual([])
		expect(t.events).toEqual([])
		expect((await t.screen()).join('\n')).toContain('This is the session you started from')
	})

	it('is forked in the folder it is in now', async () => {
		const store = fakeConversations()
		const t = started(store.made)
		await t.frame()

		t.type(CTRL_O)
		await t.settle()

		expect(store.calls).toEqual([['fork', '/work/moved', 'c1']])
	})
})

describe('a session that moved to another folder', () => {
	it('is started there again, on its own conversation, from the saved layout', async () => {
		const saved: SavedLayout[] = []
		const t = await list(fakeConversations().made, {
			store: { load: () => undefined, save: (layout) => void saved.push(layout) },
		})
		t.pty.print(workspacesFolderSignal('/work/other'))
		t.tick(250)

		const requests: SessionRequest[] = []
		const again = setup(
			{ columns: 120, rows: 36 },
			{
				restored: saved.at(-1),
				spec: (request) => {
					requests.push(request)
					return { file: 'node', args: [], cwd: request.cwd, env: {} }
				},
			},
		)
		again.host.start()
		await again.frame()

		expect(requests).toContainEqual(expect.objectContaining({ cwd: '/work/other', resume: 'c1' }))
	})
})

describe('a new worktree from the agents screen', () => {
	it('says first what the worktree was not given, and starts a session in it', async () => {
		const t = await list(
			fakeConversations({
				worktree: async (_cwd, problem) => {
					problem?.('The setup command failed.')
					return '/work/namzu-w1'
				},
			}).made,
		)

		t.type(CTRL_W)
		await t.settle()

		expect(t.requests.at(-1)).toMatchObject({ cwd: '/work/namzu-w1' })
		expect(await t.text()).toContain('The setup command failed. · New worktree at')
	})

	it('says why when none could be made, and starts nothing', async () => {
		const t = await list(
			fakeConversations({
				worktree: async () => {
					throw new Error('Trust that folder first: open a session there.')
				},
			}).made,
		)
		const before = t.requests.length

		t.type(CTRL_W)
		await t.settle()

		expect(await t.text()).toContain('Trust that folder first')
		expect(t.requests).toHaveLength(before)
	})
})

it("reads the session's own live record, not the one a network publishes for it", () => {
	const record = (kind: string, ref: string) => ({ kind, ref, pid: 7 }) as PeerRecord
	expect(recordForPid([record('net', 'n'), record('tui', 't')], 7)?.ref).toBe('t')
})
