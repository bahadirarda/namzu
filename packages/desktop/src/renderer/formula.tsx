import { memo, useCallback, useEffect } from 'react'
import { lazyEngine } from './lazy-engine.js'
import { watchSelectionSource } from './selection-source.js'
import './formula.css'

/** How long a first formula waits for its typefaces before it is drawn without them. */
const TYPEFACE_WAIT_MS = 500

const typesetter = lazyEngine(async () => {
	const engine = await import('./formula-engine.js')
	await Promise.race([
		engine.typefaces(),
		new Promise((resolve) => setTimeout(resolve, TYPEFACE_WAIT_MS)),
	])
	return engine
})

function displayHeight(tex: string): string {
	const rows = (tex.match(/\\\\/g)?.length ?? 0) + 1
	const tall = /\\(?:[dt]?frac|sum|prod|i?i?int|oint|sqrt|binom|begin|lim)\b/.test(tex)
	return `${Math.min(30, rows * (tall ? 2.6 : 1.5))}em`
}

/** How tall each formula on its own was last laid out, in pixels; the oldest give way. */
const drawnHeights = new Map<string, number>()
const KEPT_HEIGHTS = 300
const texOf = new WeakMap<Element, string>()
let heightWatch: ResizeObserver | undefined

/** Keeps the height `node` is laid out at, for the next time the same formula is drawn. */
function watchHeight(node: Element, tex: string): () => void {
	if (typeof ResizeObserver === 'undefined') return () => {}
	heightWatch ??= new ResizeObserver((entries) => {
		for (const entry of entries) {
			const name = texOf.get(entry.target)
			const height = entry.contentBoxSize[0]?.blockSize
			if (name === undefined || !height) continue
			drawnHeights.delete(name)
			drawnHeights.set(name, height)
			const oldest = drawnHeights.keys().next().value
			if (drawnHeights.size > KEPT_HEIGHTS && oldest !== undefined) drawnHeights.delete(oldest)
		}
	})
	texOf.set(node, tex)
	heightWatch.observe(node)
	return () => heightWatch?.unobserve(node)
}

/** The room a formula is likely to take, so the page does not move when it is drawn. */
export function formulaRoom(
	tex: string,
	display: boolean,
): { minHeight: string } | { width: string } {
	if (display) return { minHeight: displayHeight(tex) }
	const marks = tex.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_\s\\]/g, '').length
	return { width: `${Math.min(30, Math.max(1, marks)) * 0.55}em` }
}

/**
 * One formula of a reply. `source` is it as written, delimiters and all: what stands there while it
 * is not typeset, and what copying a selection of it gives. `open` has not closed yet.
 */
export const Formula = memo(function Formula({
	tex,
	source,
	display,
	open,
	shown,
}: {
	tex: string
	source: string
	display: boolean
	open: boolean
	/** What stands there when it cannot be typeset, when that is not the source itself. */
	shown?: string
}) {
	// A `$$` line still being written waits: half of it reads as noise.
	if (open && display && source.startsWith('$$') && !source.includes('\n')) return null
	if (open) return <Source source={source} display={display} />
	return <Typeset tex={tex} source={source} display={display} shown={shown} />
})

function Source({
	source,
	display,
	reason,
	shown = source,
}: { source: string; display: boolean; reason?: string; shown?: string }) {
	useEffect(watchSelectionSource, [])
	return (
		<span
			className="math-source"
			data-display={display || undefined}
			data-math-source={source}
			dir="ltr"
			title={reason}
		>
			{shown}
		</span>
	)
}

function Typeset({
	tex,
	source,
	display,
	shown,
}: { tex: string; source: string; display: boolean; shown?: string }) {
	const { engine, failed } = typesetter.use()
	useEffect(watchSelectionSource, [])
	const measured = useCallback(
		(node: HTMLSpanElement | null) => (node && display ? watchHeight(node, tex) : undefined),
		[tex, display],
	)
	if (!engine) {
		if (failed) return <Source source={source} display={display} shown={shown} />
		return (
			<span
				className="math-pending"
				data-display={display || undefined}
				data-math-source={source}
				style={formulaRoom(tex, display)}
			>
				<span aria-hidden="true">{tex}</span>
			</span>
		)
	}
	const result = engine.typeset(tex, display)
	if (!result || 'error' in result)
		return <Source source={source} display={display} reason={result?.error} shown={shown} />
	// A formula drawn again, as when its reply's blocks are made anew, is not laid out in its first
	// frame: it holds the height it had, so the words under it do not move and move back.
	const kept = drawnHeights.get(tex)
	return (
		<span
			ref={measured}
			className={display ? 'math-display' : 'math-inline'}
			role="math"
			// A wide formula on its own scrolls, so the keyboard can reach it.
			tabIndex={display ? 0 : undefined}
			dir="ltr"
			data-math-source={source}
			style={
				display
					? { containIntrinsicBlockSize: `auto ${kept ? `${kept}px` : displayHeight(tex)}` }
					: undefined
			}
			// Its letters are laid out as a picture of the formula, not as words to search.
			data-find-skip=""
			// biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX's own markup, with `trust` off.
			dangerouslySetInnerHTML={{ __html: result.html }}
		/>
	)
}
