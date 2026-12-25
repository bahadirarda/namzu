import { useEffect, useRef } from 'react'
import { UNSAVED_WORK, type UnsavedWorkPage } from '../shared/unsaved-work-protocol.js'

/**
 * Which editors of this window hold changes that live only in memory. A restart would lose them, so
 * the app's update waits while there is one, and a quit or a closing window asks about each by name.
 */
interface Holder {
	what: string
	save?: () => Promise<unknown>
}

const holders = new Map<symbol, Holder>()
const listeners = new Set<() => void>()

function changed(): void {
	for (const listener of listeners) listener()
}

/** Says one editor holds unsaved changes; the returned function takes that back. */
export function registerUnsavedWork(
	what = 'Unsaved changes',
	save?: () => Promise<unknown>,
): () => void {
	const holder = Symbol('unsaved')
	holders.set(holder, { what, ...(save ? { save } : {}) })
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

/** How long a save is given to take its editor off the list. */
const SETTLE_MS = 200

export const unsavedWorkPage: UnsavedWorkPage = {
	list: () => [...holders.values()].map(({ what, save }) => ({ what, savable: Boolean(save) })),
	async save() {
		for (const holder of [...holders.values()]) {
			// One that fails stays held, so it is among the names answered.
			await holder.save?.().catch(() => undefined)
		}
		await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
		return [...holders.values()].map(({ what }) => what)
	},
}

if (typeof window !== 'undefined') Object.assign(window, { [UNSAVED_WORK]: unsavedWorkPage })

/**
 * Holds while `unsaved` is true and the component is on screen. `what` names it in a question;
 * `save`, when the editor has one, saves it as it is now and rejects if it could not.
 */
export function useUnsavedWork(
	unsaved: boolean,
	what: string,
	save?: () => Promise<unknown>,
): void {
	const latest = useRef(save)
	latest.current = save
	const savable = Boolean(save)
	useEffect(() => {
		if (!unsaved) return
		return registerUnsavedWork(what, savable ? async () => await latest.current?.() : undefined)
	}, [unsaved, what, savable])
}
