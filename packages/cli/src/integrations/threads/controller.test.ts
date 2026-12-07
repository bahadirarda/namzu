import { describe, expect, it } from 'vitest'
import { threadRowFields, viewOf } from './controller.js'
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

	it('marks a thread that waits for the person', () => {
		const e = entry()
		expect(threadRowFields(e, viewOf(e, 'needs-you', undefined)).needsYou).toBe(true)
	})
})
