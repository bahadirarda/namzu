/**
 * The words of a Markdown text, with the marks taken away, as one line. Used where a reply is shown
 * outside the transcript (a system notification) and cannot draw Markdown.
 *
 * Handled: fenced and inline code (the code stays, the fences go), emphasis and strike marks,
 * headings, quotes, list markers (bullets, numbers, task boxes) at the start of every line, links
 * and images (the label stays, the address goes), table rules and cell bars, horizontal rules and
 * HTML tags. Line breaks and runs of spaces become one space.
 */
export function plainText(markdown: string): string {
	const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
	const kept: string[] = []
	for (const raw of lines) {
		let line = raw
		// Fence lines carry no words.
		if (/^\s*(?:```|~~~)/.test(line)) continue
		// Horizontal rules and table separator rows carry no words.
		if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) continue
		if (/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line) && line.includes('|'))
			continue
		line = line
			.replace(/^\s*(?:>\s*)+/, '')
			.replace(/^\s*#{1,6}\s+/, '')
			.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '')
		if (/^\s*\|.*\|\s*$/.test(line))
			line = line
				.replace(/^\s*\|/, '')
				.replace(/\|\s*$/, '')
				.replace(/\|/g, ' ')
		kept.push(line)
	}
	return kept
		.join(' ')
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/<\/?[a-zA-Z][^>]*>/g, '')
		.replace(/`+([^`]*)`+/g, '$1')
		.replace(/(\*\*|__)(.+?)\1/g, '$2')
		.replace(/(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1')
		.replace(/(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1')
		.replace(/~~(.+?)~~/g, '$1')
		.replace(/\*\*|__/g, '')
		.replace(/\s+/g, ' ')
		.trim()
}
