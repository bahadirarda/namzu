import { Dialog } from '@base-ui/react/dialog'
import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import { useState } from 'react'
import { CheckIcon, FolderIcon } from './icons.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { baseName } from './project-folder-strip-model.js'
import { Button } from './ui/button.js'
import './conversation-folder-dialog.css'

/** The words asked when a project has no default folder. */
export const CONVERSATION_FOLDER_COPY = {
	title: 'Which folder should this conversation use?',
	description:
		'Namzu can work in any folder you gave this project access to. Choose one for this conversation.',
	files: 'Project files',
	filesNote: 'Notes and documents in the project’s own files.',
	confirm: 'Continue',
	cancel: 'Cancel',
} as const

const FILES = '\u0000files'

/**
 * Asked before the first message of a conversation when the project's default is "Ask every time"
 * (or a project with no folder of its own has folders and no default). The answer is the folder the
 * conversation works in, or null for the project's own files.
 */
export function ConversationFolderDialog({
	options,
	files,
	onChoose,
	onCancel,
}: {
	options: readonly { path: string; own?: true }[]
	/** The project has no folder of its own: its files area is a choice too. */
	files: boolean
	onChoose: (path: string | null) => void
	onCancel: () => void
}) {
	const [value, setValue] = useState<string>(options[0]?.path ?? FILES)
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open) onCancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						data-conversation-folder-dialog
						className="dialog-popup conversation-folder-dialog"
						data-dialog-size="confirm"
					>
						<Dialog.Title className="dialog-title">{CONVERSATION_FOLDER_COPY.title}</Dialog.Title>
						<Dialog.Description className="dialog-body">
							{CONVERSATION_FOLDER_COPY.description}
						</Dialog.Description>
						<RadioGroup
							className="conversation-folder-list"
							aria-label="Folder for this conversation"
							value={value}
							onValueChange={(next) => setValue(String(next))}
						>
							{options.map((option) => (
								<Radio.Root
									key={option.path}
									value={option.path}
									className="conversation-folder-row"
									title={option.path}
								>
									<FolderIcon aria-hidden="true" />
									<span className="conversation-folder-text">
										<span className="conversation-folder-name">{baseName(option.path)}</span>
										<span className="conversation-folder-path">
											{middleEllipsis(tildePath(option.path), 48)}
										</span>
									</span>
									<Radio.Indicator className="conversation-folder-check" keepMounted={false}>
										<CheckIcon aria-hidden="true" />
									</Radio.Indicator>
								</Radio.Root>
							))}
							{files && (
								<Radio.Root value={FILES} className="conversation-folder-row">
									<FolderIcon aria-hidden="true" />
									<span className="conversation-folder-text">
										<span className="conversation-folder-name">
											{CONVERSATION_FOLDER_COPY.files}
										</span>
										<span className="conversation-folder-path">
											{CONVERSATION_FOLDER_COPY.filesNote}
										</span>
									</span>
									<Radio.Indicator className="conversation-folder-check" keepMounted={false}>
										<CheckIcon aria-hidden="true" />
									</Radio.Indicator>
								</Radio.Root>
							)}
						</RadioGroup>
						<div className="dialog-actions">
							<Button variant="outline" onClick={onCancel}>
								{CONVERSATION_FOLDER_COPY.cancel}
							</Button>
							<Button onClick={() => onChoose(value === FILES ? null : value)}>
								{CONVERSATION_FOLDER_COPY.confirm}
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
