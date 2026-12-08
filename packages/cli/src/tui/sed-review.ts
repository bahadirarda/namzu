import { type AcpSedEditPreview, sedEditPreview } from '@namzu/sdk'

/** Control characters spelled out, so a line of a file cannot move the cursor or fake a row. */
function plain(text: string): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the characters being spelled out
	return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, (ch) => {
		return `\\u{${ch.charCodeAt(0).toString(16).padStart(4, '0')}}`
	})
}

/**
 * The rows of a `sed -i` preview, as review lines: a heading, then per file a
 * count and the changed lines as `- n: before` / `+ n: after`.
 */
export function sedPreviewLines(preview: AcpSedEditPreview): string[] {
	const lines = ['Preview of the changes, worked out from the files as they are now:']
	for (const file of preview.files) {
		lines.push(
			file.changedLines === 0
				? `${plain(file.path)} · no line matches`
				: `${plain(file.path)} · ${file.changedLines} line${file.changedLines === 1 ? '' : 's'} change${file.changedLines === 1 ? 's' : ''}`,
		)
		for (const row of file.rows) {
			lines.push(`${row.kind === 'add' ? '+' : '-'} ${row.line}: ${plain(row.text)}`)
		}
		if (file.moreLines) {
			lines.push(`… ${file.moreLines} more changed line${file.moreLines === 1 ? '' : 's'}`)
		}
	}
	if (preview.backupSuffix) {
		lines.push(`Each file is also kept as a copy named with ${plain(preview.backupSuffix)} added.`)
	}
	return lines
}

/** The preview lines for a command, or none when it is not a `sed -i` that can be shown. */
export function sedReviewLines(
	command: string,
	readText: ((path: string) => string | undefined) | undefined,
): string[] {
	if (!readText) return []
	try {
		const preview = sedEditPreview(command, (file) => readText(file))
		return preview ? sedPreviewLines(preview) : []
	} catch {
		return []
	}
}
