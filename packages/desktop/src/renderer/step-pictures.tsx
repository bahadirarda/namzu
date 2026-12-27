import { useContext } from 'react'
import type { ThreadState, TimelineEntry } from '../shared/projection.js'
import { ActivityActionsContext } from './activity-actions.js'
import {
	ComputerFrameThumb,
	type PictureTrigger,
	ToolImageAttachment,
} from './computer-frame-thumb.js'
import './step-pictures.css'

/** The most pictures a shut line draws; a narrow window draws one. */
const WIDE = 3
const NARROW = 1

/** The pictures the steps of a shut group hold, in the order they were made. */
function picturesOf(thread: ThreadState, entries: readonly TimelineEntry[], sessionId?: string) {
	const readImage = typeof window === 'undefined' ? undefined : window.namzu?.readToolImage
	return entries.flatMap((entry) => {
		if (entry.kind !== 'tool') return []
		const tool = thread.tools[entry.id]
		if (!tool) return []
		const frame = thread.computerFrames?.find((item) => item.toolCallId === tool.toolCallId)
		if (frame)
			return [
				{
					key: entry.id,
					draw: (trigger?: PictureTrigger) => (
						<ComputerFrameThumb frame={frame} trigger={trigger} />
					),
				},
			]
		if (!sessionId || !readImage || !Array.isArray(tool.attachments)) return []
		return tool.attachments.slice(0, 4).map(({ index }) => ({
			key: `${entry.id}:${index}`,
			draw: (trigger?: PictureTrigger) => (
				<ToolImageAttachment
					read={() => readImage(sessionId, tool.toolCallId, index)}
					trigger={trigger}
				/>
			),
		}))
	})
}

/**
 * Small pictures under a shut line of work: the last few its steps made, and how many came before
 * them. Gone when the line is open, where each step draws its own.
 */
export function StepPictures({
	thread,
	entries,
}: {
	thread: ThreadState
	entries: readonly TimelineEntry[]
}) {
	const sessionId = useContext(ActivityActionsContext)?.sessionId
	const pictures = picturesOf(thread, entries, sessionId)
	if (!pictures.length) return null
	const shown = pictures.slice(-WIDE)
	// The count stands before the pictures it follows, and opens the newest of those not drawn.
	const more = (drawn: number, className: string) => {
		const hidden = pictures.length - drawn
		const last = hidden > 0 ? pictures[hidden - 1] : undefined
		return last ? (
			<span key={`${className}:${last.key}`} className={className}>
				{last.draw({
					className: 'step-pictures-more',
					text: `+${hidden}`,
					label: `${hidden} earlier ${hidden === 1 ? 'picture' : 'pictures'}. Open the latest of them.`,
				})}
			</span>
		) : null
	}
	return (
		<div className="step-pictures" data-step-pictures>
			{more(WIDE, 'step-pictures-wide')}
			{more(NARROW, 'step-pictures-narrow')}
			{shown.map((picture, index) => (
				<span
					key={picture.key}
					className={index < shown.length - NARROW ? 'step-pictures-wide' : undefined}
				>
					{picture.draw()}
				</span>
			))}
		</div>
	)
}
