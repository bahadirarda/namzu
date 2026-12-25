import { describe, expect, it } from 'vitest'
import {
	THREAD_ONLY_PREFIX,
	savedThreadViews,
	threadOnlyRow,
	threadRowFields,
	viewOf,
} from './controller.js'
import type { ThreadEntry } from './scheduler.js'

const entry = (patch: Partial<ThreadEntry> = {}): ThreadEntry => ({
	name: 'fix-footer',
	title: 'Fix the footer',
	projectId: 'p1',
	startedAt: 1,
	prompt: 'Do it',
	followsHelper: true,
	after: [],
	paths: ['src/footer.ts', ''],
	worktree: true,
	status: 'running',
	waitingOn: [],
	usage: { tokens: 10, costUsd: 0.25, turns: 2 },
	updatedAt: 1,
	...patch,
})

describe('the fields a thread adds to its row in the app', () => {
	it('marks a working thread with its paths, worktree and cost, and no wait', () => {
		const e = entry({ effort: 'high' })
		const fields = threadRowFields(e, viewOf(e, 'working', undefined))
		expect(fields).toEqual({
			thread: true,
			paused: false,
			worktree: 'its own worktree',
			paths: ['src/footer.ts'],
			effort: 'high',
			costUsd: 0.25,
			// What the thread tools call it, and that the person's message would reach it.
			threadName: 'fix-footer',
			takesMessages: true,
		})
	})

	it('says a paused thread is paused so the app offers Resume', () => {
		const e = entry({ status: 'paused' })
		expect(threadRowFields(e, viewOf(e, 'paused', 'Paused. Resume carries on')).paused).toBe(true)
	})

	it('carries the time a limited thread continues, and only then', () => {
		const e = entry({ status: 'waiting-limit', resumeAt: 5000, worktree: false })
		const limited = threadRowFields(e, viewOf(e, 'waiting-limit', 'Waiting'))
		expect(limited.waitingForLimit).toBe(true)
		expect(limited.resumesAt).toBe(5000)
		expect(limited.worktree).toBeUndefined()
		const working = entry({ resumeAt: 5000 })
		expect(
			threadRowFields(working, viewOf(working, 'working', undefined)).resumesAt,
		).toBeUndefined()
	})

	it('marks a thread that was cut off as interrupted, and no other', () => {
		const cut = entry({ status: 'interrupted' })
		expect(threadRowFields(cut, viewOf(cut, 'interrupted', undefined)).interrupted).toBe(true)
		const working = entry()
		expect(
			threadRowFields(working, viewOf(working, 'working', undefined)).interrupted,
		).toBeUndefined()
		const done = entry({ status: 'done' })
		expect(threadRowFields(done, viewOf(done, 'done', undefined)).interrupted).toBeUndefined()
	})

	it('marks a thread that waits for the person', () => {
		const e = entry()
		expect(threadRowFields(e, viewOf(e, 'needs-you', undefined)).needsYou).toBe(true)
	})
})

describe('a thread with no conversation in this process', () => {
	it('is a row of its own that the app can list, hold and resume', () => {
		const e = entry({ status: 'interrupted', updatedAt: 9 })
		const row = threadOnlyRow(e, viewOf(e, 'interrupted', 'Interrupted. Resume carries on'))
		expect(row.sessionId).toBe(`${THREAD_ONLY_PREFIX}fix-footer`)
		expect(row.status).toBe('running')
		expect(row.completedAt).toBe(9)
		expect(row.latestActivity).toBe('Interrupted. Resume carries on')
		expect(row.threadFields.paused).toBe(true)
		expect(row.threadFields.thread).toBe(true)
	})

	it('reads a finished one as completed and a waiting one as not yet run', () => {
		const done = entry({ status: 'done', result: 'All fixed', updatedAt: 7 })
		expect(threadOnlyRow(done, viewOf(done, 'done', undefined))).toMatchObject({
			status: 'completed',
			completedAt: 7,
			latestActivity: 'All fixed',
		})
		const queued = entry({ status: 'queued' })
		const row = threadOnlyRow(queued, viewOf(queued, 'queued', 'Waiting for a to finish'))
		expect(row.status).toBe('queued')
		expect(row.completedAt).toBeUndefined()
	})
})

describe('the saved threads read before the engine is open', () => {
	it('read a thread that was running, waiting for a limit or held for the Overview as interrupted, as a reload does', () => {
		const views = savedThreadViews(
			[
				entry({ name: 'a', status: 'running' }),
				entry({ name: 'b', status: 'waiting-limit' }),
				entry({ name: 'c', status: 'queued', waitReason: 'overview' }),
				entry({ name: 'd', status: 'queued', waitReason: 'limit' }),
			],
			'p1',
		)
		expect(views.map((view) => `${view.name}:${view.state}`)).toEqual([
			'a:interrupted',
			'b:interrupted',
			'c:interrupted',
			'd:queued',
		])
	})
})
