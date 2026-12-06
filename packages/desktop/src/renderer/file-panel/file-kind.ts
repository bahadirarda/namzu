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
