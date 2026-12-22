import { Dialog } from '@base-ui/react/dialog'
import type { UpdateState } from '../shared/update-protocol.js'
import { type UpdateDialogModel, updateDialogModel } from './update-model.js'
import './update-dialog.css'

/**
 * The window that says a restart is under way. It has nothing to press: Escape and the backdrop do
 * nothing, and it goes away by itself if the restart does not happen.
 */
export function UpdateDialog({
	state,
	returnFocus,
}: {
	state: UpdateState
	returnFocus: () => HTMLElement | null
}) {
	const model = updateDialogModel(state)
	if (!model) return null
	return (
		<Dialog.Root open>
			<Dialog.Portal>
				<Dialog.Backdrop className="update-dialog-backdrop" />
				<Dialog.Viewport className="update-dialog-viewport">
					<Dialog.Popup data-update-dialog="" className="update-dialog" finalFocus={returnFocus}>
						<UpdateDialogContent model={model} />
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** Everything inside the popup, apart from the portal, so it renders without a document. */
export function UpdateDialogContent({
	model,
}: {
	model: UpdateDialogModel
	/** @deprecated The window has no buttons. */
	onAction?: () => void
}) {
	return (
		<>
			<Dialog.Title className="update-dialog-title">{model.title}</Dialog.Title>
			<Dialog.Description className="update-dialog-body">{model.body}</Dialog.Description>
			<div className="update-dialog-progress">
				<progress
					className="update-dialog-bar"
					aria-label="Update progress"
					aria-valuetext={model.progress.text}
					max={100}
				/>
			</div>
		</>
	)
}
