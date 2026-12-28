/**
 * Words a person is writing on a pull request, held outside the panel or pane that shows the field:
 * closing it, or going to another conversation, takes the field away and not the words. While there
 * are any, a quit or a closing window asks first.
 */
import { useSyncExternalStore } from 'react'
import { registerUnsavedWork } from './unsaved-work.js'

export function keptDrafts<Draft>(what: string, written: (draft: Draft) => boolean) {
	let drafts: ReadonlyMap<string, Draft> = new Map()
	let release: (() => void) | undefined
	const listeners = new Set<() => void>()
	const subscribe = (listener: () => void) => {
		listeners.add(listener)
		return () => {
			listeners.delete(listener)
		}
	}
	const all = () => drafts
	return {
		/** Every draft held, drawn again when one changes. */
		use: () => useSyncExternalStore(subscribe, all, all),
		/** The drafts as they stand now, for an answer that comes back later. */
		all,
		/** `undefined` is sent or cancelled: nothing is held for `key` any more. */
		set(key: string, draft: Draft | undefined) {
			const next = new Map(drafts)
			if (draft === undefined) next.delete(key)
			else next.set(key, draft)
			drafts = next
			if ([...next.values()].some(written)) release ??= registerUnsavedWork(what)
			else {
				release?.()
				release = undefined
			}
			for (const listener of listeners) listener()
		},
	}
}
