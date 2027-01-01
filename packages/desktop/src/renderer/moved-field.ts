/**
 * What is open for one box, now for the box its words went to. One that has its own keeps it, and the
 * other goes on waiting where it was written.
 */
export function movedField<T>(
	all: ReadonlyMap<string, T>,
	from: string,
	to: string,
): Map<string, T> {
	const moved = new Map(all)
	const field = all.get(from)
	if (from === to || field === undefined || all.has(to)) return moved
	moved.delete(from)
	return moved.set(to, field)
}
