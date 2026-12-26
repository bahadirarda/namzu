// A part of the app that is loaded the first time something needs it, and never at the start.
import { useEffect, useSyncExternalStore } from 'react'

/** How long after a load that failed the next one that is asked for is tried. */
const RETRY_MS = 10_000

export interface LazyEngine<T> {
	/** The module once it is loaded; `failed` while the last load did not come. */
	use(): { engine: T | undefined; failed: boolean }
}

export function lazyEngine<T>(load: () => Promise<T>): LazyEngine<T> {
	let state: { engine: T | undefined; failed: boolean } = { engine: undefined, failed: false }
	let pending = false
	const listeners = new Set<() => void>()
	const set = (next: typeof state) => {
		state = next
		for (const listener of listeners) listener()
	}
	const start = () => {
		if (pending || state.engine) return
		pending = true
		load().then(
			(engine) => set({ engine, failed: false }),
			() => {
				set({ engine: undefined, failed: true })
				setTimeout(() => {
					pending = false
				}, RETRY_MS)
			},
		)
	}
	const subscribe = (listener: () => void) => {
		listeners.add(listener)
		return () => listeners.delete(listener)
	}
	const snapshot = () => state
	return {
		use() {
			const current = useSyncExternalStore(subscribe, snapshot, snapshot)
			// biome-ignore lint/correctness/useExhaustiveDependencies: `start` is one function for the life of the engine.
			useEffect(() => {
				if (!current.engine) start()
			}, [current.engine])
			return current
		},
	}
}
