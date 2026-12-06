import { useEffect, useSyncExternalStore } from 'react'
import { FolderIcon, ImageIcon, PaperclipIcon } from './icons.js'
import { installWindowDrop, windowDrop } from './window-drop.js'
import './window-drop.css'

/** The whole window while files are over it: content blurred and dimmed, a frame, and a pill at the pointer. */
export function WindowDropOverlay() {
	const state = useSyncExternalStore(windowDrop.subscribe, windowDrop.snapshot)
	useEffect(() => installWindowDrop(), [])
	return (
		<>
			{state.active && (
				<div className="window-drop" data-window-drop aria-hidden="true">
					<div className="window-drop-frame" />
					<div
						className="window-drop-pill"
						style={{
							left: Math.min(Math.max(state.x + 16, 8), Math.max(8, window.innerWidth - 240)),
							top: Math.min(Math.max(state.y + 16, 8), Math.max(8, window.innerHeight - 48)),
						}}
					>
						<ImageIcon />
						<PaperclipIcon />
						<FolderIcon />
						<span>{state.message}</span>
					</div>
				</div>
			)}
			{state.refusal && (
				<output className="window-drop-refusal" data-window-drop-refusal>
					{state.refusal}
				</output>
			)}
		</>
	)
}
