import type { CitationMark } from './citation-model.js'

/**
 * Where a reply's pills go in its drawn Markdown: at the end of the paragraph, heading or table row
 * the cited passage is in. The reply is drawn in blocks, so each block is handed its own marks as
 * one string, which stays equal while nothing about them changes.
 */

/** `12:1,3;40:2`: at offset 12 of the block the sources 1 and 3, at offset 40 the source 2. */
function written(marks: readonly CitationMark[]): string {
	return marks.map((mark) => `${mark.at}:${mark.numbers.join(',')}`).join(';')
}

function read(value: string): CitationMark[] {
	return value.split(';').map((part) => {
		const [at = '', numbers = ''] = part.split(':')
		return { at: Number(at), numbers: numbers.split(',').map(Number) }
	})
}

/**
 * Each block's marks, by the block's index. A passage past the end of the text (a clipped reply)
 * gets no pill; its source is still in the list under the reply.
 */
export function marksByBlock(
	text: string,
	blocks: readonly { start: number }[],
	marks: readonly CitationMark[] | undefined,
): (string | undefined)[] {
	const each: CitationMark[][] = blocks.map(() => [])
	for (const mark of marks ?? []) {
		// The passage begins at its first word, not in the space or the line break before it.
		let at = mark.at
		while (at < text.length && /\s/.test(text[at] ?? '')) at++
		if (at >= text.length) continue
		let index = 0
		while (index + 1 < blocks.length && (blocks[index + 1]?.start ?? 0) <= at) index++
		each[index]?.push({ at: at - (blocks[index]?.start ?? 0), numbers: mark.numbers })
	}
	return each.map((own) => (own.length ? written(own) : undefined))
}

interface Node {
	type: string
	children?: Node[]
	position?: { end: { offset?: number } }
	value?: string
	data?: { hName: string; hProperties: Record<string, string> }
}

/** The element the pills are drawn by. */
export const CITATION_MARK_ELEMENT = 'namzu-citation'

/** Adds one element per place, holding the numbers of every source marked in it. */
export function remarkCitationMarks({ marks }: { marks: string }) {
	return (tree: Node) => {
		const places: { into: Node; end: number }[] = []
		const find = (node: Node) => {
			const end = node.position?.end.offset
			if (end !== undefined && (node.type === 'paragraph' || node.type === 'heading')) {
				places.push({ into: node, end })
				return
			}
			// A table row takes its pills in its last cell.
			const cell = node.type === 'tableRow' ? node.children?.at(-1) : undefined
			if (cell && end !== undefined) {
				places.push({ into: cell, end })
				return
			}
			for (const child of node.children ?? []) find(child)
		}
		find(tree)
		const taken = new Map<Node, Set<number>>()
		for (const mark of read(marks)) {
			const place = places.find((one) => one.end > mark.at) ?? places.at(-1)
			if (!place) continue
			const numbers = taken.get(place.into) ?? new Set<number>()
			for (const number of mark.numbers) numbers.add(number)
			taken.set(place.into, numbers)
		}
		for (const [into, numbers] of taken)
			into.children?.push(
				// A space of the text's own, so a pill that wraps to the next line starts at its edge.
				{ type: 'text', value: ' ' },
				{
					type: 'citationMark',
					data: {
						hName: CITATION_MARK_ELEMENT,
						hProperties: { dataSources: [...numbers].join(',') },
					},
					children: [],
				},
			)
	}
}
