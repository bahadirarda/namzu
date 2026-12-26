import { ArrowUpToLine, ListPlus, Play, X } from 'lucide-react'
import { useEffect, useReducer, useRef } from 'react'

export const REQUEST_LIMIT = 4000

interface Task {
	id: number
	text: string
}

interface Queue {
	open: boolean
	nextId: number
	tasks: readonly Task[]
	draft: string
	editing?: number
}

type Change =
	| { type: 'toggle' | 'save' | 'cancel' }
	| { type: 'draft'; text: string }
	| { type: 'edit' | 'first' | 'remove'; id: number }
	| { type: 'sent'; task: Task }

// Kept in the private bar only. A queued request is an editable draft, never
// an accepted voice offer or a list of actions against an old screen.
export const emptyQueue: Queue = { open: false, nextId: 1, tasks: [], draft: '' }

export function changeQueue(queue: Queue, change: Change): Queue {
	const { tasks, editing, draft, nextId } = queue
	const cleared = { ...queue, draft: '', editing: undefined }
	switch (change.type) {
		case 'toggle':
			return { ...queue, open: !queue.open }
		case 'draft':
			return { ...queue, draft: change.text.slice(0, REQUEST_LIMIT) }
		case 'cancel':
			return cleared
		case 'save': {
			const text = draft.trim()
			if (!text) return queue
			if (editing !== undefined)
				return {
					...cleared,
					tasks: tasks.map((task) => (task.id === editing ? { ...task, text } : task)),
				}
			return { ...cleared, nextId: nextId + 1, tasks: [...tasks, { id: nextId, text }] }
		}
		case 'edit': {
			const item = tasks.find((task) => task.id === change.id)
			if (!item || draft || editing !== undefined) return queue
			return { ...queue, editing: item.id, draft: item.text }
		}
		case 'first': {
			const item = tasks.find((task) => task.id === change.id)
			if (!item) return queue
			return { ...queue, tasks: [item, ...tasks.filter((task) => task !== item)] }
		}
		case 'remove':
			return {
				...(editing === change.id ? cleared : queue),
				tasks: tasks.filter((task) => task.id !== change.id),
			}
		case 'sent':
			// Only remove the exact revision the host accepted.
			if (!tasks.includes(change.task)) return queue
			return { ...queue, open: false, tasks: tasks.filter((task) => task !== change.task) }
	}
}

export function useControlQueue() {
	const [queue, dispatch] = useReducer(changeQueue, emptyQueue)
	return { queue, dispatch }
}

type QueueProps = ReturnType<typeof useControlQueue>

export function QueueToggle({ queue, dispatch }: QueueProps) {
	const count = queue.tasks.length
	const label = count ? `Task queue (${count})` : 'Queue a task'
	return (
		<button
			type="button"
			className="control-action control-queue-toggle"
			title={label}
			aria-label={label}
			aria-expanded={queue.open}
			data-active={queue.open}
			onClick={() => dispatch({ type: 'toggle' })}
		>
			{count ? <span>{count}</span> : <ListPlus size={16} aria-hidden="true" />}
		</button>
	)
}

export function ControlTaskQueue({
	queue,
	dispatch,
	sending,
	ready,
	start,
	onTyping,
	onComposing,
}: QueueProps & {
	sending: boolean
	ready: boolean
	start(text: string): Promise<boolean>
	/** The person changed this editor's text. */
	onTyping?(text: string): void
	/** An input method is composing a character in it. */
	onComposing?(composing: boolean, text: string): void
}) {
	const { tasks, draft, editing } = queue
	const editor = useRef<HTMLTextAreaElement>(null)
	useEffect(() => {
		if (editing !== undefined || !tasks.length) editor.current?.focus()
	}, [editing, tasks.length])
	const canRun = ready && !sending && !draft && editing === undefined
	/** What holds the other tasks back, said by the buttons it disables. */
	const held =
		editing !== undefined
			? 'Save or cancel the edit first'
			: draft
				? 'Add or clear the next task first'
				: undefined
	const run = async (task: Task) => {
		if (canRun && (await start(task.text))) dispatch({ type: 'sent', task })
	}
	return (
		<section className="control-note control-queue" aria-label="Task queue">
			<h2>Task queue</h2>
			<ol>
				{tasks.map((task, index) => (
					<li key={task.id} data-editing={task.id === editing}>
						<span className="control-queue-number">{index + 1}</span>
						<button
							className="control-queue-title"
							type="button"
							dir="auto"
							title={held ? `${held}\n${task.text}` : task.text}
							aria-label={`Edit task ${index + 1}`}
							disabled={sending || !!draft || editing !== undefined}
							onClick={() => dispatch({ type: 'edit', id: task.id })}
						>
							{task.text}
						</button>
						{index > 0 && (
							<button
								type="button"
								title="Move to top"
								aria-label={`Move task ${index + 1} to top`}
								disabled={sending}
								onClick={() => dispatch({ type: 'first', id: task.id })}
							>
								<ArrowUpToLine size={14} aria-hidden="true" />
							</button>
						)}
						{ready && (
							<button
								type="button"
								title={held ?? 'Start task'}
								aria-label={`Start task ${index + 1}`}
								disabled={!canRun}
								onClick={() => void run(task)}
							>
								<Play size={13} fill="currentColor" aria-hidden="true" />
							</button>
						)}
						<button
							type="button"
							title="Remove"
							aria-label={`Remove task ${index + 1}`}
							disabled={sending}
							onClick={() => dispatch({ type: 'remove', id: task.id })}
						>
							<X size={15} aria-hidden="true" />
						</button>
					</li>
				))}
			</ol>
			<div className="control-queue-editor">
				<textarea
					rows={1}
					ref={editor}
					disabled={sending}
					value={draft}
					maxLength={REQUEST_LIMIT}
					aria-label={editing === undefined ? 'Next task' : 'Edit queued task'}
					placeholder="Next task"
					onChange={(e) => {
						dispatch({ type: 'draft', text: e.target.value })
						onTyping?.(e.target.value)
					}}
					onCompositionStart={(e) => onComposing?.(true, e.currentTarget.value)}
					onCompositionEnd={(e) => onComposing?.(false, e.currentTarget.value)}
					onBlur={() => onComposing?.(false, '')}
					onKeyDown={(event) => {
						if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
						event.preventDefault()
						onTyping?.('')
						dispatch({ type: 'save' })
					}}
				/>
				{editing !== undefined && (
					<button type="button" disabled={sending} onClick={() => dispatch({ type: 'cancel' })}>
						Cancel
					</button>
				)}
				<button
					type="button"
					disabled={sending || !draft.trim()}
					onClick={() => {
						onTyping?.('')
						dispatch({ type: 'save' })
					}}
				>
					{editing === undefined ? 'Add' : 'Save'}
				</button>
			</div>
		</section>
	)
}
