import { type ReactNode, useRef } from 'react'
import { useScrollEdges } from './scroll-edges.js'

/** A box that scrolls on its own, reached by keyboard, fading where there is more to see. */
export function ScrollBox({
	label,
	className,
	content,
	children,
}: {
	label: string
	className: string
	/** Changes when what is inside does, so the edges are read again. */
	content: unknown
	children: ReactNode
}) {
	const ref = useRef<HTMLDivElement>(null)
	const edges = useScrollEdges(ref, content)
	return (
		<div
			ref={ref}
			className={className}
			// biome-ignore lint/a11y/useSemanticElements: a scroll box, not a form's fields.
			role="group"
			// biome-ignore lint/a11y/noNoninteractiveTabindex: a long value is scrolled by keyboard.
			tabIndex={0}
			aria-label={label}
			data-more-above={edges.above || undefined}
			data-more-below={edges.below || undefined}
		>
			{children}
		</div>
	)
}
