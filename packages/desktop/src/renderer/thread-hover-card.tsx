import { useEffect, useState } from 'react'
import { conversationFilesId } from '../shared/conversation-files.js'
import type { ConversationView, ProjectGitView, ProjectView } from '../shared/protocol.js'
import { FolderIcon, GitBranchIcon, MonitorIcon, UserRoundIcon } from './icons.js'
import {
	type HoverCardModel,
	createGitCache,
	hoverCardModel,
	projectHasRepository,
} from './sidebar-hover-card.js'
import './thread-hover-card.css'

type GitLoader = (projectId: string) => Promise<ProjectGitView | null>

const caches = new WeakMap<GitLoader, ReturnType<typeof createGitCache>>()
function cacheFor(loader: GitLoader) {
	let cache = caches.get(loader)
	if (!cache) {
		cache = createGitCache(loader)
		caches.set(loader, cache)
	}
	return cache
}

/**
 * The card's repository facts: cached, requested once per folder, and never guessed. `id` is the
 * project, or the conversation that works in a worktree of its own.
 */
function useProjectGit(project: ProjectView, id: string, loader: GitLoader | undefined) {
	const cache = loader && projectHasRepository(project) ? cacheFor(loader) : undefined
	const [git, setGit] = useState<ProjectGitView | null | undefined>(() => cache?.peek(id))
	useEffect(() => {
		if (!cache) return
		let current = true
		void cache.get(id).then((value) => {
			if (current) setGit(value)
		})
		return () => {
			current = false
		}
	}, [cache, id])
	return git
}

export function ThreadHoverCardView({ model }: { model: HoverCardModel }) {
	const EnvironmentIcon = model.environment.kind === 'pal-computer' ? UserRoundIcon : MonitorIcon
	return (
		<div className="thread-hover-card" data-slot="thread-hover-card">
			<div className="thread-hover-card-head">
				<span className="thread-hover-card-engine">{model.engine}</span>
				<span className="thread-hover-card-environment">
					<EnvironmentIcon className="thread-hover-card-icon" aria-hidden="true" />
					{model.environment.label}
				</span>
				{model.age && <span className="thread-hover-card-age">{model.age}</span>}
			</div>
			{model.preview && <p className="thread-hover-card-preview">{model.preview}</p>}
			{model.folder && (
				<div className="thread-hover-card-row">
					<FolderIcon aria-hidden="true" />
					<span>{model.folder}</span>
				</div>
			)}
			{model.branch && (
				<div className="thread-hover-card-row">
					<GitBranchIcon aria-hidden="true" />
					<span>{model.branch}</span>
				</div>
			)}
		</div>
	)
}

export function ThreadHoverCard({
	conversation,
	project,
	loadGit,
	messages,
}: {
	conversation: ConversationView
	project: ProjectView
	loadGit?: GitLoader
	messages?: readonly { role: 'user' | 'assistant'; text: string }[]
}) {
	const git = useProjectGit(
		project,
		conversation.worktree ? conversationFilesId(conversation.id) : project.id,
		loadGit,
	)
	return (
		<ThreadHoverCardView
			model={hoverCardModel({ conversation, project, git, messages, now: Date.now() })}
		/>
	)
}
