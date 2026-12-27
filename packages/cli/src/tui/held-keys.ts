/**
 * One card may hold the keyboard alone. Ink hands every keypress to every listener, so while the
 * hidden password box is open each of the others has to stand aside, or what is typed into it is
 * also typed into them. They listen through {@link useInput} here; the box itself listens to Ink.
 */

import { useInput as useInkInput, usePaste as useInkPaste } from 'ink'

let held = 0

/**
 * Takes the keys until the returned function is called. They are given back after the keypress in
 * hand has reached everyone, so the Enter that closes the box answers nothing else.
 */
export function holdKeys(): () => void {
	held += 1
	let released = false
	return () => {
		if (released) return
		released = true
		queueMicrotask(() => {
			held -= 1
		})
	}
}

export function keysHeld(): boolean {
	return held > 0
}

/** Ink's `useInput`, silent while the keys are held. */
export const useInput: typeof useInkInput = (handler, options) => {
	useInkInput((input, key) => {
		if (!keysHeld()) handler(input, key)
	}, options)
}

/** Ink's `usePaste`, silent while the keys are held. */
export const usePaste: typeof useInkPaste = (handler, options) => {
	useInkPaste((text) => {
		if (!keysHeld()) handler(text)
	}, options)
}
