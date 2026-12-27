/**
 * What the agents screen does to a session's saved conversation without opening it: name it,
 * archive it, delete it, copy it, or make a new checkout beside its folder. Loaded on first use.
 */

import type { SessionId } from '@namzu/sdk'

import type { CliSessions } from '../integrations/sessions/store.js'

export interface WorkspaceConversations {
	rename(cwd: string, conversationId: string, name: string): Promise<void>
	archive(cwd: string, conversationId: string): Promise<void>
	remove(cwd: string, conversationId: string): Promise<void>
	/** The id of the copy, in the same folder. */
	fork(cwd: string, conversationId: string): Promise<string>
	/**
	 * A new managed worktree of the folder's repository; its path. `problem` is told what the
	 * worktree was not given: files that were not copied, a setup command that did not run or failed.
	 */
	worktree(cwd: string, problem?: (line: string) => void): Promise<string>
}

export function workspaceConversations(env: NodeJS.ProcessEnv): WorkspaceConversations {
	const inFolder = async <T>(
		cwd: string,
		work: (sessions: CliSessions, id: (raw: string) => SessionId) => Promise<T>,
	): Promise<T> => {
		const [{ closeSessions, openSessions }, { asSessionId }] = await Promise.all([
			import('../integrations/sessions/store.js'),
			import('@namzu/sdk'),
		])
		const sessions = await openSessions(cwd, { env })
		try {
			return await work(sessions, asSessionId)
		} finally {
			closeSessions(sessions)
		}
	}
	return {
		rename: (cwd, conversationId, name) =>
			inFolder(cwd, async (sessions, id) => {
				const { setTitle } = await import('../integrations/sessions/store.js')
				await setTitle(sessions, id(conversationId), name)
			}),
		archive: (cwd, conversationId) =>
			inFolder(cwd, async (sessions, id) => {
				const { archiveConversation } = await import('../integrations/sessions/store.js')
				await archiveConversation(sessions, id(conversationId))
			}),
		remove: (cwd, conversationId) =>
			inFolder(cwd, async (sessions, id) => {
				const [{ deleteConversationForGood }, { workingHere }, { namzuHomePath }] =
					await Promise.all([
						import('../integrations/sessions/delete.js'),
						import('../integrations/sessions/working.js'),
						import('../integrations/state/home.js'),
					])
				await deleteConversationForGood(sessions, id(conversationId), {
					assertJobsIdle: (child) => {
						if (workingHere(namzuHomePath(), child))
							throw new Error('Stop this conversation’s background work first, then delete it.')
					},
				})
			}),
		fork: (cwd, conversationId) =>
			inFolder(cwd, async (sessions, id) => {
				const [{ forkConversation }, { refuseConversationWithCheckout }] = await Promise.all([
					import('../integrations/sessions/store.js'),
					import('../integrations/worktrees/conversation-checkout.js'),
				])
				// A copy without its checkout would edit a different one.
				refuseConversationWithCheckout(sessions, id(conversationId))
				return (await forkConversation(sessions, id(conversationId), { carrySettings: true })).id
			}),
		worktree: async (cwd, problem) => {
			const [{ isTrusted }, { loadConfigWithProvenance }, hooks, managed, { setupFailureText }] =
				await Promise.all([
					import('../integrations/trust/store.js'),
					import('../config/load.js'),
					import('../integrations/worktrees/hook-host.js'),
					import('../integrations/worktrees/managed.js'),
					import('../integrations/worktrees/setup-command.js'),
				])
			// A project's own worktree hook runs only where the person said the folder is trusted.
			if (!isTrusted(cwd)) throw new Error('Trust that folder first: open a session there.')
			const runtime = await hooks.openWorktreeHookRuntime(
				loadConfigWithProvenance({ cwd }).config,
				cwd,
				() => undefined,
			)
			try {
				const manager = await managed.openManagedWorktrees(
					cwd,
					runtime?.hooks ? { hooks: runtime.hooks.host, onNotice: runtime.hooks.onNotice } : {},
				)
				const made = await manager.create()
				for (const line of made.notes ?? []) problem?.(line)
				// The first line says what happened; what the command printed does not fit one row.
				if (made.setup && !made.setup.ok)
					problem?.(setupFailureText(made.setup).split('\n')[0] ?? '')
				return made.path
			} finally {
				await runtime?.close().catch(() => undefined)
			}
		},
	}
}
