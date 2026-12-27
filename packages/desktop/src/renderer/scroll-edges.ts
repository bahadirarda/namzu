import { type RefObject, useEffect, useState } from 'react'

/** Which ends of a box that scrolls on its own hide more, so each can fade. */
export function useScrollEdges(
	ref: RefObject<HTMLElement | null>,
	/** Changes when what is inside does, so the edges are read again. */
	content: unknown,
) {
	const [edges, setEdges] = useState({ above: false, below: false })
	// biome-ignore lint/correctness/useExhaustiveDependencies: new content has new edges.
	useEffect(() => {
		const node = ref.current
		if (!node) return
		const read = () => {
			const above = node.scrollTop > 1
			const below = node.scrollTop + node.clientHeight < node.scrollHeight - 1
			setEdges((was) => (was.above === above && was.below === below ? was : { above, below }))
		}
		read()
		node.addEventListener('scroll', read, { passive: true })
		const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(read)
		observer?.observe(node)
		if (node.firstElementChild) observer?.observe(node.firstElementChild)
		return () => {
			node.removeEventListener('scroll', read)
			observer?.disconnect()
		}
	}, [content])
	return edges
}
