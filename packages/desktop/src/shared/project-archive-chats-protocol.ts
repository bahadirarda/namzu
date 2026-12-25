import { threadsStillWorking } from './thread-work.js'
/** What "Archive conversations" on a project asks the host to do, and what it answers. */
export interface ArchiveProjectChatsOptions {
	/** Stop a conversation that is still working before archiving it; otherwise it is left as it is. */
	stopRunning: boolean
}

export interface ArchiveProjectChatsResult {
	/** Conversations that went to the archive. */
	archived: number
	/** Conversations that stayed: busy and not asked to stop, or one that refused to settle. */
	skipped: number
}

const MAX_COUNT = 1_000_000

/** The options as sent over the wire: exactly `{ stopRunning: boolean }`, nothing else. */
export function parseArchiveProjectChatsOptions(value: unknown): ArchiveProjectChatsOptions {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new Error('Invalid archive request.')
	const keys = Object.keys(value)
	const { stopRunning } = value as { stopRunning?: unknown }
	if (keys.length !== 1 || keys[0] !== 'stopRunning' || typeof stopRunning !== 'boolean')
		throw new Error('Invalid archive request.')
	return { stopRunning }
}

function count(value: unknown): value is number {
	return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT
}

export function isArchiveProjectChatsResult(value: unknown): value is ArchiveProjectChatsResult {
	if (typeof value !== 'object' || value === null) return false
	const { archived, skipped } = value as Record<string, unknown>
	return count(archived) && count(skipped)
}

/** The notice after archiving: plain words, with what stayed said once. */
export function archiveProjectChatsNotice(name: string, result: ArchiveProjectChatsResult): string {
	const noun = (n: number) => (n === 1 ? '1 conversation' : `${n} conversations`)
	if (result.archived === 0 && result.skipped === 0)
		return `${name} has no conversations to archive.`
	if (result.skipped === 0) return `Archived ${noun(result.archived)} in ${name}.`
	return `Archived ${noun(result.archived)} in ${name}. ${noun(result.skipped)} stayed because ${result.skipped === 1 ? 'it is' : 'they are'} busy.`
}

/** The confirmation's words, from how many conversations there are and how many are working. */
export function archiveProjectChatsCopy(
	name: string,
	total: number,
	running: number,
	/** Threads of the project that are working or waiting; archiving its conversation stops them. */
	workingThreads = 0,
	/** Older conversations exist beyond `total`; they are archived too. */
	more = false,
): { title: string; description: string; actionLabel: string; pendingLabel: string } {
	const all = more ? 'all conversations' : total === 1 ? '1 conversation' : `${total} conversations`
	const base = `This will archive the conversations in ${name}. You can find them later in your archived conversations.`
	if (workingThreads > 0) {
		const replies =
			running > 0
				? ` ${running === 1 ? '1 conversation is' : `${running} conversations are`} still working.`
				: ''
		return {
			title: `Archive ${all}?`,
			description: `${base}${replies} ${threadsStillWorking(workingThreads)}: archiving will stop any ongoing work.`,
			actionLabel: 'Stop and archive',
			pendingLabel: 'Archiving…',
		}
	}
	return running > 0
		? {
				title: `Archive ${all}?`,
				description: `${base} ${running === 1 ? '1 conversation is' : `${running} conversations are`} still working: archiving will stop any ongoing work.`,
				actionLabel: 'Stop and archive',
				pendingLabel: 'Archiving…',
			}
		: {
				title: `Archive ${all}?`,
				description: base,
				actionLabel: 'Archive all',
				pendingLabel: 'Archiving…',
			}
}
