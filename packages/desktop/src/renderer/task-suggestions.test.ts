import { type ReactElement, act, createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ThreadState } from '../shared/projection.js'
import { type MemoryNode, installMemoryPage } from './memory-page.test-support.js'
import {
	type SuggestedTask,
	type TaskStart,
	openTasks,
	useTaskSuggestionCard,
} from './task-suggestions.js'

/** The tasks a reply offered: which wait, and when one is taken off the card. */

function conversation(...facts: ({ offer: string } | { withdraw: string })[]) {
	const tools: Record<string, unknown> = {}
	const timeline = facts.map((fact, index) => {
		tools[`row-${index}`] = {
			facts:
				'offer' in fact
					? {
							kind: 'task_suggestion',
							taskId: fact.offer,
							title: `Title ${fact.offer}`,
							tldr: 'Why',
							prompt: `Do ${fact.offer}`,
						}
					: { kind: 'task_withdrawn', taskId: fact.withdraw },
		}
		return { kind: 'tool', id: `row-${index}`, turn: 1 }
	})
	return { tools, timeline } as unknown as ThreadState
}

const ids = (thread: ThreadState, decided = new Set<string>()) =>
	openTasks(thread, decided).map((task) => task.id)

describe('which suggestions still wait', () => {
	it('are those neither decided nor withdrawn, oldest first', () => {
		const thread = conversation({ offer: 'a' }, { offer: 'b' }, { offer: 'c' }, { withdraw: 'b' })
		expect(ids(thread)).toEqual(['a', 'c'])
		expect(ids(thread, new Set(['a']))).toEqual(['c'])
	})

	it('are at most twenty, the newest', () => {
		const thread = conversation(...Array.from({ length: 22 }, (_, i) => ({ offer: `t${i}` })))
		const open = ids(thread)
		expect(open).toHaveLength(20)
		expect([open[0], open.at(-1)]).toEqual(['t2', 't21'])
	})
})

let body: MemoryNode
beforeEach(() => {
	body = installMemoryPage()
})
const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
	for (const unmount of mounted.splice(0)) await unmount()
	vi.unstubAllGlobals()
})

type CardProps = {
	task: SuggestedTask
	waiting: number
	worktree: boolean
	onDismiss: () => void
	onStart: (how: TaskStart) => Promise<void>
}

/** What the hook would draw, kept as it is instead of drawn. */
async function suggestions(
	sessionId: string,
	options: {
		onStart?: (task: SuggestedTask, how: TaskStart) => Promise<boolean>
		worktreeProject?: string
		commit?: string
	} = {},
) {
	const thread = conversation({ offer: 'a' }, { offer: 'b' })
	let card: ReactElement<CardProps> | undefined
	const api = { projectWorktreeBase: async () => ({ commit: options.commit }) as never }
	function Host({ session }: { session: string }) {
		card = useTaskSuggestionCard({
			sessionId: session,
			thread,
			api,
			worktreeProject: options.worktreeProject,
			moves: 0,
			onStart: options.onStart ?? (async () => true),
		}) as ReactElement<CardProps> | undefined
		return null
	}
	const root = createRoot(body as unknown as HTMLElement)
	mounted.push(async () => {
		await act(() => flushSync(() => root.unmount()))
	})
	const show = (session: string) =>
		act(async () => flushSync(() => root.render(createElement(Host, { session }))))
	await show(sessionId)
	return { show, card: () => card?.props }
}

describe('the suggestion card', () => {
	it('keeps a task that was not handed on, and drops it once it is', async () => {
		let taken = false
		const started: [string, TaskStart][] = []
		const view = await suggestions('kept', {
			onStart: async (task, how) => {
				started.push([task.id, how])
				return taken
			},
		})
		await act(async () => view.card()?.onStart('here'))
		expect(view.card()?.task.id).toBe('a')
		taken = true
		await act(async () => view.card()?.onStart('folder'))
		expect(view.card()?.task.id).toBe('b')
		expect(started).toEqual([
			['a', 'here'],
			['a', 'folder'],
		])
	})

	it('keeps a dismissed task gone, in that conversation only', async () => {
		const view = await suggestions('dismissing')
		expect(view.card()?.waiting).toBe(2)
		await act(async () => view.card()?.onDismiss())
		expect(view.card()?.task.id).toBe('b')
		await view.show('another')
		expect(view.card()?.task.id).toBe('a')
		await view.show('dismissing')
		expect(view.card()?.task.id).toBe('b')
	})

	it('offers a worktree only where there is a commit to make one from', async () => {
		const none = await suggestions('no-commit', { worktreeProject: 'p' })
		expect(none.card()?.worktree).toBe(false)
		const some = await suggestions('commit', { worktreeProject: 'p', commit: 'abc' })
		expect(some.card()?.worktree).toBe(true)
	})
})
