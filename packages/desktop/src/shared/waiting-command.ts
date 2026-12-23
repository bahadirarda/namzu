import type { ThreadState } from './projection.js'

/** The command the running reply is waiting on, as it was written; none while a request is open. */
export function waitingCommand(
	thread: Pick<ThreadState, 'running'> &
		Partial<Pick<ThreadState, 'tools' | 'activeToolIds' | 'permissions'>>,
): string | undefined {
	// A request open on the person is what holds the reply then, not a command.
	if (!thread.running || thread.permissions?.length) return undefined
	for (const id of thread.activeToolIds ?? []) {
		const tool = thread.tools?.[id]
		if (tool?.status !== 'pending') continue
		for (const view of [tool.callView, tool.view]) {
			if (view?.kind === 'terminal' && view.command) return view.command
			if (view?.kind !== 'generic' || view.facts?.kind !== 'command') continue
			if (!view.facts.background && view.facts.command) return view.facts.command
		}
	}
	return undefined
}
