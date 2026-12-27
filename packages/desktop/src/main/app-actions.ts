/**
 * What a conversation may ask the app to do to its own list and panes: the engine's
 * `namzu/app/act`. Each action is the one a menu runs; nothing here deletes.
 */

import type { ConversationView, OpenBesideTarget } from '../shared/protocol.js'

export interface AppActionsHost {
	/** The conversation that asks. */
	readonly self: string
	/** The connected folder projects whose conversations are listed. */
	projects(): readonly { id: string; name: string }[]
	list(projectId: string): Promise<readonly ConversationView[]>
	archived(projectId: string): Promise<readonly ConversationView[]>
	running(id: string): boolean
	/** The person chose its title. */
	named(id: string): boolean
	title(sessionId: string): string | undefined
	rename(id: string, title: string): Promise<void>
	pin(id: string, pinned: boolean): Promise<void>
	archive(id: string): Promise<void>
	/** The asking conversation is running this very call: it goes when its reply has ended. */
	archiveWhenDone(): void
	unarchive(id: string): Promise<void>
	open(target: OpenBesideTarget): void
}

/** Rows one listing returns, newest first; the rest are counted. */
const LISTED = 200

async function listed(host: AppActionsHost, archived: boolean) {
	const rows: Record<string, unknown>[] = []
	const unread: string[] = []
	for (const project of host.projects()) {
		const read = async (from: AppActionsHost['list'], isArchived: boolean) => {
			try {
				for (const view of await from(project.id)) {
					if (view.palId) continue
					rows.push({
						id: view.id,
						title: view.title,
						project: project.name,
						updatedAt: view.updatedAt,
						...(view.pinned ? { pinned: true } : {}),
						...(host.running(view.id) ? { running: true } : {}),
						...(view.id === host.self ? { current: true } : {}),
						...(host.named(view.id) ? { named: true } : {}),
						...(isArchived ? { archived: true } : {}),
					})
				}
			} catch {
				unread.push(project.name)
			}
		}
		await read((id) => host.list(id), false)
		if (archived) await read((id) => host.archived(id), true)
	}
	rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
	return {
		conversations: rows.slice(0, LISTED),
		...(rows.length > LISTED ? { more: rows.length - LISTED } : {}),
		...(unread.length ? { unreadProjects: [...new Set(unread)] } : {}),
	}
}

function openTarget(params: Record<string, unknown>): OpenBesideTarget | undefined {
	const { file, line, changes, terminal } = params
	if (typeof file === 'string' && file && file.length <= 4096)
		return Number.isSafeInteger(line) && (line as number) > 0
			? { file, line: line as number }
			: { file }
	if (changes === true) return { changes: true }
	if (terminal === true) return { terminal: true }
	return undefined
}

export async function runAppAction(
	host: AppActionsHost,
	params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const { action } = params
	if (action === 'list') return listed(host, params.archived === true)
	if (action === 'open') {
		const target = openTarget(params)
		if (!target) return { error: 'There is nothing to open.' }
		host.open(target)
		return {}
	}
	const asked = params.conversationId
	if (typeof asked !== 'string' || !asked || asked.length > 400)
		return { error: 'Name a conversation from list_conversations.' }
	const id = asked === 'self' ? host.self : asked
	if (action === 'rename') {
		if (typeof params.title !== 'string' || !params.title.trim()) return { error: 'Give a title.' }
		const now = host.title(id)
		if (typeof params.was === 'string' && now !== undefined && now !== params.was)
			return { error: 'Its title changed since it was listed. Call list_conversations again.' }
		await host.rename(id, params.title)
		return {}
	}
	if (action === 'pin') {
		await host.pin(id, params.pinned !== false)
		return {}
	}
	if (action === 'archive') {
		if (id === host.self) {
			host.archiveWhenDone()
			return { deferred: true }
		}
		await host.archive(id)
		return {}
	}
	if (action === 'unarchive') {
		await host.unarchive(id)
		return {}
	}
	return { error: 'This app cannot do that.' }
}
