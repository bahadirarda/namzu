export const COPY_CODE_PROPERTY = 'data-namzu-copy-code'
/** Set on a fence whose closing line has not come. */
export const OPEN_FENCE_PROPERTY = 'data-namzu-fence-open'

/** Fences whose content is drawn rather than shown, once the whole of it is there. */
const DRAWN_LANGUAGES = new Set(['math', 'mermaid'])

function fenceIsOpen(written: string): boolean {
	const fence = /^(`{3,}|~{3,})/.exec(written)?.[1]
	if (!fence) return false
	const lines = written.trimEnd().split('\n')
	const last = /^[ \t>]*(`{3,}|~{3,})[ \t\r]*$/.exec(lines[lines.length - 1] ?? '')?.[1]
	return lines.length < 2 || !last?.startsWith(fence)
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === 'object'
		? (value as Record<string, unknown>)
		: undefined
}

/** Preserve the established Markdown parser's code value before HAST appends LF. */
export function remarkCodeCopy({ source }: { source: string }) {
	return (tree: unknown): void => {
		const remaining: unknown[] = [tree]
		while (remaining.length) {
			const node = record(remaining.pop())
			if (!node) continue
			if (Array.isArray(node.children)) for (const child of node.children) remaining.push(child)
			if (node.type !== 'code' || typeof node.value !== 'string') continue
			const position = record(node.position)
			const start = record(position?.start)?.offset
			const end = record(position?.end)?.offset
			if (
				typeof start !== 'number' ||
				typeof end !== 'number' ||
				!Number.isInteger(start) ||
				!Number.isInteger(end) ||
				start < 0 ||
				end < start ||
				end > source.length
			)
				continue
			const data = record(node.data) ?? {}
			const properties = record(data.hProperties) ?? {}
			const written = source.slice(start, end)
			// An indented block has no closing line: it may grow while nothing follows it.
			const indented = /^(?: {4}|\t)/.test(written)
			const open = fenceIsOpen(written) || (indented && !source.slice(end).trim())
			node.data = {
				...data,
				hProperties: {
					...properties,
					[COPY_CODE_PROPERTY]: node.value,
					...(open ? { [OPEN_FENCE_PROPERTY]: 'true' } : {}),
				},
			}
		}
	}
}

/** The `code` element of a `pre`, as the parser left it. */
function codeProperties(node: unknown): Record<string, unknown> | undefined {
	const children = record(node)?.children
	if (!Array.isArray(children)) return undefined
	const code = children
		.map(record)
		.find((child) => child?.type === 'element' && child.tagName === 'code')
	return record(code?.properties)
}

/** Whether a block's closing line has not come. */
export function codeFenceOpen(node: unknown): boolean {
	return !!codeProperties(node)?.[OPEN_FENCE_PROPERTY]
}

/** Internal processor metadata only; the code component removes it from DOM props. */
export function markdownCodeCopy(
	node: unknown,
): { text: string; language: string; open?: true } | undefined {
	const properties = codeProperties(node)
	const text = properties?.[COPY_CODE_PROPERTY]
	if (typeof text !== 'string') return undefined
	const classes = properties?.className
	const language =
		(Array.isArray(classes) ? classes : typeof classes === 'string' ? classes.split(/\s+/) : [])
			.find((name): name is string => typeof name === 'string' && name.startsWith('language-'))
			?.slice(9, 73) ?? ''
	// Only a drawn block needs to know here that more of it is coming.
	return properties?.[OPEN_FENCE_PROPERTY] && DRAWN_LANGUAGES.has(language)
		? { text, language, open: true }
		: { text, language }
}
