import { afterEach, expect, it, vi } from 'vitest'
import type { BackgroundWorkStatus } from '../shared/background-work-protocol.js'
import { Operator } from './operator.js'

const owners: Operator[] = []
afterEach(async () => {
	vi.restoreAllMocks()
	for (const owner of owners) (owner as unknown as Inside).conversations.clear()
	await Promise.all(owners.splice(0).map((owner) => owner.close()))
})

interface Inside {
	conversations: Map<string, unknown>
	backgroundWork: { snapshot(): Record<string, BackgroundWorkStatus> }
}

function fixture(
	sessions: Record<
		string,
		{ running?: boolean; admitting?: boolean; queue?: number; permissions?: number }
	>,
	statuses: Record<string, BackgroundWorkStatus> = {},
) {
	const owner = new Operator({ program: process.execPath, args: [] }, () => {})
	owners.push(owner)
	const inside = owner as unknown as Inside
	for (const [id, value] of Object.entries(sessions))
		inside.conversations.set(id, {
			running: value.running ?? false,
			admitting: value.admitting ?? false,
			queue: new Array(value.queue ?? 0),
			permissions: new Map(
				Array.from({ length: value.permissions ?? 0 }, (_, i) => [String(i), {}]),
			),
		})
	vi.spyOn(inside.backgroundWork, 'snapshot').mockReturnValue(statuses)
	return owner
}

it('is clear when nothing is active and unknown background status is not a reason', () => {
	expect(
		fixture({ a: {} }, { a: { state: 'unknown' }, b: { state: 'unavailable' } }).updateBlockers(),
	).toEqual([])
})

it('names a running, admitting or queued turn once, however many conversations have one', () => {
	expect(
		fixture({ a: { running: true }, b: { admitting: true }, c: { queue: 2 } }).updateBlockers(),
	).toEqual(['turn-running'])
})

it('names a pending permission and running background work separately', () => {
	const known = {
		state: 'known',
		runningCount: 1,
		needsAttention: false,
		checkedAt: 0,
		expiresAt: 1,
	} as const
	expect(fixture({ a: { permissions: 1 } }, { a: known }).updateBlockers()).toEqual([
		'permission-pending',
		'background-work',
	])
	expect(fixture({}, { a: { ...known, runningCount: 0 } }).updateBlockers()).toEqual([])
})

it('counts active replies and known jobs once across tracked conversations', () => {
	const known = {
		state: 'known',
		runningCount: 1,
		needsAttention: false,
		checkedAt: 0,
		expiresAt: 1,
	} as const
	const owner = fixture(
		{ a: { running: true }, b: { admitting: true }, c: { queue: 2 }, d: {} },
		{
			a: known,
			b: { state: 'unknown' },
			c: { state: 'unavailable' },
			d: { ...known, runningCount: 0 },
		},
	)
	// Messages waiting in line are counted too, so a quit can say they are kept.
	expect(owner.shutdownActivity()).toEqual({ replies: 2, backgroundJobs: 1, waiting: 2 })
	expect(fixture({}, { a: known, b: { ...known, runningCount: 2 } }).shutdownActivity()).toEqual({
		replies: 0,
		backgroundJobs: 3,
	})
})

it('holds a restart nobody asked for over anything written or waiting that was not sent', () => {
	const holds = (sessions: Record<string, object>, files: object[] = []) => {
		const owner = new Operator({ program: process.execPath, args: [] }, () => {})
		owners.push(owner)
		const inside = owner as unknown as Inside & { attachmentFiles: Map<string, unknown> }
		for (const [id, value] of Object.entries(sessions))
			inside.conversations.set(id, { draft: '', queue: [], ...value })
		for (const [index, file] of files.entries()) inside.attachmentFiles.set(String(index), file)
		return owner.holdsIdleRestart
	}
	expect(holds({ a: {} })).toBe(false)
	expect(holds({ a: { draft: '  \n' } })).toBe(false)
	expect(holds({ a: { draft: 'half a sentence' } })).toBe(true)
	// A parked message does not run by itself, and still is not sent.
	expect(holds({ a: { queue: [{ state: 'parked' }] } })).toBe(true)
	expect(holds({ a: {} }, [{ draft: true, ownerId: 'a' }])).toBe(true)
	expect(holds({ a: {} }, [{ draft: false, ownerId: 'a' }])).toBe(false)
})

it('holds a restart while an engine makes or restores a worktree and runs its setup', async () => {
	const owner = fixture({})
	let answer: (value: unknown) => void = () => {}
	let fail: (error: Error) => void = () => {}
	const client = {
		request: () =>
			new Promise((resolve, reject) => {
				answer = resolve
				fail = reject
			}),
	}
	const asked = (method: string) =>
		(
			owner as unknown as {
				worktreeRequest(client: unknown, method: string, params: object): Promise<unknown>
			}
		).worktreeRequest(client, method, {})

	const restoring = asked('namzu/conversations/checkout-restore')
	expect(owner.updateBlockers()).toEqual(['background-work'])
	answer({})
	await restoring
	expect(owner.updateBlockers()).toEqual([])

	const making = asked('namzu/conversations/checkout')
	expect(owner.updateBlockers()).toEqual(['background-work'])
	fail(new Error('The setup command failed.'))
	await expect(making).rejects.toThrow('setup command failed')
	expect(owner.updateBlockers()).toEqual([])
})
