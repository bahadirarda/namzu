import { useEffect, useSyncExternalStore } from 'react'
import { FolderIcon, ImageIcon, PaperclipIcon } from './icons.js'
import { installWindowDrop, windowDrop } from './window-drop.js'
import './window-drop.css'

/**
 * While files are over the window: the conversation area is blurred and framed, and its middle says
 * what a drop does ("Drop to attach") or why it will not be taken. Without a conversation there is
 * nothing to blur; the same words sit in the middle of the window.
 */
export function WindowDropOverlay() {
	const state = useSyncExternalStore(windowDrop.subscribe, windowDrop.snapshot)
	useEffect(() => installWindowDrop(), [])
	return (
		<>
			{state.active && (
				<div
					className="window-drop"
					data-window-drop
					data-scoped={state.area ? '' : undefined}
					data-refusing={state.refusing ? '' : undefined}
					style={
						state.area
							? {
									left: state.area.left,
									top: state.area.top,
									width: state.area.width,
									height: state.area.height,
								}
							: undefined
					}
				>
					{state.area && <div className="window-drop-frame" />}
					<output className="window-drop-label">
						<span className="window-drop-icons" aria-hidden="true">
							<ImageIcon />
							<PaperclipIcon />
							<FolderIcon />
						</span>
						<span className="window-drop-text">{state.message}</span>
					</output>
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
