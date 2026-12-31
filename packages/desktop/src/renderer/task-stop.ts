export type MarkStop = (change: (ids: ReadonlySet<string>) => ReadonlySet<string>) => void

const add = (id: string) => (ids: ReadonlySet<string>) => new Set(ids).add(id)
const drop = (id: string) => (ids: ReadonlySet<string>) =>
	new Set([...ids].filter((other) => other !== id))

/**
 * Asks for one task to stop and says whether that was done. `run` is the window's own wrapper,
 * which shows a failure itself and does not pass it on: a row learns of it from this answer, and
 * offers Stop again.
 *
 * `asked` keeps the stops that were not refused; `pending` only those still on their way, so that a
 * row drawn meanwhile does not offer a second Stop.
 */
export async function askToStop(
	id: string,
	marks: { asked: MarkStop; pending: MarkStop },
	stop: () => Promise<unknown>,
	run: (action: () => Promise<void>) => Promise<unknown>,
	after?: () => Promise<unknown>,
): Promise<boolean> {
	let stopped = false
	await run(async () => {
		marks.asked(add(id))
		marks.pending(add(id))
		try {
			await stop()
			stopped = true
			await after?.()
		} catch (failure) {
			if (!stopped) marks.asked(drop(id))
			throw failure
		} finally {
			marks.pending(drop(id))
		}
	})
	return stopped
}
