import type { ToolResult } from '../../types/tool/index.js'
import { inspectImageBytes } from './view-image.js'

/** The most a command's whole output may be for it to be read as a picture. */
export const DATA_IMAGE_MAX_CHARS = 20 * 1024 * 1024

const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp);base64,([A-Za-z0-9+/\s]+={0,2})$/u

function humanSize(bytes: number): string {
	return bytes >= 1024 * 1024
		? `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
		: `${Math.max(1, Math.round(bytes / 1024))} KiB`
}

/**
 * A command whose whole output is one `data:image/...;base64,...` block gave
 * the model a picture, not text: the pixels go back as an image, the way a
 * read of an image file does, and a provider that takes no images in tool
 * results is told the size and type in a short note. Undefined for any other
 * output (anything around the block, another type, over 20 MiB), which stays
 * text.
 */
export async function dataImageResult(
	output: string,
	signal: AbortSignal | undefined,
): Promise<ToolResult | undefined> {
	if (output.length > DATA_IMAGE_MAX_CHARS || !output.trimStart().startsWith('data:image/')) {
		return undefined
	}
	const match = DATA_IMAGE.exec(output.trim())
	if (!match) return undefined
	const bytes = Buffer.from((match[2] as string).replace(/\s+/gu, ''), 'base64')
	if (bytes.length === 0) return undefined
	const type = `image/${match[1] === 'jpg' ? 'jpeg' : match[1]}`
	const label = `Command output: ${type}, ${humanSize(bytes.length)}`
	try {
		const shown = await inspectImageBytes(
			{ path: 'command output', bytes, sandboxed: false },
			signal ?? new AbortController().signal,
		)
		const image = Array.isArray(shown.content)
			? shown.content.find((block) => block.type === 'image')
			: undefined
		if (!image) return undefined
		// The picture's own type (read from its bytes) wins over the label the
		// command printed; its resize note stays so coordinates can be mapped back.
		const shownType = (image as { mediaType?: string }).mediaType ?? type
		const detail = Array.isArray(shown.content)
			? shown.content.find((block) => block.type === 'text')
			: undefined
		const note = `Command output: ${shownType}, ${humanSize(bytes.length)} (an image, shown as a picture).`
		return {
			success: true,
			output: note,
			content: [
				{
					type: 'text',
					text: detail && 'text' in detail ? `${note}\n${detail.text}` : note,
				},
				image,
			],
			data: { exitCode: 0, image: true, mediaType: shownType, bytes: bytes.length },
		}
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error)
		const note = `${label}: the command printed an image that cannot be shown. ${reason}`
		return { success: true, output: note, data: { exitCode: 0, image: false, mediaType: type } }
	}
}
