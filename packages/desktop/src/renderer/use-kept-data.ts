import { useCallback, useRef, useState } from 'react'

/** Equal in every field, however deep: what two answers of the same read hold. */
export function sameData(left: unknown, right: unknown): boolean {
	if (Object.is(left, right)) return true
	if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
		return false
	if (Array.isArray(left) !== Array.isArray(right)) return false
	const keys = Object.keys(left)
	return (
		keys.length === Object.keys(right).length &&
		keys.every(
			(key) =>
				Object.hasOwn(right, key) &&
				sameData((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]),
		)
	)
}

/**
 * State for something read again and again: an answer equal to the one held is not stored, so the
 * window is not drawn again for it. Every write goes through here, which is why what was last
 * written can be compared without waiting for the draw.
 */
export function useKeptData<T>(initial: T): [T, (next: T) => void] {
	const [data, setData] = useState(initial)
	const written = useRef(data)
	const keep = useCallback((next: T) => {
		if (sameData(written.current, next)) return
		written.current = next
		setData(next)
	}, [])
	return [data, keep]
}
