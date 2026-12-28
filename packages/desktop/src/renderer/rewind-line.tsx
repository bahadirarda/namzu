import { createContext, useContext } from 'react'
import type { RewindEntry } from '../shared/projection.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'

/** What the button on a rewind's line does; absent where a conversation is only read. */
export interface RewindControls {
	/** Why the button cannot be pressed now. */
	reason?: string
	/** The rewind being undone or redone. */
	busy?: string
	/** Undoes or redoes a rewind that was sent. */
	onSwitch: (rewind: { rewindId: string; restoresSeq: number }) => void
	/** Takes back a rewind that was not sent. */
	onCancel: () => void
	/** Files were restored along with the rewind that waits to be sent. */
	filesRestored?: boolean
}

export const RewindControlsContext = createContext<RewindControls | null>(null)

const lines = {
	pending: {
		words: 'Rewinds here when you send. Your files stay as they are.',
		button: 'Undo rewind',
		tip: 'Brings back the messages this rewind takes out.',
	},
	back: {
		words: 'Rewound here',
		button: 'Undo rewind',
		tip: 'Swaps the messages from here on for the ones this rewind took out. Redo rewind swaps them back. Your files stay as they are.',
	},
	forward: {
		words: 'Rewind undone',
		button: 'Redo rewind',
		tip: 'Swaps the messages from here on for the ones sent after this rewind. Undo rewind swaps them back. Your files stay as they are.',
	},
} as const

/** A waiting rewind that restored files with it. */
const restored = {
	words: 'Rewinds here when you send.',
	button: 'Undo rewind',
	tip: 'Brings back the messages this rewind takes out. The restored files stay restored.',
} as const

/** The time said beside a line, where several rewinds stand at one place. */
export function rewindTime(at: number): string {
	return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

export function RewindLine({
	entry,
	entryKey,
	timed,
}: {
	entry: RewindEntry
	entryKey: string
	/** Another rewind's line stands beside this one. */
	timed?: boolean
}) {
	const controls = useContext(RewindControlsContext)
	const line = entry.state === 'pending' && controls?.filesRestored ? restored : lines[entry.state]
	const { rewindId, restoresSeq } = entry
	// A rewind just sent has no name until its turn has ended.
	const reason =
		controls?.reason ??
		(entry.state !== 'pending' && (rewindId === undefined || restoresSeq === undefined)
			? 'Wait for the reply to finish.'
			: undefined)
	const busy = controls?.busy !== undefined && controls.busy === rewindId
	return (
		<div
			className="transcript-rewind"
			data-rewind={entry.state}
			data-transcript-entry-key={entryKey}
		>
			<p>
				{line.words}
				{timed && entry.at !== undefined ? ` · ${rewindTime(entry.at)}` : ''}
			</p>
			{controls && (
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								type="button"
								size="xs"
								variant="ghost-muted"
								aria-disabled={reason || busy ? true : undefined}
								aria-busy={busy || undefined}
								onClick={() => {
									if (reason || busy) return
									if (entry.state === 'pending') controls.onCancel()
									else if (rewindId !== undefined && restoresSeq !== undefined)
										controls.onSwitch({ rewindId, restoresSeq })
								}}
							/>
						}
					>
						{line.button}
					</TooltipTrigger>
					<TooltipPopup>{reason ?? line.tip}</TooltipPopup>
				</Tooltip>
			)}
		</div>
	)
}
