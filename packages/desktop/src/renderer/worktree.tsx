/**
 * A conversation that works in a Git worktree of its own, as the window shows it: the switch on a
 * new one, the line while the copy is made or after it went missing, and which folder's files,
 * branch and terminals are on screen.
 */
import { useEffect, useState } from 'react'
import type { WorktreeBaseView } from '../shared/branch-protocol.js'
import { conversationFilesId } from '../shared/conversation-files.js'
import type { ConversationView, DesktopApi, ProjectView } from '../shared/protocol.js'
import type { TerminalTabView } from '../shared/terminal-tabs.js'
import { LoaderCircleIcon, WorktreeIcon } from './icons.js'
import { Button } from './ui/button.js'

/** What is asked before a conversation that has started moves into a worktree. */
export const WORKTREE_MOVE_COPY = {
	title: 'Move to a worktree?',
	description:
		'This conversation goes on in a new worktree on its own branch, with a copy of your uncommitted files. The project folder stays as it is.',
	confirm: 'Move',
	cancel: 'Cancel',
	// Nothing is taken away, so the button is not drawn as a destructive one.
	tone: 'default',
} as const

/** Said where something would have to run in a folder that is not there yet. */
export const WORKTREE_STILL_MAKING = 'The worktree is still being made.'

/** Remembers the switch for one project. */
export const worktreeKey = (projectId: string): string => `namzu.worktree.${projectId}`

/**
 * Where the window reads for the conversation in front: its worktree when it has one, else its
 * project. `id` is what a call that takes a project id is given.
 */
export function workPlace(
	project: Pick<ProjectView, 'id' | 'path'> | undefined,
	conversation: Pick<ConversationView, 'id' | 'projectId' | 'worktree'> | undefined,
) {
	const worktree =
		conversation && project && conversation.projectId === project.id
			? conversation.worktree
			: undefined
	return {
		worktree,
		id: worktree && conversation ? conversationFilesId(conversation.id) : project?.id,
		folder: worktree ? worktree.folder : project?.path,
	}
}

/**
 * The tabs that run in the folder the conversation works in. A shell of another folder is not
 * listed beside it, so nothing is typed into the project while the copy is meant, nor the reverse.
 */
export function terminalsOfPlace<T extends Pick<TerminalTabView, 'conversationId'>>(
	tabs: readonly T[],
	conversation: Pick<ConversationView, 'id' | 'worktree'> | undefined,
	conversations: readonly Pick<ConversationView, 'id' | 'worktree'>[],
): T[] {
	const own = conversation?.worktree?.path
	return tabs.filter((tab) => {
		if (!tab.conversationId) return own === undefined
		if (own === undefined) return false
		return (
			tab.conversationId === conversation?.id ||
			conversations.find((item) => item.id === tab.conversationId)?.worktree?.path === own
		)
	})
}

/**
 * What a new conversation's worktree would start from; null where there can be none, and undefined
 * until that is known. No branch is listed for it: the branch menu reads its list when it opens.
 */
export function useWorktreeBase(
	api: Pick<DesktopApi, 'projectWorktreeBase'>,
	projectId: string | undefined,
	moves: number,
): WorktreeBaseView | null | undefined {
	const [found, setFound] = useState<{
		projectId: string
		view: WorktreeBaseView | null
	}>()
	const ask = api.projectWorktreeBase
	useEffect(() => {
		// A commit or a switch read again.
		void moves
		if (!projectId || !ask) return
		let current = true
		void ask(projectId).then(
			(view) => current && setFound({ projectId, view }),
			// A read that failed says nothing about the repository: what was known stays, and where
			// nothing was, the switch keeps its say and the engine refuses what it cannot do.
			() => undefined,
		)
		return () => {
			current = false
		}
	}, [projectId, ask, moves])
	return found && found.projectId === projectId ? found.view : undefined
}

/** Beside the branch of a new conversation. */
export function WorktreeSwitch({
	checked,
	disabled,
	onChange,
}: {
	checked: boolean
	disabled?: boolean
	onChange: (checked: boolean) => void
}) {
	return (
		<label
			className="composer-footer-chip composer-worktree"
			title="Work in a separate copy of this repository."
		>
			<input
				type="checkbox"
				checked={checked}
				disabled={disabled}
				onChange={(event) => onChange(event.target.checked)}
			/>
			<span>Worktree</span>
		</label>
	)
}

/** The conversation's worktree in its header: its name. */
export function WorktreeName({ worktree }: { worktree: { name: string } }) {
	return (
		<span className="worktree-name" title="Works in its own Git worktree." data-worktree-name>
			<WorktreeIcon aria-hidden="true" />
			<span className="sr-only">Worktree </span>
			<span>{worktree.name}</span>
		</span>
	)
}

/** Above the box while the copy is checked out and its hooks run. */
export function WorktreeMaking() {
	return (
		<output className="worktree-line" data-worktree-making>
			<div>
				<LoaderCircleIcon aria-hidden="true" className="animate-spin" />
				<p>Making a worktree…</p>
			</div>
		</output>
	)
}

/** Above the box of a conversation whose worktree is not on disk any more. */
export function WorktreeMissing({
	disabled,
	onRestore,
}: {
	disabled?: boolean
	onRestore?: () => void
}) {
	return (
		<output className="worktree-line" data-worktree-missing>
			<div>
				<WorktreeIcon aria-hidden="true" />
				<p>The worktree no longer exists.</p>
				{onRestore && (
					<Button size="sm" disabled={disabled} onClick={onRestore}>
						Restore worktree
					</Button>
				)}
			</div>
		</output>
	)
}
