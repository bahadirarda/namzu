/** The files named in a conversation, newest first and each once: what `ctrl+x t` lists. */

import type { FileLink, LinkSpan } from '../links.js'
import type { TranscriptMessage } from '../types.js'

export function namedFiles(
	messages: readonly TranscriptMessage[],
	find: (text: string) => readonly LinkSpan[],
): readonly FileLink[] {
	const files = new Map<string, FileLink>()
	const seen = new Set<string>()
	for (const { content } of [...messages].reverse()) {
		for (const line of content.split('\n').reverse()) {
			// A conversation says the same line often; it names the same files every time.
			if (seen.has(line)) continue
			seen.add(line)
			for (const { link } of find(line)) {
				if (link.kind !== 'path' || files.has(link.target)) continue
				files.set(link.target, { kind: 'path', target: link.target, written: link.written })
			}
		}
	}
	return [...files.values()]
}
