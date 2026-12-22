import { useEffect, useState } from 'react'
import { plainErrorText } from './plain-error.js'
import { ProjectGroup } from './project-settings-group.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import './project-settings-environment.css'

export const PAUSE_COPY = {
	title: 'Pause this project?',
	description:
		'Pause this project’s engine and new conversations. Threads that are working or waiting are paused too; resume each from the Threads tab. This can be undone at any time.',
	confirm: 'Pause',
	cancel: 'Cancel',
} as const

export const RESTART_COPY = {
	title: 'Restart Namzu in this project?',
	description: 'Any answer in progress will be interrupted.',
	confirm: 'Restart',
	cancel: 'Cancel',
} as const

/** Project settings, Advanced: pause or resume the project, and restart its engine. */
export function ProjectSettingsAdvanced({ projectId }: { projectId: string }) {
	const [paused, setPaused] = useState<boolean>()
	const [error, setError] = useState<string>()
	const [asking, setAsking] = useState(false)
	const [askingRestart, setAskingRestart] = useState(false)
	const [busy, setBusy] = useState(false)
	useEffect(() => {
		let live = true
		setPaused(undefined)
		setError(undefined)
		const api = typeof window === 'undefined' ? undefined : window.namzu
		if (!api?.projectPaused) return
		api
			.projectPaused(projectId)
			.then((value) => live && setPaused(value.paused))
			.catch((failure) => live && setError(plainErrorText(failure, 'read these settings')))
		return () => {
			live = false
		}
	}, [projectId])
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const change = async (action: (() => Promise<{ paused: boolean }>) | undefined, what: string) => {
		if (busy || !action) return
		setBusy(true)
		setError(undefined)
		try {
			setPaused((await action()).paused)
		} catch (failure) {
			setError(plainErrorText(failure, what))
		} finally {
			setBusy(false)
		}
	}
	const restart = async () => {
		if (busy || !api?.restartProject) return
		setBusy(true)
		setError(undefined)
		try {
			await api.restartProject(projectId)
		} catch (failure) {
			setError(plainErrorText(failure, 'restart Namzu here'))
		} finally {
			setBusy(false)
		}
	}
	return (
		<div className="project-advanced" data-project-advanced>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			<ProjectGroup
				id="pa-pause"
				title={paused ? 'Resume project' : 'Pause project'}
				description={
					paused
						? 'This project is paused. Namzu is not working here until you resume.'
						: 'Take a break or save usage. Namzu stops working here until you resume.'
				}
				action={
					paused ? (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() =>
								void change(api?.resumeProject?.bind(api, projectId), 'resume the project')
							}
						>
							Resume
						</Button>
					) : (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busy || paused === undefined}
							onClick={() => setAsking(true)}
						>
							Pause
						</Button>
					)
				}
			/>
			<ProjectGroup
				id="pa-restart"
				title="Restart Namzu"
				description={
					paused
						? 'Resume the project first.'
						: 'Try this if Namzu stops responding in this project.'
				}
				action={
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy || paused !== false}
						onClick={() => setAskingRestart(true)}
					>
						Restart
					</Button>
				}
			/>
			{askingRestart && (
				<SettingsConfirmDialog
					copy={RESTART_COPY}
					onCancel={() => setAskingRestart(false)}
					onConfirm={async () => {
						setAskingRestart(false)
						await restart()
					}}
				/>
			)}
			{asking && (
				<SettingsConfirmDialog
					copy={PAUSE_COPY}
					onCancel={() => setAsking(false)}
					onConfirm={async () => {
						const next = await api?.pauseProject?.(projectId)
						if (next) setPaused(next.paused)
						setAsking(false)
					}}
				/>
			)}
		</div>
	)
}

export const Component = ProjectSettingsAdvanced
