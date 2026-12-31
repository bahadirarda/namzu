/** A task whose stop failed does not stay on Stopping: its row offers Stop again. */
import { act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobView } from '../shared/protocol.js'
import { JobRow } from './job-row.js'
import { type MemoryNode, all, installMemoryPage, reactProps } from './memory-page.test-support.js'
import { askToStop } from './task-stop.js'
import { WorkflowTaskRow } from './workflow-task-row.js'

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
	vi.stubGlobal('requestAnimationFrame', () => 0)
	vi.stubGlobal('cancelAnimationFrame', () => {})
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

async function draw(node: ReturnType<typeof createElement>) {
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	await act(async () => flushSync(() => root.render(node)))
}

/** The window's wrapper: it shows what failed and passes nothing on. */
const shown = vi.fn()
const run = async (action: () => Promise<void>) => {
	try {
		await action()
	} catch (failure) {
		shown(failure)
	}
}

/** The app's two sets, as state would keep them. */
function marks() {
	const sets = {
		asked: new Set<string>() as ReadonlySet<string>,
		pending: new Set<string>() as ReadonlySet<string>,
	}
	return {
		sets,
		asked: (change: (ids: ReadonlySet<string>) => ReadonlySet<string>) => {
			sets.asked = change(sets.asked)
		},
		pending: (change: (ids: ReadonlySet<string>) => ReadonlySet<string>) => {
			sets.pending = change(sets.pending)
		},
	}
}

const stopButton = () => {
	const button = all(body).find((node) =>
		String(reactProps(node)?.['aria-label'] ?? '').startsWith('Stop '),
	)
	if (!button) throw new Error('No Stop button')
	return reactProps(button) as unknown as {
		title?: string
		disabled?: boolean
		onClick: () => void
	}
}

const job: JobView = { id: 'job_1', command: 'sleep 60', status: 'running', startedAt: 1 }

describe('asking a task to stop', () => {
	it('says whether it was stopped, and keeps no mark of a refused one', async () => {
		const kept = marks()
		let during: boolean | undefined
		const done = await askToStop(
			'job_1',
			kept,
			async () => {
				during = kept.sets.pending.has('job_1')
			},
			run,
		)
		expect([done, during]).toEqual([true, true])
		expect([...kept.sets.asked]).toEqual(['job_1'])
		expect(kept.sets.pending.size).toBe(0)

		const refused = marks()
		expect(
			await askToStop('job_2', refused, () => Promise.reject(new Error('unreachable')), run),
		).toBe(false)
		expect(refused.sets.asked.size + refused.sets.pending.size).toBe(0)
		expect(shown).toHaveBeenCalledOnce()
	})

	it('gives the row its Stop back when the stop failed behind the wrapper', async () => {
		let refuse!: (reason: Error) => void
		const stop = () =>
			new Promise<void>((_, reject) => {
				refuse = reject
			})
		await draw(
			createElement(JobRow, {
				job,
				onRead: async () => undefined,
				onStop: () => askToStop(job.id, marks(), stop, run),
			}),
		)
		await act(async () => stopButton().onClick())
		expect(stopButton()).toMatchObject({ title: 'Stopping…', disabled: true })
		await act(async () => refuse(new Error('unreachable')))
		expect(stopButton()).toMatchObject({ title: 'Stop', disabled: false })
	})

	it('draws a row opened during a stop as stopping, not with a second Stop', async () => {
		await draw(
			createElement(JobRow, {
				job,
				stopPending: true,
				onRead: async () => undefined,
				onStop: async () => true,
			}),
		)
		expect(stopButton()).toMatchObject({ title: 'Stopping…', disabled: true })
	})

	it('gives a workflow row its Stop back too', async () => {
		const workflow: JobView = {
			id: 'w00000001',
			kind: 'workflow',
			command: 'survey',
			status: 'running',
			startedAt: 1,
			workflow: {
				runId: 'w00000001',
				name: 'survey',
				description: 'One reader',
				status: 'running',
				startedAt: 1,
				elapsedMs: 1_000,
				tokens: 0,
				agentCount: 1,
				resumable: false,
				phases: [],
				agents: [],
			},
		}
		const stop = vi.fn(async () => false)
		await draw(
			createElement(WorkflowTaskRow, {
				job: workflow,
				now: 2_000,
				open: false,
				onOpenChange: () => {},
				actions: { stop },
			}),
		)
		await act(async () => stopButton().onClick())
		expect(stop).toHaveBeenCalledWith('w00000001')
		expect(stopButton().disabled).toBeFalsy()
	})
})
