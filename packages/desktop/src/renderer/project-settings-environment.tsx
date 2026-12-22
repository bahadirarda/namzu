import { useEffect, useState } from 'react'
import type { ProjectAccessFolder, ProjectAccessView } from '../shared/project-usage-protocol.js'
import { useGiveFolderAccess } from './give-folder-access.js'
import { FolderIcon, FolderPlusIcon } from './icons.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { publishProjectAccess, subscribeProjectAccess } from './project-access-store.js'
import { baseName, startLabel } from './project-folder-strip-model.js'
import { ProjectGroup, ProjectSelect } from './project-settings-group.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import './project-settings-environment.css'

export const COMPUTER_OFF_COPY = {
	title: 'Turn off access to your computer?',
	description:
		'Conversations in this project will not be able to use your apps, screen or browser windows, and the folders you gave access to will need your approval again. Work started in them stops. A reply that is working may be refused partway.',
	confirm: 'Turn off',
	cancel: 'Cancel',
} as const

/** The words asked before a folder is taken off the list. */
export function removeFolderCopy(folder: string) {
	return {
		title: 'Remove this folder?',
		description: `Anything Namzu started in ${folder} from this project stops now. Namzu will ask before using it again, unless it is inside another folder you gave access to.`,
		confirm: 'Remove',
		cancel: 'Cancel',
	}
}

/** The line under the folder list: what a grant covers and what it does not change. */
export const FOLDERS_NOTE =
	'A folder covers the folders inside it. Your permission mode still decides what asks first. Removing a folder stops work started in it.'

/** Project settings, Environment: the computer switch and the folders Namzu may use without asking. */
export function ProjectSettingsEnvironment({ projectId }: { projectId: string }) {
	const [view, setView] = useState<ProjectAccessView>()
	const [error, setError] = useState<string>()
	const [asking, setAsking] = useState(false)
	const [removing, setRemoving] = useState<ProjectAccessFolder>()
	const [busy, setBusy] = useState(false)
	const give = useGiveFolderAccess({
		projectId,
		projectName: view?.name ?? 'this project',
		onGranted: (next) => setView(next),
	})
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
	// A folder given or taken away elsewhere in the window (a card, Edit project) shows here too.
	useEffect(
		() => subscribeProjectAccess((id, next) => id === projectId && setView(next)),
		[projectId],
	)
	const api = typeof window === 'undefined' ? undefined : window.namzu
	const run = async (action: () => Promise<ProjectAccessView | null> | undefined, what: string) => {
		if (busy) return
		setBusy(true)
		setError(undefined)
		try {
			const next = await action()
			if (next) {
				setView(next)
				publishProjectAccess(projectId, next)
			}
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
	const granted = view.folders.filter((folder) => !folder.own).length
	const full = view.folders.length >= view.limit
	const choices = view.folders.filter((folder) => folder.state === 'active')
	const startValue =
		view.start.kind === 'ask' ? 'ask' : view.start.kind === 'folder' ? view.start.path : ''
	return (
		<div className="project-environment" data-project-environment>
			{error && (
				<p role="alert" className="settings-error">
					{error}
				</p>
			)}
			{give.failure && (
				<p role="alert" className="settings-error">
					{give.failure}
				</p>
			)}
			<ProjectGroup
				id="pe-computer"
				title="Your computer"
				description="Lets Namzu use your apps, screen and browser windows, and work in the folders below. Turning it off takes the folders away until you allow them again."
				action={
					<ProjectSelect
						label="Your computer"
						value={view.computer ? 'on' : 'off'}
						disabled={busy}
						options={[
							{ value: 'on', label: 'On' },
							{ value: 'off', label: 'Off' },
						]}
						onChange={(next) => {
							if (next === 'off') setAsking(true)
							else void run(() => api?.setProjectComputer?.(projectId, true), 'turn this on')
						}}
					/>
				}
			/>
			<ProjectGroup
				id="pe-folders"
				title="Folders Namzu can use without asking"
				description={
					view.folderless
						? 'Namzu can go to these folders without asking first. Your permission mode still decides each edit and command. This project has no folder of its own: a conversation that uses none works in the project’s own files.'
						: 'Namzu can go to these folders without asking first. Your permission mode still decides each edit and command. This project’s own folder is always included.'
				}
				action={
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={busy || give.busy || !view.computer || full}
						title={
							!view.computer
								? 'Turn on “Your computer” first.'
								: full
									? `A project can carry ${view.limit} folders at most.`
									: undefined
						}
						onClick={() => void give.start()}
					>
						<FolderPlusIcon aria-hidden="true" />
						Give access to a folder
					</Button>
				}
			>
				{granted === 0 && view.folders.length === 0 ? (
					<p className="settings-note" data-project-folders-empty>
						No folder yet.
					</p>
				) : (
					<ul className="project-folders" aria-label="Folders Namzu can use without asking">
						{view.folders.map((folder) => (
							<li
								key={folder.path}
								data-missing={folder.missing || undefined}
								data-state={folder.state}
								data-own={folder.own || undefined}
							>
								<FolderIcon className="project-folder-icon" aria-hidden="true" />
								<span className="project-folder-text">
									<span className="project-folder-name">
										{baseName(folder.path)}
										{folder.default && <span className="project-folder-badge">Default</span>}
										{folder.own && !folder.default && (
											<span className="project-folder-tag">Project folder</span>
										)}
									</span>
									<span className="project-folder-path" title={folder.path}>
										{middleEllipsis(tildePath(folder.path), 56)}
									</span>
								</span>
								{folder.missing && <span className="project-folder-note">Not found</span>}
								{folder.state === 'revoked' && (
									<span className="project-folder-needs">Needs your approval</span>
								)}
								{folder.state === 'revoked' && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busy || !view.computer}
										aria-label={`Allow ${folder.path}`}
										onClick={() =>
											void run(() => api?.allowProjectFolder?.(projectId, folder.path), 'allow it')
										}
									>
										Allow
									</Button>
								)}
								{folder.state === 'active' && !folder.default && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busy}
										aria-label={`Set ${folder.path} as default`}
										onClick={() =>
											void run(
												() => api?.setProjectStart?.(projectId, folder.path),
												'set the default',
											)
										}
									>
										Set as default
									</Button>
								)}
								{!folder.own && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={busy}
										aria-label={`Remove ${folder.path}`}
										onClick={() => setRemoving(folder)}
									>
										Remove
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
				<p className="settings-note" data-project-folders-note>
					{FOLDERS_NOTE}
				</p>
				{view.stopped !== undefined && view.stopped > 0 && (
					<p className="settings-note" data-project-stopped>
						{view.stopped === 1
							? 'One conversation that was working in it stopped.'
							: `${view.stopped} conversations that were working in it stopped.`}
					</p>
				)}
				{view.restartNeeded && (
					<p className="settings-note" data-project-restart-needed>
						New conversations use this list now. A folder you removed leaves open conversations at
						their next message; a folder you added reaches them after this project’s engine restarts
						(Advanced).
					</p>
				)}
			</ProjectGroup>
			{choices.length > 0 && (
				<ProjectGroup
					id="pe-default-folder"
					title="Default folder"
					description="Where new conversations start. Choose Ask every time to pick a folder for each one."
					action={
						<ProjectSelect
							label="Default folder"
							value={startValue}
							disabled={busy}
							options={[
								...choices.map((folder) => ({ value: folder.path, label: baseName(folder.path) })),
								{ value: 'ask', label: 'Ask every time' },
								...(startValue === '' ? [{ value: '', label: startLabel(view.start) }] : []),
							]}
							onChange={(next) => {
								if (next === '') return
								void run(() => api?.setProjectStart?.(projectId, next), 'set the default')
							}}
						/>
					}
				/>
			)}
			{give.dialog}
			{removing && (
				<SettingsConfirmDialog
					copy={removeFolderCopy(baseName(removing.path))}
					onCancel={() => setRemoving(undefined)}
					onConfirm={async () => {
						const next = await api?.removeProjectFolder?.(projectId, removing.path)
						if (next) {
							setView(next)
							publishProjectAccess(projectId, next)
						}
						setRemoving(undefined)
					}}
				/>
			)}
			{asking && (
				<SettingsConfirmDialog
					copy={COMPUTER_OFF_COPY}
					onCancel={() => setAsking(false)}
					onConfirm={async () => {
						const next = await api?.setProjectComputer?.(projectId, false)
						if (next) {
							setView(next)
							publishProjectAccess(projectId, next)
						}
						setAsking(false)
					}}
				/>
			)}
		</div>
	)
}

export const Component = ProjectSettingsEnvironment
