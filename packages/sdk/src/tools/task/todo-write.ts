import { z } from 'zod'
import type { Task, TaskStatus, TaskStore } from '../../types/task/index.js'
import type { ToolDefinition } from '../../types/tool/index.js'
import { defineTool } from '../defineTool.js'
import type { TaskToolScope } from './index.js'
import { presentTodoWriteCall, presentTodoWriteResult } from './present.js'

/** What marks a task as one of the checklist `todo_write` keeps, so delegated tasks are never touched. */
export const TODO_LIST_MARK = 'todoList'

const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const

const todoItem = z.object({
	content: z.string().min(1).describe('The step, as an instruction ("Run the tests")'),
	status: z.enum(TODO_STATUSES).describe('pending, in_progress or completed'),
	activeForm: z
		.string()
		.optional()
		.describe('The step while it runs, in the present tense ("Running the tests")'),
})

export type TodoItem = z.infer<typeof todoItem>

/** Where a step stands in the list as last written; the store's own order is creation time, which a renamed step breaks. */
export const TODO_POSITION = 'todoPosition'

function isTodoTask(task: Task): boolean {
	return task.metadata?.[TODO_LIST_MARK] === true
}

function positionOf(task: Task): number | undefined {
	const at = task.metadata?.[TODO_POSITION]
	return typeof at === 'number' ? at : undefined
}

/**
 * The checklist `todo_write` keeps, in the order of its last write, as
 * `N. [status] step` lines. A step renamed since is a new task in the store,
 * so the order comes from the position each write records, not from creation.
 */
export function checklistLines(tasks: readonly Task[]): string[] {
	const list = tasks
		.filter(isTodoTask)
		.map((task, index) => ({ task, index, at: positionOf(task) }))
		.sort(
			(a, b) =>
				(a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
		)
	// A list whose every step is finished is the last request's, not this one's: carried across a
	// compaction it would read as work still in hand.
	if (list.length === 0 || list.every(({ task }) => task.status === 'completed')) return []
	return list.map(({ task }, index) => `${index + 1}. [${task.status}] ${clip(task.subject)}`)
}

const CHECKLIST_STEP_CHARS = 200

function clip(subject: string): string {
	const one = subject.replace(/\s+/g, ' ').trim()
	return one.length > CHECKLIST_STEP_CHARS ? `${one.slice(0, CHECKLIST_STEP_CHARS - 1)}…` : one
}

/**
 * The checklist for an ordinary turn: one call writes the whole list, so a plan costs one tool
 * call instead of one per step. It keeps the session's task records, so the same events that
 * draw a delegated plan draw this one, and a resumed session finds the list as it was left.
 */
export function buildTodoWriteTool(
	taskStore: TaskStore,
	scope: Pick<TaskToolScope, 'sessionId' | 'turnId'>,
): ToolDefinition {
	return defineTool({
		name: 'todo_write',
		description: [
			'Keep a short checklist of the steps of the current job, so the person can see what is done, what is running and what is left.',
			'Use it for work of three or more distinct steps, or when the person gives several things to do; skip it for a question, a single edit or any job that is done in two steps. Write the list before the first step, not after.',
			'Every call sends the whole list and replaces the previous one. Each item has content (an instruction), status (pending, in_progress, completed) and optionally activeForm (the same step in the present tense).',
			'Keep exactly one item in_progress while you work. Mark an item completed as soon as it is truly finished and checked, not in a batch afterwards, and never while tests fail or the step is half done; add a follow-up item for anything you found along the way. Drop an item that no longer applies by leaving it out.',
			'This is your own bookkeeping, not proof that work succeeded. For work handed to other agents use task_create.',
		].join(' '),
		inputSchema: z.object({
			todos: z.array(todoItem).max(50).describe('The whole list, in the order the steps run'),
		}),
		category: 'custom',
		permissions: [],
		readOnly: false,
		destructive: false,
		concurrencySafe: false,
		presentCall: presentTodoWriteCall,
		presentResult: presentTodoWriteResult,
		async execute({ todos }) {
			const running = todos.filter((item) => item.status === 'in_progress').length
			if (running > 1) {
				return {
					success: false,
					output:
						'More than one item is in_progress. Keep one running at a time, mark the others pending or completed, and send the list again.',
				}
			}

			const existing = (await taskStore.list({ sessionId: scope.sessionId })).filter(isTodoTask)
			const taken = new Set<string>()
			let created = 0
			let changed = 0
			const kept: Task[] = []
			for (const [position, item] of todos.entries()) {
				// A closed step never reopens within its turn; a later turn that repeats its words as an open step is a new step.
				const match = existing.find(
					(task) =>
						!taken.has(task.id) &&
						task.subject === item.content &&
						(item.status === 'completed' ||
							task.status !== 'completed' ||
							task.turnId === scope.turnId),
				)
				if (!match) {
					const task = await taskStore.create({
						sessionId: scope.sessionId,
						turnId: scope.turnId,
						subject: item.content,
						activeForm: item.activeForm,
						metadata: { [TODO_LIST_MARK]: true, [TODO_POSITION]: position },
					})
					created++
					// A new item can start in any state; the store moves it forward from pending.
					const settled =
						item.status === 'pending'
							? task
							: ((await taskStore.update(task.id, { status: item.status as TaskStatus })) ?? task)
					kept.push(settled)
					continue
				}
				taken.add(match.id)
				const wordsChanged = (item.activeForm ?? match.activeForm) !== match.activeForm
				const moved = positionOf(match) !== position
				const updated =
					item.status !== match.status || wordsChanged
						? await taskStore.update(match.id, {
								status: item.status as TaskStatus,
								...(item.activeForm === undefined ? {} : { activeForm: item.activeForm }),
								...(moved ? { metadata: { [TODO_POSITION]: position } } : {}),
							})
						: await taskStore.update(
								match.id,
								moved ? { metadata: { [TODO_POSITION]: position } } : {},
							)
				if (updated && (updated.status !== match.status || wordsChanged)) changed++
				kept.push(updated ?? match)
			}

			// The list replaces the last one: a step left out is a step dropped.
			let dropped = 0
			for (const task of existing) {
				if (taken.has(task.id)) continue
				if (await taskStore.delete(task.id)) dropped++
			}

			const done = kept.filter((task) => task.status === 'completed').length
			// The list as saved, so a model that lost its own copy (a compaction took
			// the earlier calls) reads the true statuses back instead of rewriting them.
			const listing = kept
				.map((task, index) => `${index + 1}. [${task.status}] ${task.subject}`)
				.join('\n')
			return {
				success: true,
				output: `Checklist saved: ${done} of ${kept.length} done. Keep it current: mark a step completed as soon as it is finished, and start the next one.\n${listing}`,
				data: { total: kept.length, done, created, changed, dropped },
				// A whole list says nothing of which step changed; only that it was emptied.
				...(kept.length === 0
					? {
							facts: {
								kind: 'task_change' as const,
								change: 'cleared' as const,
							},
						}
					: {}),
			}
		},
	})
}
