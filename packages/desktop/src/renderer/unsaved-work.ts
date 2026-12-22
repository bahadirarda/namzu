import { useEffect } from 'react'

/**
 * Which editors of this window hold changes that live only in memory. A restart would lose them, so
 * the app's update waits while there is one.
 */
const holders = new Set<symbol>()
const listeners = new Set<() => void>()

function changed(): void {
	for (const listener of listeners) listener()
}

/** Says one editor holds unsaved changes; the returned function takes that back. */
export function registerUnsavedWork(): () => void {
	const holder = Symbol('unsaved')
	holders.add(holder)
	changed()
	return () => {
		if (holders.delete(holder)) changed()
	}
}

export function unsavedWorkCount(): number {
	return holders.size
}

export function subscribeUnsavedWork(listener: () => void): () => void {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

/** Holds while `unsaved` is true and the component is on screen. */
export function useUnsavedWork(unsaved: boolean): void {
	useEffect(() => {
		if (!unsaved) return
		return registerUnsavedWork()
	}, [unsaved])
}
