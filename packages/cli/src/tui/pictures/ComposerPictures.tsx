/**
 * Small previews of the pictures attached to the draft, side by side above the
 * message box. The chip in the text stays what names each one; this is only the
 * look of it, and it goes when the chip does.
 */

import { createHash } from 'node:crypto'
import type { MessageAttachment } from '@namzu/sdk'
import { Box, Text, useStdout } from 'ink'
import { useEffect } from 'react'

import { theme } from '../theme.js'
import { idColor, placeholderLine } from './kitty.js'
import { type PictureSource, sourceFrom } from './source.js'
import { usePictures } from './use-pictures.js'

/** Six columns by three rows is square where a cell is 8 by 16. */
export const TILE_COLUMNS = 6
export const TILE_ROWS = 3
const GAP = 1

const sources = new WeakMap<MessageAttachment, PictureSource | null>()

/** The picture in an attachment whose bytes are in the draft. */
export function attachmentPicture(attachment: MessageAttachment): PictureSource | undefined {
	if (attachment.type === 'stored' || attachment.type === 'document') return undefined
	let source = sources.get(attachment)
	if (source === undefined) {
		const bytes = Buffer.from(attachment.data, 'base64')
		const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
		source = sourceFrom(digest, bytes, () => bytes) ?? null
		sources.set(attachment, source)
	}
	return source ?? undefined
}

/** How many tiles fit in `columns`, leaving room to say how many do not. */
export function visibleTiles(columns: number, count: number): { shown: number; more: number } {
	const all = Math.floor((columns + GAP) / (TILE_COLUMNS + GAP))
	if (count <= all) return { shown: count, more: 0 }
	const room = columns - (1 + String(count).length)
	const shown = Math.max(0, Math.floor(room / (TILE_COLUMNS + GAP)))
	return { shown, more: count - shown }
}

export function ComposerPictures({
	attachments,
	columns,
}: {
	/** The draft's attachments, in the order their chips stand in the text. */
	readonly attachments: readonly MessageAttachment[]
	readonly columns: number
}) {
	const { stdout } = useStdout()
	const store = usePictures(true, stdout)
	const pictures = attachments.flatMap((attachment) => {
		const source = attachmentPicture(attachment)
		return source ? [{ source, cols: TILE_COLUMNS, rows: TILE_ROWS }] : []
	})
	const { shown, more } = visibleTiles(columns, pictures.length)
	const tiles = pictures.slice(0, shown)
	useEffect(() => store?.showOnly(tiles))
	if (!store || pictures.length === 0) return null
	return (
		<Box flexDirection="row" columnGap={GAP} marginBottom={1}>
			{tiles.map((tile, index) => (
				<Box key={`${tile.source.key}:${index}`} flexDirection="column" width={TILE_COLUMNS}>
					{Array.from({ length: tile.rows }, (_, line) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a row of a box is its number.
						<Text key={line} color={idColor(store.idOf(tile))}>
							{placeholderLine(line, tile.cols)}
						</Text>
					))}
				</Box>
			))}
			{more > 0 ? <Text color={theme.text.muted}>+{more}</Text> : null}
		</Box>
	)
}
