/**
 * A file or folder of the conversation's own folders, named in the message by its path instead of
 * attached as a copy. The draft is the prompt, so this is both what is stored and what the model
 * reads; the box draws it as a chip.
 */
export type LiveKind = 'file' | 'folder'

export const LIVE_HEADINGS: Record<LiveKind, string> = {
	file: "File in this conversation's folders",
	folder: "Folder in this conversation's folders",
}

export function formatLiveFile(kind: LiveKind, path: string): string {
	return `${LIVE_HEADINGS[kind]}\n${path}`
}

const LIVE_BLOCK = /(?:^|\n\n)(File|Folder) in this conversation's folders\n([^\n]+)(?=\n\n|$)/g

/** Every file and folder a message names this way. */
export function liveFilesIn(prompt: string): { kind: LiveKind; path: string }[] {
	return [...prompt.matchAll(LIVE_BLOCK)].map((match) => ({
		kind: match[1] === 'Folder' ? 'folder' : 'file',
		path: match[2] ?? '',
	}))
}

/**
 * The message with each named path that `move` answers for written as that answer, and where a
 * place in the message as it was is now.
 */
export function withMovedFiles(
	prompt: string,
	move: (path: string) => string | undefined,
): { text: string; offset: (at: number) => number } {
	const moves: { end: number; by: number }[] = []
	const text = prompt.replace(LIVE_BLOCK, (block, _kind, path: string, start: number) => {
		const moved = move(path)
		if (moved === undefined) return block
		moves.push({ end: start + block.length, by: moved.length - path.length })
		return `${block.slice(0, block.length - path.length)}${moved}`
	})
	return {
		text,
		offset: (at) => moves.reduce((place, item) => (item.end <= at ? place + item.by : place), at),
	}
}

/** The message with each named path as its last part only, for a place that shows one short line. */
export function withShortFileNames(prompt: string): string {
	return prompt.replace(LIVE_BLOCK, (_, _kind, path: string) => {
		const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
		return ` ${name}`
	})
}
