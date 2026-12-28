/** The longest file body a host is handed to give back whole, in characters. */
export const WRITTEN_CONTENT_MAX_CHARS = 64 * 1024

/**
 * The whole content a `write` call asked to put in its file, for a host that offers it again. A
 * longer one is not cut: it is left out, so what is handed over is never a part.
 */
export function writtenContent(toolName: string, input: unknown): string | undefined {
	if (toolName !== 'write' || typeof input !== 'object' || input === null) return undefined
	const { content, newStr } = input as { content?: unknown; newStr?: unknown }
	const text = content ?? newStr
	return typeof text === 'string' && text && text.length <= WRITTEN_CONTENT_MAX_CHARS
		? text
		: undefined
}
