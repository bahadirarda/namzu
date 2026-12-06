import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectAccessView } from '../shared/project-usage-protocol.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Row } from './settings-row.js'
import { Button } from './ui/button.js'
import './project-settings-environment.css'

export const COMPUTER_OFF_COPY = {
	title: 'Turn off access to your computer?',
	description:
		'Conversations in this project will not be able to use your apps, screen or browser windows. A reply that is working may be refused partway.',
	confirm: 'Turn off',
	cancel: 'Cancel',
} as const

/** Project settings, Environment: the computer switch and the folders Namzu may use without asking. */
export function ProjectSettingsEnvironment({ projectId }: { projectId: string }) {
	const [view, setView] = useState<ProjectAccessView>()
	const [error, setError] = useState<string>()
	const [asking, setAsking] = useState(false)
	const [busy, setBusy] = useState(false)
	useEffect(() => {
		let live = true
		setView(undefined)
		setError(undefined)
		const api = typeof window === 'undefined' ? undefined : window.namzu
		if (!api?.projectAccess) return
		api
			.projectAccess(projectId)
			.then((value) => live && setView(value))
			.catch((failure) => live && setError(plainErrorText(failure, 'read these settings')))
		return () => {
			live = false
		}
	}, [projectId])
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const run = async (action: () => Promise<ProjectAccessView | null> | undefined, what: string) => {
		if (busy) return
		setBusy(true)
		setError(undefined)
		try {
			const next = await action()
			if (next) setView(next)
		} catch (failure) {
			setError(plainErrorText(failure, what))
		} finally {
			setBusy(false)
		}
	}
	if (!view)
		return error ? (
			<p role="alert" className="settings-error">
				{error}
			</p>
		) : (
			<p className="settings-empty">Reading…</p>
		)
	return (
		<div className="project-environment" data-project-environment>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			<h3 className="settings-section-title">Your computer</h3>
			<Row
				id="project-computer"
				label="Your computer"
				description="Lets Namzu use your apps, screen and browser windows in this project."
			>
				<select
					className="project-settings-select"
					aria-label="Your computer"
					value={view.computer ? 'on' : 'off'}
					disabled={busy}
					onChange={(event) => {
						if (event.target.value === 'off') setAsking(true)
						else void run(() => api?.setProjectComputer?.(projectId, true), 'turn this on')
					}}
				>
					<option value="on">On</option>
					<option value="off">Off</option>
				</select>
			</Row>
			<Row
				id="project-folders"
				label="Folders Namzu can use without asking"
				description="Namzu reads and edits these folders in this project without asking each time. This project’s own folder is always included."
				action={
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={() => void run(() => api?.addProjectFolder?.(projectId), 'add that folder')}
					>
						Add folder
					</Button>
				}
			/>
			{view.folders.length === 0 ? (
				<p className="settings-note" data-project-folders-empty>
					No other folders yet.
				</p>
			) : (
				<ul className="project-folders" aria-label="Folders Namzu can use without asking">
					{view.folders.map((folder) => (
						<li key={folder.path} data-missing={folder.missing || undefined}>
							<span className="project-folder-path" title={folder.path}>
								{middleEllipsis(tildePath(folder.path), 56)}
							</span>
							{folder.missing && <span className="project-folder-note">Not found</span>}
							<Button
								type="button"
								variant="ghost-muted"
								size="icon-xs"
								aria-label={`Remove ${folder.path}`}
								disabled={busy}
								onClick={() =>
									void run(() => api?.removeProjectFolder?.(projectId, folder.path), 'remove it')
								}
							>
								<X aria-hidden="true" />
							</Button>
						</li>
					))}
				</ul>
			)}
			{view.restartNeeded && (
				<p className="settings-note" data-project-restart-needed>
					New conversations use this list now. Conversations already open keep their folders until
					this project’s engine restarts (Advanced).
				</p>
			)}
			{asking && (
				<SettingsConfirmDialog
					copy={COMPUTER_OFF_COPY}
					onCancel={() => setAsking(false)}
					onConfirm={async () => {
						const next = await api?.setProjectComputer?.(projectId, false)
						if (next) setView(next)
						setAsking(false)
					}}
				/>
			)}
		</div>
	)
}

export const Component = ProjectSettingsEnvironment
