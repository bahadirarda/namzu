/**
 * A task the agent noticed outside what it was asked (`suggest_task`), offered at the top right of
 * the conversation. It is started in a new conversation, done here, or dismissed; the reply that
 * suggested it goes on either way. Drawn from the conversation itself, so it survives a reload.
 */

import { Menu } from '@base-ui/react/menu'
import { type ReactNode, useMemo, useState } from 'react'
import type { ThreadState } from '../shared/projection.js'
import type { DesktopApi } from '../shared/protocol.js'
import { useDecidedKeys } from './decided-keys.js'
import { ChevronDownIcon, XIcon } from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import { Popover, PopoverPopup, PopoverTrigger } from './ui/popover.js'
import { useWorktreeBranches } from './worktree.js'
import './task-suggestions.css'

export interface SuggestedTask {
	readonly id: string
	readonly title: string
	readonly tldr: string
	readonly prompt: string
}

/** Where a suggested task is started. */
export type TaskStart = 'worktree' | 'folder' | 'here'

/** More than this many waiting and the oldest goes. */
const WAITING = 20

/** The suggestions still waiting, oldest first. */
export function openTasks(
	thread: Pick<ThreadState, 'timeline' | 'tools'>,
	decided: ReadonlySet<string>,
): SuggestedTask[] {
	const open = new Map<string, SuggestedTask>()
	for (const entry of thread.timeline) {
		if (entry.kind !== 'tool') continue
		const facts = thread.tools[entry.id]?.facts
		if (facts?.kind === 'task_suggestion') {
			if (!decided.has(facts.taskId))
				open.set(facts.taskId, {
					id: facts.taskId,
					title: facts.title,
					tldr: facts.tldr,
					prompt: facts.prompt,
				})
		} else if (facts?.kind === 'task_withdrawn') open.delete(facts.taskId)
	}
	return [...open.values()].slice(-WAITING)
}

const LABELS: Record<TaskStart, string> = {
	worktree: 'Start in a worktree',
	folder: 'Start in this folder',
	here: 'Do it here',
}

/** The card for a conversation's suggested tasks, or nothing when none wait. */
export function useTaskSuggestionCard({
	sessionId,
	thread,
	api,
	worktreeProject,
	moves,
	onStart,
}: {
	sessionId: string | undefined
	thread: Pick<ThreadState, 'timeline' | 'tools'>
	api: Pick<DesktopApi, 'projectBranches'>
	/** The project a new conversation could be given a worktree in, when it is a repository. */
	worktreeProject: string | undefined
	/** Commits and switches seen in that project. */
	moves: number
	/** Resolves true once the task has been handed on. */
	onStart: (task: SuggestedTask, how: TaskStart) => Promise<boolean>
}): ReactNode {
	const [decided, decide] = useDecidedKeys('namzu.tasks.', sessionId)
	const tasks = useMemo(
		() => (sessionId ? openTasks(thread, decided) : []),
		[sessionId, thread, decided],
	)
	const task = tasks[0]
	// A folder with no commit has nothing to make a worktree from.
	const branches = useWorktreeBranches(api, task ? worktreeProject : undefined, moves)
	if (!sessionId || !task) return undefined
	return (
		<TaskSuggestionCard
			key={`${sessionId}:${task.id}`}
			task={task}
			waiting={tasks.length}
			worktree={Boolean(branches?.commit)}
			onDismiss={() => decide(task.id)}
			onStart={async (how) => {
				if (await onStart(task, how)) decide(task.id)
			}}
		/>
	)
}

export function TaskSuggestionCard({
	task,
	waiting,
	worktree,
	onDismiss,
	onStart,
}: {
	task: SuggestedTask
	/** How many wait, this one included. */
	waiting: number
	worktree: boolean
	onDismiss: () => void
	onStart: (how: TaskStart) => Promise<void>
}) {
	const [starting, setStarting] = useState(false)
	const [first, ...others]: TaskStart[] = worktree
		? ['worktree', 'folder', 'here']
		: ['folder', 'here']
	const start = async (how: TaskStart) => {
		setStarting(true)
		try {
			await onStart(how)
		} finally {
			setStarting(false)
		}
	}
	return (
		<aside className="task-suggestion" aria-label="Suggested task" data-task-suggestion={task.id}>
			{waiting > 2 && <div className="task-suggestion-peek" data-depth="2" aria-hidden="true" />}
			{waiting > 1 && <div className="task-suggestion-peek" data-depth="1" aria-hidden="true" />}
			<div className="task-suggestion-card">
				<div className="task-suggestion-head">
					<output className="task-suggestion-words">
						<span className="task-suggestion-kind">Suggested task</span>
						<Popover>
							<PopoverTrigger className="task-suggestion-open">
								<span className="task-suggestion-title">{task.title}</span>
								<span className="task-suggestion-summary">{task.tldr}</span>
							</PopoverTrigger>
							<PopoverPopup side="left" align="start" className="task-suggestion-prompt">
								{task.prompt}
							</PopoverPopup>
						</Popover>
					</output>
					<Button
						type="button"
						variant="ghost-muted"
						size="icon-xs"
						aria-label="Dismiss suggestion"
						title="Dismiss suggestion"
						disabled={starting}
						onClick={onDismiss}
					>
						<XIcon aria-hidden="true" />
					</Button>
				</div>
				<div className="task-suggestion-actions">
					<Button
						type="button"
						size="sm"
						className="task-suggestion-start"
						disabled={starting}
						onClick={() => void start(first as TaskStart)}
					>
						{LABELS[first as TaskStart]}
					</Button>
					<Menu.Root>
						<Menu.Trigger
							render={<Button type="button" size="sm" />}
							className="task-suggestion-more"
							aria-label="Other ways to start it"
							disabled={starting}
						>
							<ChevronDownIcon aria-hidden="true" />
						</Menu.Trigger>
						<Menu.Portal>
							<Menu.Positioner
								collisionPadding={FLOATING_PADDING}
								className="conversation-actions-positioner"
								side="bottom"
								align="end"
								sideOffset={MENU_OFFSET}
							>
								<Menu.Popup className="menu-popup">
									{others.map((how) => (
										<Menu.Item key={how} className="menu-item" onClick={() => void start(how)}>
											<span className="menu-label">{LABELS[how]}</span>
										</Menu.Item>
									))}
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				</div>
			</div>
		</aside>
	)
}
