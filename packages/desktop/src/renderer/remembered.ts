/** A text longer than this is worked out again each time instead of being kept. */
const longest = 100_000

/** What was worked out for the last `most` texts; one looked up again is the last to go. */
export function recentTexts<Value>(most: number) {
	const kept = new Map<string, Value>()
	return {
		get(text: string): Value | undefined {
			const value = kept.get(text)
			if (value === undefined) return undefined
			kept.delete(text)
			kept.set(text, value)
			return value
		},
		set(text: string, value: Value): void {
			if (text.length > longest) return
			kept.delete(text)
			kept.set(text, value)
			if (kept.size > most) kept.delete(kept.keys().next().value as string)
		},
	}
}

/**
 * `make`, keeping what it gave for the last `most` texts. A conversation that is come back to is
 * drawn from nothing again, and what is read out of a text depends on the text alone.
 */
export function remembered<Value extends object>(
	make: (text: string) => Value,
	most: number,
): (text: string) => Value {
	const recent = recentTexts<Value>(most)
	return (text) => {
		const known = recent.get(text)
		if (known) return known
		const value = make(text)
		recent.set(text, value)
		return value
	}
}
