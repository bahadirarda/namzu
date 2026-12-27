import { Dialog } from '@base-ui/react/dialog'
import { useEffect, useRef, useState } from 'react'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'

/** Longest title the field accepts; longer ones would not fit a tab or a sidebar row anyway. */
export const MAX_TITLE_LENGTH = 200

/** An empty title is allowed and asks the host to restore the automatic one. */
export function RenameConversationDialog({
	initialTitle,
	onSave,
	onClose,
	returnFocus,
	heading = 'Rename conversation',
	description = 'Leave the name empty to use the automatic title.',
	fieldLabel = 'Conversation name',
	maxLength = MAX_TITLE_LENGTH,
	submitLabel = 'Save',
	required = false,
}: {
	submitLabel?: string
	/** A name must be given; nothing under the heading explains an empty one. */
	required?: boolean
	/** Words for another kind of rename (a project); the defaults are the conversation's. */
	heading?: string
	description?: string
	fieldLabel?: string
	maxLength?: number
	initialTitle: string
	onSave: (title: string) => Promise<void>
	onClose: () => void
	returnFocus: () => HTMLElement | null
}) {
	const [value, setValue] = useState(initialTitle)
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	const field = useRef<HTMLInputElement>(null)
	const inFlight = useRef(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	const save = async () => {
		if (inFlight.current || (required && !value.trim())) return
		inFlight.current = true
		setPending(true)
		setError('')
		try {
			await onSave(value.trim())
			if (mounted.current) onClose()
		} catch (failure) {
			if (mounted.current) setError(plainErrorText(failure, 'rename the conversation'))
		} finally {
			inFlight.current = false
			if (mounted.current) setPending(false)
		}
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !inFlight.current) onClose()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						initialFocus={field}
						finalFocus={returnFocus}
						className="dialog-popup max-w-md"
					>
						<form
							onSubmit={(event) => {
								event.preventDefault()
								void save()
							}}
						>
							<Dialog.Title className="dialog-title">{heading}</Dialog.Title>
							{!required && (
								<Dialog.Description className="dialog-body">{description}</Dialog.Description>
							)}
							<input
								ref={field}
								type="text"
								aria-label={fieldLabel}
								className="mt-4 h-7 w-full rounded-lg border border-input bg-background px-3 text-sm outline-hidden"
								value={value}
								maxLength={maxLength}
								disabled={pending}
								autoComplete="off"
								spellCheck={false}
								onFocus={(event) => event.currentTarget.select()}
								onChange={(event) => setValue(event.target.value)}
							/>
							{error && (
								<p role="alert" className="mt-3 text-sm text-destructive-foreground">
									{error}
								</p>
							)}
							<div className="dialog-actions">
								<Button type="button" variant="outline" disabled={pending} onClick={onClose}>
									Cancel
								</Button>
								<Button type="submit" disabled={pending || (required && !value.trim())}>
									{pending ? 'Saving…' : submitLabel}
								</Button>
							</div>
						</form>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
