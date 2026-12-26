import { modelShellText } from './shell-model-text.js'

/** How much of a terminal's output the model is given at once, in tokens of about four bytes. */
export const DEFAULT_TERMINAL_OUTPUT_TOKENS = 10_000

const BYTES_PER_TOKEN = 4

function continues(byte: number | undefined): boolean {
	return byte !== undefined && (byte & 0xc0) === 0x80
}

/**
 * A terminal's output as the model reads it: redrawn lines and escape
 * sequences reduced as for any command, and, past `maxTokens`, the middle cut
 * out so the start and the end are both kept, with the size of the whole said
 * first. A cut never falls inside one character.
 */
export function terminalModelText(
	raw: string,
	maxTokens: number = DEFAULT_TERMINAL_OUTPUT_TOKENS,
): string {
	const text = modelShellText(raw)
	const bytes = Buffer.from(text)
	const budget = maxTokens * BYTES_PER_TOKEN
	if (bytes.length <= budget) return text
	let headEnd = Math.ceil(budget / 2)
	while (headEnd > 0 && continues(bytes[headEnd])) headEnd--
	let tailStart = bytes.length - Math.floor(budget / 2)
	while (tailStart < bytes.length && continues(bytes[tailStart])) tailStart++
	const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
	const tokens = (count: number): number => Math.ceil(count / BYTES_PER_TOKEN)
	const head = bytes.subarray(0, headEnd).toString('utf8')
	const tail = bytes.subarray(tailStart).toString('utf8')
	return `[Output cut in the middle: about ${tokens(bytes.length)} tokens and ${lines} lines in all]\n\n${head}\n[... about ${tokens(tailStart - headEnd)} tokens cut ...]\n${tail}`
}
