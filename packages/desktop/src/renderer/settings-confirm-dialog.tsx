import { Dialog } from '@base-ui/react/dialog'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { plainErrorText } from './plain-error.js'
import { Button } from './ui/button.js'

/** The words of the dialog, apart from the component so they can be tested as data. */
export const RETRUST_OFF_COPY = {
	title: 'Stop asking when a project’s automatic settings change?',
	description:
		'Hooks, servers and plugins a project adds later will run without asking. Changes made while this is off are accepted when you turn it back on.',
	confirm: 'Turn off',
	cancel: 'Cancel',
} as const

/**
 * The in-app confirmation for lowering a safeguard. Cancel has focus when it opens; Turn off
 * resends the change with main's token and stays open, showing the reason, if main refuses.
 */
export function SettingsConfirmDialog({
	onConfirm,
	onCancel,
	returnFocus,
	copy = RETRUST_OFF_COPY,
	failed = 'save the setting',
	children,
}: {
	/** What the description needs beside it, such as a list of what would be lost. */
	children?: ReactNode
	onConfirm: () => Promise<void>
	onCancel: () => void
	returnFocus?: () => HTMLElement | null
	/**
	 * The words of the dialog; the default is the one for turning off project re-trust. The button
	 * is drawn as a destructive one unless the copy says the change takes nothing away.
	 */
	copy?: {
		title: string
		description: string
		confirm: string
		cancel: string
		tone?: 'danger' | 'default'
	}
	/** Completes "Couldn’t …" for a refusal without a sentence of its own. */
	failed?: string
}) {
	const [pending, setPending] = useState(false)
	const [error, setError] = useState('')
	const cancel = useRef<HTMLButtonElement>(null)
	const inFlight = useRef(false)
	const mounted = useRef(true)
	useEffect(() => {
		mounted.current = true
		return () => {
			mounted.current = false
		}
	}, [])
	const confirm = async () => {
		if (inFlight.current) return
		inFlight.current = true
		setPending(true)
		setError('')
		try {
			await onConfirm()
		} catch (failure) {
			if (mounted.current) setError(plainErrorText(failure, failed))
		} finally {
			inFlight.current = false
			if (mounted.current) setPending(false)
		}
	}
	return (
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open && !inFlight.current) onCancel()
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop className="dialog-scrim" />
				<Dialog.Viewport className="dialog-viewport">
					<Dialog.Popup
						data-settings-confirm-dialog={copy === RETRUST_OFF_COPY ? 'retrust-off' : 'setting'}
						initialFocus={cancel}
						finalFocus={returnFocus}
						className="dialog-popup"
						data-dialog-size="confirm"
					>
						<Dialog.Title className="dialog-title">{copy.title}</Dialog.Title>
						<Dialog.Description className="dialog-body">{copy.description}</Dialog.Description>
						{children}
						{error && (
							<p role="alert" className="mt-3 text-sm text-destructive-foreground">
								{error}
							</p>
						)}
						<div className="dialog-actions">
							<Button
								ref={cancel}
								className="focus-visible:bg-(--focus-tint)!"
								variant="outline"
								disabled={pending}
								onClick={onCancel}
							>
								{copy.cancel}
							</Button>
							<Button
								variant={copy.tone === 'default' ? 'default' : 'destructive'}
								className="focus-visible:bg-(--focus-tint)!"
								disabled={pending}
								onClick={() => void confirm()}
							>
								{copy.confirm}
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}
