import type {
	ArchiveProjectChatsOptions,
	ArchiveProjectChatsResult,
} from '../shared/project-archive-chats-protocol.js'

export interface ArchiveProjectChatsDeps {
	/** The project's conversations that can be archived: Pal conversations are never in this list. */
	chats: () => Promise<readonly { id: string; running: boolean }[]>
	/** Ask a working conversation to stop and resolve once it has settled. */
	stop: (id: string) => Promise<void>
	/** The existing single-conversation archive; throws when the conversation is busy. */
	archive: (id: string) => Promise<{ archived: boolean }>
}

/**
 * Archives every conversation of one project through the single-conversation path, so each keeps
 * that path's checks. A busy one is stopped only when the person said so; one that still refuses
 * stays and is counted, and never stops the others.
 */
export async function archiveProjectChats(
	deps: ArchiveProjectChatsDeps,
	options: ArchiveProjectChatsOptions,
): Promise<ArchiveProjectChatsResult> {
	let archived = 0
	let skipped = 0
	for (const chat of await deps.chats()) {
		try {
			if (chat.running) {
				if (!options.stopRunning) {
					skipped += 1
					continue
				}
				await deps.stop(chat.id)
			}
			const result = await deps.archive(chat.id)
			if (result.archived) archived += 1
		} catch {
			skipped += 1
		}
	}
	return { archived, skipped }
}
