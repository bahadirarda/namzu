import { Dialog } from '@base-ui/react/dialog'
import { Maximize2, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { CopyButton } from './copy-button.js'
import { type MarkupElement, copyTable } from './copy-rich.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip.js'
import './markdown-table.css'

function CopyTable({ node }: { node: MarkupElement }) {
	return <CopyButton text="table" label="Copy table" writeText={() => copyTable(node)} />
}

/**
 * A table of a reply: it scrolls sideways where it stands, and can be copied or opened large,
 * where every cell is shown whole.
 */
export function MarkdownTable({ node, children }: { node?: MarkupElement; children?: ReactNode }) {
	const [open, setOpen] = useState(false)
	return (
		<div className="chat-markdown-table" dir="auto">
			<section
				className="table-scroll"
				aria-label="Table"
				// biome-ignore lint/a11y/noNoninteractiveTabindex: A horizontal table region needs keyboard focus for scrolling.
				tabIndex={0}
			>
				<table>{children}</table>
			</section>
			{node && (
				<div className="chat-markdown-table-actions">
					<CopyTable node={node} />
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									size="icon-xs"
									variant="ghost-muted"
									className="size-6"
									aria-label="Expand table"
									aria-haspopup="dialog"
									onClick={() => setOpen(true)}
								/>
							}
						>
							<Maximize2 aria-hidden="true" />
						</TooltipTrigger>
						<TooltipPopup>Expand table</TooltipPopup>
					</Tooltip>
				</div>
			)}
			{node && open && (
				<Dialog.Root open onOpenChange={setOpen}>
					<Dialog.Portal>
						<Dialog.Backdrop className="dialog-scrim" />
						<Dialog.Viewport className="dialog-viewport">
							<Dialog.Popup className="dialog-popup markdown-table-dialog">
								<div className="markdown-table-dialog-head">
									<Dialog.Title className="dialog-title">Table</Dialog.Title>
									<CopyTable node={node} />
									<Dialog.Close
										render={
											<Button
												size="icon-xs"
												variant="ghost-muted"
												className="size-6"
												aria-label="Close"
											/>
										}
									>
										<X aria-hidden="true" />
									</Dialog.Close>
								</div>
								{/* A link or a file opened from here leaves the table, so what it opened is seen. */}
								{/* biome-ignore lint/a11y/useKeyWithClickEvents: a key press on a link or button arrives as its click. */}
								<div
									className="chat-markdown markdown-table-dialog-body type-reading"
									onClick={(event) => {
										if ((event.target as Element).closest('a, .message-file-link')) setOpen(false)
									}}
								>
									<div className="table-scroll" dir="auto">
										<table>{children}</table>
									</div>
								</div>
							</Dialog.Popup>
						</Dialog.Viewport>
					</Dialog.Portal>
				</Dialog.Root>
			)}
		</div>
	)
}
