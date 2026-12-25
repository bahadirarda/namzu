import type { ProjectUntrust } from '../shared/protocol.js'
import type { DesktopConversationSnapshot } from './desktop-conversation-store.js'
import { willRun } from './turn-ledger.js'

/** The slice of a live conversation that decides whether its project may be taken away. */
export interface RemovalProbe {
	running: boolean
	admitting?: unknown
	queue: readonly unknown[]
	permissions: { size: number }
	reattaching?: unknown
	selectionPending?: unknown
}

// A project's name is quoted in these: unquoted, a folder name such as "app" or "my_app" makes the
// sentence read as a developer's text, and the dialog says only that it could not remove it.
export const projectConnectingReason = (projectName: string) =>
	`“${projectName}” is still connecting. Wait a moment, then remove the project.`
export const projectChangingReason = (projectName: string) =>
	`“${projectName}” is still changing. Wait a moment, then remove the project.`
export const projectBackgroundReason = (projectName: string) =>
	`Background work is still running in “${projectName}”. Stop it, then remove the project.`

/** Plain-language reason a project cannot be removed right now, or undefined when it can. */
export function projectBusyReason(
	projectName: string,
	conversations: Iterable<RemovalProbe & { view: { id: string } }>,
	changingPlugins: { has(id: string): boolean },
): string | undefined {
	for (const item of conversations) {
		if (item.running || item.admitting || item.queue.some(willRun) || item.permissions.size)
			return `A reply is still running in “${projectName}”. Stop it or wait for it to finish, then remove the project.`
		if (item.reattaching || item.selectionPending || changingPlugins.has(item.view.id))
			return projectChangingReason(projectName)
	}
	return undefined
}

/** The host's answer to `namzu/project/untrust`, reduced to what a person is told. */
export function parseUntrust(result: unknown): ProjectUntrust {
	if (!result || typeof result !== 'object') throw new Error('Namzu returned an invalid answer.')
	const value = result as { removed?: unknown; trusted?: unknown; stillTrustedBy?: unknown }
	if (typeof value.removed !== 'boolean' || typeof value.trusted !== 'boolean')
		throw new Error('Namzu returned an invalid answer.')
	if (value.trusted) {
		const by = typeof value.stillTrustedBy === 'string' ? value.stillTrustedBy : ''
		return { state: 'still-trusted', by: by.slice(0, 4096) }
	}
	return { state: 'removed' }
}

/** Forget a project in the saved desktop state: its row, its conversations, its drafts. */
export function withoutProject(
	snapshot: DesktopConversationSnapshot,
	projectId: string,
	isProjectDraft: (ownerId: string) => boolean,
	retiredOwners: ReadonlySet<string>,
): DesktopConversationSnapshot {
	return {
		...snapshot,
		projects: snapshot.projects.filter((item) => item.id !== projectId),
		conversations: snapshot.conversations.filter((item) => item.view.projectId !== projectId),
		projectDrafts: snapshot.projectDrafts.filter((item) => !isProjectDraft(item.ownerId)),
		attachments: snapshot.attachments.filter((item) => !retiredOwners.has(item.ownerId)),
	}
}
