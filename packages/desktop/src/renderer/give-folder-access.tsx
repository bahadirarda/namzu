import { Dialog } from '@base-ui/react/dialog'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectAccessView } from '../shared/project-usage-protocol.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { publishProjectAccess, subscribeProjectAccess } from './project-access-store.js'
import { GRANT_CONSENT } from './project-folder-strip-model.js'
import './give-folder-access.css'
import { Button } from './ui/button.js'

/**
 * The consent for giving a project a folder. It names the exact folder the person picked, says what
 * conversations may do there, that the permission mode still decides each action, and how to take it back. Nothing
 * is given until "Give access".
 */
export function GrantFolderDialog({
	projectName,
	noProject,
	path,
	also,
	onConfirm,
	onCancel,
}: {
	projectName: string
	/** Access for conversations without a project; a project may carry any name. */
	noProject?: boolean | undefined
	path: string
	/** What confirming does besides giving the folder, when it was asked for by a waiting request. */
	also?: string | undefined
	onConfirm: () => Promise<void>
	onCancel: () => void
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
			if (mounted.current) setError(plainErrorText(failure, 'give access to that folder'))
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
						data-grant-folder-dialog
						initialFocus={cancel}
						className="dialog-popup grant-folder-dialog"
						data-dialog-size="confirm"
					>
						<Dialog.Title className="dialog-title">{GRANT_CONSENT.title}</Dialog.Title>
						<Dialog.Description className="grant-folder-path" title={path} render={<div />}>
							{middleEllipsis(tildePath(path), 64)}
						</Dialog.Description>
						<ul className="grant-folder-terms" data-grant-folder-terms>
							<li>
								Conversations{' '}
								{noProject ? (
									'without a project'
								) : (
									<>
										in <strong>{projectName}</strong>
									</>
								)}{' '}
								can read and edit files here and run commands, including in folders inside it.
							</li>
							<li>
								Your permission mode still decides each edit and command. In the default mode,
								sending, merging, pushing, publishing and deleting still ask you; a mode that asks
								less asks less here too.
							</li>
							<li>
								This keeps the folder on this computer; the project’s own files stay separate.
							</li>
							<li>
								You can remove it any time in Project settings, Environment. Work started in it then
								stops.
							</li>
							{also && <li>{also}</li>}
						</ul>
						{error && (
							<p role="alert" className="grant-folder-error">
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
								{GRANT_CONSENT.cancel}
							</Button>
							<Button
								className="focus-visible:bg-(--focus-tint)!"
								disabled={pending}
								onClick={() => void confirm()}
							>
								{GRANT_CONSENT.confirm}
							</Button>
						</div>
					</Dialog.Popup>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/**
 * "Give access to a folder" for one project, from the Environment page: `start` opens the folder
 * dialog, then the consent for what was picked; `dialog` is drawn once, by the caller.
 */
export function useGiveFolderAccess({
	projectId,
	projectName,
	onGranted,
}: {
	projectId: string
	projectName: string
	onGranted?: (view: ProjectAccessView) => void
}): { start: () => Promise<void>; busy: boolean; failure: string; dialog: ReactNode } {
	const [picked, setPicked] = useState<string>()
	const [busy, setBusy] = useState(false)
	const [failure, setFailure] = useState('')
	useEffect(() => {
		// A different project starts clean.
		void projectId
		setPicked(undefined)
		setFailure('')
	}, [projectId])
	// A refusal belongs to the moment it was made: any later change to the folders replaces it.
	useEffect(
		() =>
			subscribeProjectAccess((id) => {
				if (id === projectId) setFailure('')
			}),
		[projectId],
	)
	const start = useCallback(async () => {
		const api = typeof window === 'undefined' ? undefined : window.namzu
		if (busy || !api?.chooseProjectFolder) return
		setBusy(true)
		setFailure('')
		try {
			const choice = await api.chooseProjectFolder(projectId)
			if (choice) setPicked(choice.path)
		} catch (error) {
			setFailure(plainErrorText(error, 'give access to that folder'))
		} finally {
			setBusy(false)
		}
	}, [busy, projectId])
	const dialog = picked ? (
		<GrantFolderDialog
			projectName={projectName}
			path={picked}
			onCancel={() => setPicked(undefined)}
			onConfirm={async () => {
				const api = typeof window === 'undefined' ? undefined : window.namzu
				if (!api?.grantProjectFolder) throw new Error('This window cannot give access to a folder.')
				const view = await api.grantProjectFolder(projectId, picked)
				setPicked(undefined)
				publishProjectAccess(projectId, view)
				onGranted?.(view)
			}}
		/>
	) : null
	return { start, busy, failure, dialog }
}
