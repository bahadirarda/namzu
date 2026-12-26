import { useEffect, useState } from 'react'
import type { WorktreeSetup } from '../shared/worktrees.js'
import { plainErrorText } from './plain-error.js'
import { ProjectGroup } from './project-settings-group.js'
import { Button } from './ui/button.js'
import { useUnsavedWork } from './unsaved-work.js'

/** The project's setup command for new worktrees. Nothing is drawn where it is not offered. */
export function ProjectWorktreeSetup({ projectId }: { projectId: string }) {
	const [setup, setSetup] = useState<WorktreeSetup>()
	const [draft, setDraft] = useState('')
	const [error, setError] = useState<string>()
	const [busy, setBusy] = useState(false)
	const api = typeof window === 'undefined' ? undefined : window.namzu
	useEffect(() => {
		let live = true
		setSetup(undefined)
		setError(undefined)
		window.namzu?.worktreeSetup?.(projectId).then(
			(value) => {
				if (!live || !value) return
				setSetup(value)
				setDraft(value.command)
			},
			(failure) => live && setError(plainErrorText(failure, 'read the setup command')),
		)
		return () => {
			live = false
		}
	}, [projectId])
	// Typed and not saved: closing Project settings asks first, and an app update waits.
	const unsaved = setup !== undefined && draft !== setup.command
	useUnsavedWork(unsaved, 'An unsaved setting')
	const run = async (action: () => Promise<WorktreeSetup | null | undefined>, what: string) => {
		if (busy) return
		setBusy(true)
		setError(undefined)
		try {
			const next = await action()
			if (next) {
				setSetup(next)
				setDraft(next.command)
			}
		} catch (failure) {
			setError(plainErrorText(failure, what))
		} finally {
			setBusy(false)
		}
	}
	if (!setup && !error) return null
	return (
		<ProjectGroup
			id="pe-worktree-setup"
			title="Worktree setup command"
			description="Runs at the project’s root in each new worktree."
		>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			{setup && (
				<div className="project-worktree-setup">
					<textarea
						aria-labelledby="pe-worktree-setup"
						className="settings-config-input"
						rows={3}
						spellCheck={false}
						data-unsaved={unsaved || undefined}
						placeholder="For example: npm install"
						value={draft}
						disabled={busy || setup.tracked}
						onChange={(event) => setDraft(event.target.value)}
					/>
					{setup.tracked && (
						<p className="settings-note">
							Git tracks .namzu/settings.local.json in this folder, so Namzu does not write to it.
						</p>
					)}
					<div className="project-worktree-setup-actions">
						{setup.waiting && (
							<>
								<span className="project-folder-needs">Needs your approval</span>
								<Button
									type="button"
									variant="outline"
									size="sm"
									// Allows the command that is saved; an edited one is saved, not allowed.
									disabled={busy || draft !== setup.command}
									onClick={() =>
										void run(async () => {
											const waiting = setup.waiting
											if (waiting) await api?.hooksAnswer?.(projectId, 'run', waiting)
											return api?.worktreeSetup?.(projectId)
										}, 'allow it')
									}
								>
									Allow
								</Button>
							</>
						)}
						<Button
							type="button"
							size="sm"
							disabled={busy || setup.tracked || draft === setup.command}
							onClick={() =>
								void run(async () => api?.worktreeSetup?.(projectId, draft), 'save the command')
							}
						>
							Save
						</Button>
					</div>
				</div>
			)}
		</ProjectGroup>
	)
}
