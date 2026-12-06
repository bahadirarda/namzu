import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProjectUsageStore } from './project-usage.js'

const dir = () => mkdtempSync(join(tmpdir(), 'namzu-project-usage-'))
const turn = (turnId: string, input = 1, output = 2, cacheWrite = 3, cacheRead = 4) => ({
	turnId,
	input,
	output,
	cacheWrite,
	cacheRead,
})
const listed = (...ids: string[]) => ids.map((id) => ({ id, title: `T ${id}`, replied: true }))

describe('the project usage record', () => {
	it('sums finished turns per conversation and per project', () => {
		const store = new ProjectUsageStore(join(dir(), 'u.json'))
		store.record('p', 'a', turn('t1'))
		store.record('p', 'a', turn('t2', 10, 20, 30, 40))
		store.record('p', 'b', turn('t3'))
		store.record('q', 'c', turn('t4', 100, 100, 100, 100))
		const view = store.view('p', listed('a', 'b'))
		expect(view.totals).toEqual({ input: 12, output: 24, cacheWrite: 36, cacheRead: 48 })
		expect(view.rows.map((row) => [row.conversationId, row.tokens])).toEqual([
			['a', 110],
			['b', 10],
		])
		expect(view.unreadable).toBe(0)
	})
	it('counts a turn once even when it is reported again', () => {
		const store = new ProjectUsageStore(join(dir(), 'u.json'))
		expect(store.record('p', 'a', turn('t1'))).toBe(true)
		expect(store.record('p', 'a', turn('t1'))).toBe(false)
		expect(store.view('p', listed('a')).rows[0]?.tokens).toBe(10)
	})
	it('does not let a conversation of another project be moved over', () => {
		const store = new ProjectUsageStore(join(dir(), 'u.json'))
		store.record('p', 'a', turn('t1'))
		expect(store.record('q', 'a', turn('t2'))).toBe(false)
		expect(store.view('q', listed('a')).rows).toEqual([])
	})
	it('counts a conversation with replies and no record as unreadable, one with none as nothing', () => {
		const store = new ProjectUsageStore(join(dir(), 'u.json'))
		store.record('p', 'a', turn('t1'))
		const view = store.view('p', [
			...listed('a'),
			{ id: 'old', title: 'Old', replied: true },
			{ id: 'new', title: 'New', replied: false },
		])
		expect(view.unreadable).toBe(1)
		expect(view.rows).toHaveLength(1)
	})
	it('survives a restart and a conversation that left', () => {
		const file = join(dir(), 'u.json')
		const first = new ProjectUsageStore(file)
		first.record('p', 'a', turn('t1'))
		first.record('p', 'b', turn('t2'))
		first.forget('b')
		const second = new ProjectUsageStore(file)
		expect(second.view('p', listed('a', 'b')).rows.map((r) => r.conversationId)).toEqual(['a'])
		expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
	})
	it('reads a damaged file as empty and reports it once', () => {
		const file = join(dir(), 'u.json')
		writeFileSync(file, '{not json')
		const errors: string[] = []
		const store = new ProjectUsageStore(file, { onError: (_e, op) => errors.push(op) })
		expect(store.view('p', listed('a')).totals.input).toBe(0)
		expect(errors).toEqual(['read'])
		store.record('p', 'a', turn('t1'))
		expect(new ProjectUsageStore(file).view('p', listed('a')).totals.input).toBe(1)
	})
	it('drops records with figures that do not read', () => {
		const file = join(dir(), 'u.json')
		writeFileSync(
			file,
			JSON.stringify({
				version: 1,
				conversations: {
					a: { projectId: 'p', first: 'x', turns: [], input: -5, output: 1 },
					b: { projectId: 'p', first: 'x', turns: [], input: 5, output: 1 },
				},
			}),
		)
		const view = new ProjectUsageStore(file).view('p', listed('a', 'b'))
		expect(view.rows.map((r) => r.conversationId)).toEqual(['b'])
		expect(view.unreadable).toBe(1)
	})
})
