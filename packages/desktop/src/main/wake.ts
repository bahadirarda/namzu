/**
 * A laptop waking up checks its connections once, quietly. Resume and unlock arrive together, so
 * the second one inside the quiet window is ignored. Nothing here shows an error: a connection
 * that is not back yet is retried by the engine's own reconnect.
 */
export function createWakeRecheck(deps: {
	recheck: () => Promise<void>
	now?: () => number
	quietMs?: number
}): () => void {
	const now = deps.now ?? Date.now
	const quietMs = deps.quietMs ?? 5_000
	let last = Number.NEGATIVE_INFINITY
	let running = false
	return () => {
		const at = now()
		if (running || at - last < quietMs) return
		last = at
		running = true
		void deps
			.recheck()
			.catch(() => undefined)
			.finally(() => {
				running = false
			})
	}
}
