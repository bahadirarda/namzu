import { describe, expect, it } from 'vitest'
import { TaskMemory } from './task-memory.js'

const task = (id: number, state = 'active', more: object = {}) => ({
	id,
	state,
	...more,
})
const item = (window: number, n: number, text = '') => ({
	id: `session1/window${window}/item${String(n).padStart(6, '0')}`,
	text,
})
const update = (id: string, base: number, more: object = {}) => ({
	type: 'memory.update',
	update: { update_id: id, base_revision: base, ...more },
})
const chunks = (body: object, updateId: string, size: number) => {
	const bytes = Buffer.from(JSON.stringify(body))
	const count = Math.ceil(bytes.length / size)
	return Array.from({ length: count }, (_, index) => ({
		type: 'memory.update',
		chunk: {
			update_id: updateId,
			index,
			count,
			data: bytes.subarray(index * size, (index + 1) * size).toString('base64'),
		},
	}))
}
const snapshot = (memory: TaskMemory) => memory.offer().state_snapshot

describe("the live service's memory kept here", () => {
	it('starts empty, as a history nobody holds yet', () => {
		const offer = new TaskMemory().offer()
		expect(offer.history).toEqual({
			id: expect.stringMatching(/^[0-9a-f-]{36}$/),
			number: 1,
			resume: false,
			retention_days: 30,
			remaining_items: 0,
		})
		expect(offer.state_snapshot).toEqual({
			version: 1,
			revision: 0,
			next_task_id: 1,
			tasks: [],
			files: [],
			items: [],
			deferred_tasks: [],
			deferred_files: [],
		})
	})

	it('commits an update whole and offers its records as they came', () => {
		const memory = new TaskMemory()
		const { answer } = memory.receive(
			update('u-1', 0, {
				next_task_id: 3,
				upsert_tasks: [task(1, 'active', { request: { typed: 'write it' } }), task(2, 'done')],
				upsert_files: [{ id: 'f', owner_task_id: 1, ciphertext: 'x' }],
				upsert_items: [item(0, 2, 'b'), item(0, 1, 'a')],
			}),
		)
		expect(answer).toEqual({
			type: 'memory.updated',
			event_id: expect.any(String),
			update_id: 'u-1',
			outcome: 'committed',
			revision: 1,
		})
		expect(snapshot(memory)).toMatchObject({
			revision: 1,
			next_task_id: 3,
			last_update_id: 'u-1',
			tasks: [task(1, 'active', { request: { typed: 'write it' } }), task(2, 'done')],
			files: [{ id: 'f', owner_task_id: 1, ciphertext: 'x' }],
			items: [item(0, 1, 'a'), item(0, 2, 'b')],
		})
		expect(memory.offer().history.last_item_sequence).toBe(2)
		expect(memory.open).toBe(1)
		expect(memory.has(2)).toBe(true)
		expect(memory.has(3)).toBe(false)
	})

	it('answers a repeated update the same way and commits it once', () => {
		const memory = new TaskMemory()
		const first = memory.receive(update('u-1', 0, { upsert_tasks: [task(1)] })).answer
		const again = memory.receive(update('u-1', 0, { upsert_tasks: [task(1)] })).answer
		expect(again).toMatchObject({
			outcome: 'committed',
			revision: first?.revision,
		})
		expect(snapshot(memory).revision).toBe(1)
	})

	it('rejects an update made on another revision', () => {
		const memory = new TaskMemory()
		expect(memory.receive(update('u-1', 4, { upsert_tasks: [task(1)] })).answer).toMatchObject({
			outcome: 'rejected',
			reason: 'revision_conflict',
			revision: 0,
		})
		expect(snapshot(memory).tasks).toEqual([])
	})

	it('commits nothing of an update one of whose records it cannot keep', () => {
		const memory = new TaskMemory()
		expect(
			memory.receive(update('u-1', 0, { upsert_tasks: [task(1), { state: 'active' }] })).answer,
		).toMatchObject({ outcome: 'rejected', reason: 'storage_failure' })
		expect(snapshot(memory).tasks).toEqual([])
	})

	it('removes what an update deletes, with the files of a deleted task', () => {
		const memory = new TaskMemory()
		memory.receive(
			update('u-1', 0, {
				upsert_tasks: [task(1), task(2)],
				upsert_files: [
					{ id: 'f', owner_task_id: 1 },
					{ id: 'g', owner_task_id: 2 },
				],
				upsert_items: [item(0, 1)],
			}),
		)
		memory.receive(
			update('u-2', 1, {
				delete_task_ids: [1],
				delete_item_ids: [item(0, 1).id],
			}),
		)
		expect(snapshot(memory)).toMatchObject({
			tasks: [task(2)],
			files: [{ id: 'g', owner_task_id: 2 }],
			items: [],
		})
	})

	it('puts an update together from its chunks', () => {
		const memory = new TaskMemory()
		const body = {
			update_id: 'u-1',
			base_revision: 0,
			upsert_tasks: [task(1)],
		}
		const parts = chunks(body, 'u-1', 20)
		const answers = parts.map((part) => memory.receive(part).answer)
		expect(answers.slice(0, -1).every((answer) => answer === undefined)).toBe(true)
		expect(answers.at(-1)).toMatchObject({ outcome: 'committed', revision: 1 })
		expect(snapshot(memory).tasks).toEqual([task(1)])
	})

	it('rejects chunks of another update in between, and takes the update sent again', () => {
		const memory = new TaskMemory()
		const one = chunks({ update_id: 'u-1', base_revision: 0, upsert_tasks: [task(1)] }, 'u-1', 20)
		const two = chunks({ update_id: 'u-2', base_revision: 0, upsert_tasks: [task(2)] }, 'u-2', 20)
		memory.receive(one[0] as Record<string, unknown>)
		expect(memory.receive(two[1] as Record<string, unknown>).answer).toMatchObject({
			update_id: 'u-2',
			outcome: 'rejected',
			reason: 'storage_failure',
		})
		const answers = one.map((part) => memory.receive(part).answer)
		expect(answers.at(-1)).toMatchObject({ outcome: 'committed' })
		expect(snapshot(memory).tasks).toEqual([task(1)])
	})

	it('offers at most 1 MiB: work under way first, then done work, then the newest items', () => {
		const memory = new TaskMemory()
		const big = 'ü'.repeat(100_000)
		memory.receive(
			update('u-1', 0, {
				upsert_tasks: [task(1, 'done', { note: big }), task(2, 'queued', { note: big })],
			}),
		)
		memory.receive(
			update('u-2', 1, {
				upsert_items: Array.from({ length: 8 }, (_, n) => item(0, n + 1, big)),
			}),
		)
		const offered = snapshot(memory)
		expect(Buffer.byteLength(JSON.stringify(offered))).toBeLessThanOrEqual(1024 * 1024)
		expect(offered.tasks).toEqual([
			task(1, 'done', { note: big }),
			task(2, 'queued', { note: big }),
		])
		expect(offered.items.map((entry) => entry.id)).toEqual([6, 7, 8].map((n) => item(0, n).id))
		// The newest of them says where the history stands, offered or not.
		expect(memory.offer().history.last_item_sequence).toBe(8)
	})

	it('reports a later window of the service once one was seen', () => {
		const memory = new TaskMemory()
		expect(memory.receive(update('u-1', 0, { upsert_items: [item(2, 1)] })).window).toBeUndefined()
		expect(memory.receive(update('u-2', 1, { upsert_items: [item(2, 2)] })).window).toBeUndefined()
		expect(memory.receive(update('u-3', 2, { upsert_items: [item(3, 1)] })).window).toBe(3)
	})

	it('knows a restored history, which is then offered as one to resume', () => {
		const memory = new TaskMemory()
		const offer = memory.offer()
		const created = {
			state_revision: 0,
			history: { id: offer.history.id, number: 1 },
		}
		expect(memory.restored(offer, { ...created, state_revision: 1 })).toBe(false)
		expect(memory.restored(offer, { ...created, history: { id: 'other' } })).toBe(false)
		expect(memory.restored(offer, {})).toBe(false)
		expect(memory.offer().history.resume).toBe(false)
		expect(memory.restored(offer, created)).toBe(true)
		expect(memory.offer().history.resume).toBe(true)
	})

	it('starts another history with the same tasks', () => {
		const memory = new TaskMemory()
		memory.receive(update('u-1', 0, { upsert_tasks: [task(1)] }))
		const before = memory.offer()
		memory.fresh()
		const after = memory.offer()
		expect(after.history.id).not.toBe(before.history.id)
		expect(after.history.number).toBe(2)
		expect(after.state_snapshot).toEqual(before.state_snapshot)
	})

	it('goes on with no task set aside until the service takes it up again', () => {
		const memory = new TaskMemory()
		memory.receive(update('u-1', 0, { upsert_tasks: [task(1, 'active', { activated: 1 })] }))
		expect(memory.setAside()).toBe(1)
		expect(memory.open).toBe(0)
		memory.receive(update('u-2', 1, { upsert_tasks: [task(1, 'active', { activated: 1 })] }))
		expect(memory.open).toBe(0)
		memory.receive(update('u-3', 2, { upsert_tasks: [task(1, 'active', { activated: 2 })] }))
		expect(memory.open).toBe(1)
	})

	it('drops everything it holds when told to', () => {
		const memory = new TaskMemory()
		memory.receive(update('u-1', 0, { upsert_tasks: [task(1)], upsert_items: [item(0, 1)] }))
		memory.forget()
		expect(snapshot(memory)).toMatchObject({ tasks: [], files: [], items: [] })
	})

	it('leaves out of the offer what was stopped or ended here and is still marked under way', () => {
		const memory = new TaskMemory()
		memory.receive(
			update('u-1', 0, {
				next_task_id: 4,
				upsert_tasks: [task(1), task(2, 'queued'), task(3, 'done')],
				upsert_files: [{ id: 'f', owner_task_id: 1 }, { id: 'g' }],
			}),
		)
		memory.setAside()
		memory.receive(update('u-2', 1, { upsert_tasks: [task(4)] }))
		expect(snapshot(memory)).toMatchObject({
			next_task_id: 5,
			tasks: [task(3, 'done'), task(4)],
			files: [{ id: 'g' }],
		})
		memory.settle(4)
		expect(memory.open).toBe(0)
		expect(snapshot(memory).tasks).toEqual([task(3, 'done')])
		// The service's own record of the end is offered as it came.
		memory.receive(update('u-3', 2, { upsert_tasks: [task(4, 'done')] }))
		expect(snapshot(memory).tasks).toEqual([task(3, 'done'), task(4, 'done')])
		expect(memory.newestTask).toBe(4)
	})

	it('keeps room for the record of an active task before the files of a queued one', () => {
		const memory = new TaskMemory()
		const big = 'x'.repeat(600_000)
		memory.receive(
			update('u-1', 0, {
				upsert_tasks: [task(1, 'active', { note: big }), task(2, 'queued')],
				upsert_files: [{ id: 'f', owner_task_id: 2, ciphertext: big }],
			}),
		)
		expect(snapshot(memory).tasks.map((entry) => entry.id)).toEqual([1, 2])
		expect(snapshot(memory).files).toEqual([])
	})

	it('names the newest item by its whole number, past the ninth window too', () => {
		const memory = new TaskMemory()
		memory.receive(
			update('u-1', 0, {
				upsert_items: [item(9, 9), { id: 'session1/window10/item1000010' }],
			}),
		)
		expect(memory.offer().history.last_item_sequence).toBe(1_000_010)
	})

	it('answers a rejected update the same way again, and reads one made anew', () => {
		const memory = new TaskMemory()
		// Made on a revision the store has not reached, which it reaches before the retry.
		const early = update('u-1', 1, { upsert_tasks: [task(1)] })
		expect(memory.receive(early).answer).toMatchObject({ outcome: 'rejected', revision: 0 })
		memory.receive(update('u-2', 0, { upsert_items: [item(0, 1)] }))
		expect(memory.receive(early).answer).toMatchObject({ outcome: 'rejected', revision: 0 })
		expect(snapshot(memory).tasks).toEqual([])
		memory.receive(update('u-3', 1, { upsert_items: [item(0, 2)] }))
		expect(memory.receive(update('u-1', 2, { upsert_tasks: [task(1)] })).answer).toMatchObject({
			outcome: 'committed',
		})
	})

	it('takes back what a session committed that did not restore its offer, and no stop', () => {
		const memory = new TaskMemory()
		memory.receive(update('u-1', 0, { upsert_tasks: [task(1), task(2, 'queued')] }))
		const undo = memory.checkpoint()
		memory.receive(update('u-2', 1, { delete_task_ids: [1] }))
		memory.setAside()
		undo()
		expect(snapshot(memory)).toMatchObject({ revision: 1, last_update_id: 'u-1' })
		expect(memory.has(1)).toBe(true)
		// Task 2 was stopped meanwhile; task 1 was gone by then, and comes back as it was.
		expect(memory.open).toBe(1)
		expect(memory.receive(update('u-2', 1, { delete_task_ids: [2] })).answer).toMatchObject({
			outcome: 'committed',
		})
		const dropped = memory.checkpoint()
		memory.forget()
		dropped()
		expect(memory.has(1)).toBe(false)
	})

	it('says when a committed update changed tasks', () => {
		const memory = new TaskMemory()
		expect(memory.receive(update('u-1', 0, { upsert_items: [item(0, 1)] })).tasks).toBeUndefined()
		expect(memory.receive(update('u-2', 1, { upsert_tasks: [task(1)] })).tasks).toBe(true)
		expect(memory.receive(update('u-3', 2, { delete_task_ids: [1] })).tasks).toBe(true)
	})
})
