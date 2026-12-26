/** What the first bytes of a picture say it is, asked by the host and by the Files pane. */
import type { LinkPreviewImageKind } from './link-preview-protocol.js'

function startsWith(bytes: Uint8Array, offset: number, text: number[]): boolean {
	return text.every((value, index) => bytes[offset + index] === value)
}

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0))

export function sniffImage(bytes: Uint8Array, kind: LinkPreviewImageKind): string | undefined {
	if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
	if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
	if (startsWith(bytes, 0, ascii('GIF87a')) || startsWith(bytes, 0, ascii('GIF89a')))
		return 'image/gif'
	if (startsWith(bytes, 0, ascii('RIFF')) && startsWith(bytes, 8, ascii('WEBP')))
		return 'image/webp'
	if (startsWith(bytes, 4, ascii('ftypavif')) || startsWith(bytes, 4, ascii('ftypavis')))
		return 'image/avif'
	if (kind === 'icon' && startsWith(bytes, 0, [0, 0, 1, 0])) return 'image/x-icon'
	return undefined
}
