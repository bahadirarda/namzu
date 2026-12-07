/** What a file is, told from its name alone, so every list can draw the same mark for it. */
export type FileKind =
	| 'web'
	| 'table'
	| 'slides'
	| 'text'
	| 'document'
	| 'json'
	| 'image'
	| 'code'
	| 'archive'
	| 'audio'
	| 'video'
	| 'other'

const KINDS: readonly [FileKind, RegExp][] = [
	['web', /^(html?|xhtml)$/],
	['table', /^(csv|tsv|xlsx?|ods)$/],
	['slides', /^(pptx?|odp|key)$/],
	['text', /^(md|mdx|markdown|txt|rst|log)$/],
	['document', /^(pdf|docx?|odt|rtf)$/],
	['json', /^(json|jsonc|json5|jsonl|ndjson)$/],
	['image', /^(png|jpe?g|gif|webp|svg|avif|bmp|ico|heic)$/],
	['archive', /^(zip|tar|gz|tgz|bz2|xz|7z|rar|zst)$/],
	['audio', /^(mp3|wav|flac|ogg|m4a|aac|opus)$/],
	['video', /^(mp4|mov|avi|mkv|webm|m4v)$/],
	[
		'code',
		/^(ts|tsx|js|jsx|mjs|cjs|css|scss|py|rs|go|java|kt|swift|rb|php|c|cc|cpp|h|hpp|cs|sql|sh|ps1|bat|yml|yaml|toml|xml|vue|svelte)$/,
	],
]

export function fileKind(path: string): FileKind {
	const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
	const dot = name.lastIndexOf('.')
	if (dot < 0) return 'other'
	const extension = name.slice(dot + 1).toLowerCase()
	for (const [kind, pattern] of KINDS) if (pattern.test(extension)) return kind
	return 'other'
}

/** The common office formats, which wear their own colour and name so a PDF is not mistaken for a Word file. */
export type FileFormat = 'pdf' | 'word' | 'excel' | 'powerpoint' | 'csv'

const FORMATS: readonly [FileFormat, RegExp][] = [
	['pdf', /^pdf$/],
	['word', /^(docx?|odt|rtf)$/],
	['excel', /^(xlsx?|ods)$/],
	['powerpoint', /^(pptx?|odp|key)$/],
	['csv', /^(csv|tsv)$/],
]

function extensionOf(path: string): string {
	const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
	const dot = name.lastIndexOf('.')
	return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export function fileFormat(path: string): FileFormat | undefined {
	const extension = extensionOf(path)
	return FORMATS.find(([, pattern]) => pattern.test(extension))?.[0]
}

/**
 * The format as the person reads it, so the type is not carried by colour alone: `PDF`, `DOCX`, `XLSX`.
 * A known family of file without a format of its own reads as its extension in capitals.
 */
export function fileFormatLabel(path: string): string | undefined {
	const extension = extensionOf(path)
	if (!extension || extension.length > 5) return undefined
	if (fileFormat(path) || fileKind(path) !== 'other') return extension.toUpperCase()
	return undefined
}

/**
 * A long name cut for a narrow place keeps its ending: the extension is what tells files apart.
 * Returns the part that may shrink and the part that stays whole.
 */
export function splitFileName(name: string): { stem: string; ending: string } {
	const dot = name.lastIndexOf('.')
	if (dot <= 0 || name.length - dot > 8) return { stem: name, ending: '' }
	return { stem: name.slice(0, dot), ending: name.slice(dot) }
}
