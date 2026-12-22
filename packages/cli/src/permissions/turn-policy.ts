/**
 * A setting read while a reply runs, which that reply may only see tighten.
 *
 * Settings promises a change from the next message. A change that takes something away is safe to
 * apply at once; one that gives more waits for the message after it.
 */
export function heldForTheTurn<T extends string>(read: () => T, strictestFirst: readonly T[]) {
	let held: T | undefined
	return {
		begin: (): void => {
			held = read()
		},
		end: (): void => {
			held = undefined
		},
		read: (): T => {
			const now = read()
			if (held === undefined) return now
			// The strictest value seen so far stays: a tightening taken back waits too.
			if (strictestFirst.indexOf(now) < strictestFirst.indexOf(held)) held = now
			return held
		},
	}
}
