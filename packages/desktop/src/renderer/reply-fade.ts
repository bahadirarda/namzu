/**
 * The soft edge of a reply that is being written: each run of new characters fades in where it
 * stands. The runs are spans added to the parsed tree of the block that is still growing, so the
 * words, their order and everything copied from them are the same as without them; once the runs
 * are full the block is drawn again without the spans. Code is never wrapped: its text is read by
 * the copy button and the highlighter.
 */
import { type Run, wholeCharacter } from './reply-pace.js'

interface ElementNode {
	type: string
	tagName?: string
	value?: string
	properties?: Record<string, unknown>
	children?: ElementNode[]
	position?: { start?: { offset?: number }; end?: { offset?: number } }
}

/** Text in these is left whole. */
const WHOLE = new Set(['code', 'pre', 'svg', 'math'])
/** A span is no child of these, and what stands between their parts is only white space. */
const NO_SPAN = new Set(['table', 'thead', 'tbody', 'tr', 'ul', 'ol'])

/**
 * The runs that fall in the block of `length` characters starting at `start`, as one string in the
 * block's own offsets: a block whose string is unchanged is not parsed again.
 */
export function blockFade(runs: readonly Run[], start: number, length: number): string | undefined {
	let fade = ''
	for (const run of runs) {
		const from = Math.max(0, run.from - start)
		const to = Math.min(length, run.to - start)
		if (to > from) fade += `${from}:${to}:${run.at},`
	}
	return fade || undefined
}

function parseFade(fade: string): Run[] {
	return fade
		.split(',')
		.filter(Boolean)
		.map((entry) => {
			const [from, to, at] = entry.split(':').map(Number) as [number, number, number]
			return { from, to, at }
		})
}

/** `text` cut where the runs begin and end; a piece inside a run is wrapped in a span of it. */
function wrap(node: ElementNode, runs: readonly Run[]): ElementNode[] {
	const value = node.value ?? ''
	const offset = node.position?.start?.offset
	if (offset === undefined || !value) return [node]
	const pieces: ElementNode[] = []
	let done = 0
	for (const run of runs) {
		// The offsets are the source's, which an entity or an escape makes longer than the words: a
		// piece never ends inside a character.
		const from = Math.max(done, wholeCharacter(value, Math.min(value.length, run.from - offset)))
		const to = wholeCharacter(value, Math.min(value.length, run.to - offset))
		if (to <= from) continue
		if (from > done) pieces.push({ type: 'text', value: value.slice(done, from) })
		pieces.push({
			type: 'element',
			tagName: 'span',
			properties: { dataRunAt: run.at },
			children: [{ type: 'text', value: value.slice(from, to) }],
		})
		done = to
	}
	if (!done) return [node]
	if (done < value.length) pieces.push({ type: 'text', value: value.slice(done) })
	return pieces
}

export function rehypeRunFade(options: { fade: string }) {
	const runs = parseFade(options.fade)
	return (tree: unknown): void => {
		const remaining = [tree as ElementNode]
		for (let node = remaining.pop(); node; node = remaining.pop()) {
			if (!node.children) continue
			const spans = !NO_SPAN.has(node.tagName ?? '')
			node.children = node.children.flatMap((child) => {
				if (child.type === 'text') return spans ? wrap(child, runs) : [child]
				if (child.type === 'element' && !WHOLE.has(child.tagName ?? '')) remaining.push(child)
				return [child]
			})
		}
	}
}
