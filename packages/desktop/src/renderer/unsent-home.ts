/**
 * A message that was not sent from a new conversation's box, while that box already held something
 * else: there is no conversation for it to wait in, so the window keeps it and draws it again after
 * a reload or a quit.
 */
import { unsentHomeKey } from '../shared/state-registry.js'
import type { OutgoingMessage } from './outgoing-message.js'

const ofHome = (message: OutgoingMessage): boolean =>
	message.state === 'not-sent' && message.owner.startsWith('project:')

/** Whether a drawn message would be lost with the window: one kept for its next start would not. */
export function onlyInThisWindow(outgoing: readonly OutgoingMessage[]): boolean {
	return outgoing.some((message) => !ofHome(message))
}

export function readUnsentHome(
	storage: Pick<Storage, 'getItem'>,
	pane: string,
): readonly OutgoingMessage[] {
	try {
		const kept: unknown = JSON.parse(storage.getItem(unsentHomeKey(pane)) ?? '[]')
		return Array.isArray(kept)
			? (kept as OutgoingMessage[]).filter(
					(item) =>
						typeof item?.id === 'string' &&
						typeof item.owner === 'string' &&
						typeof item.text === 'string' &&
						Array.isArray(item.attachments) &&
						ofHome(item),
				)
			: []
	} catch {
		return []
	}
}

export function writeUnsentHome(
	storage: Pick<Storage, 'setItem' | 'removeItem'>,
	pane: string,
	outgoing: readonly OutgoingMessage[],
): void {
	// A picture's preview is not needed to send it: the app still holds the file.
	const kept = outgoing.filter(ofHome).map((message) => ({
		...message,
		attachments: message.attachments.map(({ preview: _, ...file }) => file),
	}))
	if (kept.length) storage.setItem(unsentHomeKey(pane), JSON.stringify(kept))
	else storage.removeItem(unsentHomeKey(pane))
}
