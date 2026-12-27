import { Dialog } from '@base-ui/react/dialog'
import type { RefObject } from 'react'
import { XIcon } from './icons.js'
import { MarkdownContent } from './message.js'
import './command-palette.css'
import './whats-new-dialog.css'

// Written in by the build from package.json and CHANGELOG.md.
declare const __NAMZU_VERSION__: string | undefined
declare const __NAMZU_RELEASE_NOTES__: string | undefined

export const INSTALLED_VERSION = typeof __NAMZU_VERSION__ === 'string' ? __NAMZU_VERSION__ : ''
export const INSTALLED_NOTES =
	typeof __NAMZU_RELEASE_NOTES__ === 'string' ? __NAMZU_RELEASE_NOTES__ : ''

/** The notes of the installed version. Opened from the Help menu only. */
export function WhatsNewDialog({
	open,
	onOpenChange,
	version = INSTALLED_VERSION,
	notes = INSTALLED_NOTES,
	fallbackFocusRef,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
	version?: string
	notes?: string
	fallbackFocusRef?: RefObject<HTMLElement | null>
}) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						className="dialog-popup whats-new-dialog"
						finalFocus={() => fallbackFocusRef?.current ?? true}
					>
						<div className="whats-new-head">
							<Dialog.Title className="dialog-title">What’s new</Dialog.Title>
							<Dialog.Close className="command-palette-close" aria-label="Close what’s new">
								<XIcon aria-hidden="true" />
							</Dialog.Close>
						</div>
						{version && <p className="whats-new-version">Version {version}</p>}
						<div className="whats-new-notes">
							{notes ? (
								<MarkdownContent text={notes} settled />
							) : (
								<p>No notes for this version yet.</p>
							)}
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
