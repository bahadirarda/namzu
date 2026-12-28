import type { TaskStatus } from '../../types/task/index.js'
import type { ToolFacts } from '../../types/tool/presentation.js'

const MAX_SUBJECT = 200

/** A task's words as a row carries them: one line. */
export function factSubject(subject: string): string {
	const flat = subject.replace(/\s+/g, ' ').trim()
	return flat.length > MAX_SUBJECT ? `${flat.slice(0, MAX_SUBJECT - 1)}…` : flat
}

/** What a `task_update` call did: the status it asked for, else a new name, else an edit. */
export function updateChange(
	status: TaskStatus | 'deleted' | undefined,
	subject: string | undefined,
): Extract<ToolFacts, { kind: 'task_change' }>['change'] {
	switch (status) {
		case 'in_progress':
			return 'started'
		case 'completed':
			return 'completed'
		case 'failed':
			return 'failed'
		case 'pending':
			return 'reset'
		case 'deleted':
			return 'removed'
		default:
			return subject === undefined ? 'updated' : 'renamed'
	}
}
