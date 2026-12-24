/**
 * What the "signing in again" notice remembers. A dismissal is kept in the app's own preferences
 * under the replaced service and the reason; it ends when that service is on the list again, so a
 * new expiry shows the notice once more. Apart from that the notice is shown once per app run,
 * unless the conversation itself is on the missing service.
 */

const STORE_KEY = 'namzu.model-replaced.1'

/** Keys already announced during this app run. */
const announced = new Set<string>()

export function readDismissed(storage: Pick<Storage, 'getItem'> | undefined): string[] {
	try {
		const value: unknown = JSON.parse(storage?.getItem(STORE_KEY) ?? '[]')
		return Array.isArray(value)
			? value.filter((item): item is string => typeof item === 'string').slice(-20)
			: []
	} catch {
		return []
	}
}

export function writeDismissed(
	storage: Pick<Storage, 'setItem'> | undefined,
	keys: readonly string[],
): void {
	try {
		storage?.setItem(STORE_KEY, JSON.stringify(keys.slice(-20)))
	} catch {
		// A full or blocked store only means the notice may return next run.
	}
}

export function noticeVisible(input: {
	key: string
	own: boolean
	dismissed: readonly string[]
	/** The key and conversation that already showed it in this view. */
	here?: { key: string; sessionId: string }
	sessionId: string
	announcedKeys?: ReadonlySet<string>
}): boolean {
	if (input.dismissed.includes(input.key)) return false
	if (input.own) return true
	if (input.here?.key === input.key && input.here.sessionId === input.sessionId) return true
	return !(input.announcedKeys ?? announced).has(input.key)
}

export function markAnnounced(key: string): void {
	announced.add(key)
}

/**
 * A dismissal ends when its service is on a live list again, so the next expiry is news. A
 * conversation that merely does not show the notice says nothing about that.
 */
export function pruneDismissed(dismissed: readonly string[], listed: readonly string[]): string[] {
	return dismissed.filter((key) => !listed.includes(key.split('|')[0] ?? ''))
}
