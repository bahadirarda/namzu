import { useCallback, useEffect, useState } from 'react'
import type { DesktopApi } from '../shared/protocol.js'
import type { WorktreeEntry, WorktreeInventory } from '../shared/worktrees.js'
import { middleEllipsis, tildePath } from './path-display.js'
import { plainErrorText } from './plain-error.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import './worktrees-panel.css'

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What a row says of the work in it that is saved nowhere else. */
export function worktreeState(entry: WorktreeEntry): string[] {
	return [
		...(entry.changed.length
			? [count(entry.changed.length, 'uncommitted file', 'uncommitted files')]
			: []),
		...(entry.ignored.length
			? [count(entry.ignored.length, 'ignored file or folder', 'ignored files or folders')]
			: []),
		...(entry.unfinished ? ['unfinished merge or rebase'] : []),
		...(entry.unheld ? ['commits on no branch'] : []),
		...(entry.repositories.length
			? [`holds another repository (${entry.repositories.join(', ')})`]
			: []),
	]
}

/** The words asked before one is deleted: what goes, and what stays. */
export function deleteWorktreeCopy(entry: WorktreeEntry) {
	const loses = worktreeState(entry).length > 0
	const stays = entry.branch
		? `The branch ${entry.branch} and the conversations stay.`
		: 'The conversations stay.'
	return {
		title: 'Delete this worktree?',
		description: loses
			? `Its folder is deleted with what is listed below, which is saved nowhere else. ${stays}`
			: `Its folder is deleted. ${stays}`,
		confirm: 'Delete worktree',
		cancel: 'Cancel',
	}
}

/** Everything the deletion takes, named. */
function Losses({ entry }: { entry: WorktreeEntry }) {
	const groups = [
		{ title: 'Uncommitted files', files: entry.changed },
		{ title: 'Files Git ignores', files: entry.ignored },
		{ title: 'Commits that no branch holds', files: entry.commits },
	].filter((group) => group.files.length > 0)
	if (!groups.length && !entry.unfinished) return null
	return (
		<div className="worktree-losses">
			{groups.map((group) => (
				<div key={group.title}>
					<p>
						{group.title} ({group.files.length})
					</p>
					<ul aria-label={group.title}>
						{group.files.map((file) => (
							<li key={file}>{file}</li>
						))}
					</ul>
				</div>
			))}
			{entry.unfinished && <p>A merge, rebase, cherry-pick, revert or bisect is unfinished.</p>}
		</div>
	)
}

/** The list itself, for the worktrees one read found. */
export function WorktreeList({
	inventory,
	onDelete,
}: {
	inventory: WorktreeInventory
	onDelete(entry: WorktreeEntry, opener: HTMLElement): void
}) {
	const projects = [...new Set(inventory.worktrees.map((entry) => entry.project))]
	return (
		<>
			{inventory.worktrees.length === 0 && <p className="settings-empty">No worktrees yet.</p>}
			{projects.map((project) => {
				const rows = inventory.worktrees.filter((entry) => entry.project === project)
				return (
					<section key={project} className="worktree-group" aria-label={project}>
						<h4>
							{project}
							<span>{count(rows.length, 'worktree', 'worktrees')}</span>
						</h4>
						<ul>
							{rows.map((entry) => (
								<li key={entry.path}>
									<div className="worktree-copy">
										<span className="settings-project-name">
											{entry.conversations.map((row) => row.title).join(', ') || entry.name}
										</span>
										<span className="settings-project-path" title={entry.path}>
											{middleEllipsis(tildePath(entry.path), 56)}
										</span>
										<span className="worktree-facts">
											{[entry.branch ?? 'no branch', ...worktreeState(entry)].join(' · ')}
										</span>
									</div>
									{(entry.inUse || entry.current || entry.repositories.length > 0) && (
										<span className="settings-badge" data-tone="quiet">
											{entry.current
												? 'Open as a project'
												: entry.inUse
													? 'In use'
													: 'Can’t be removed safely'}
										</span>
									)}
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={entry.inUse || entry.current || entry.repositories.length > 0}
										aria-label={`Delete the worktree ${entry.name}…`}
										onClick={(event) => onDelete(entry, event.currentTarget)}
									>
										Delete…
									</Button>
								</li>
							))}
						</ul>
					</section>
				)
			})}
			{inventory.unread.length > 0 && (
				<p className="settings-note">Unable to load worktrees of {inventory.unread.join(', ')}.</p>
			)}
		</>
	)
}

/** The worktrees Namzu made in the projects that are open, each with its way to be deleted. */
export function WorktreesPanel({ bridge }: { bridge: DesktopApi }) {
	const [inventory, setInventory] = useState<WorktreeInventory>()
	const [problem, setProblem] = useState<string>()
	const [reading, setReading] = useState(false)
	const [asking, setAsking] = useState<{
		entry: WorktreeEntry
		opener: HTMLElement
	}>()
	const read = useCallback(async () => {
		setReading(true)
		try {
			setInventory(await bridge.worktreeInventory?.())
		} catch (failure) {
			setProblem(plainErrorText(failure, 'load the worktrees'))
		} finally {
			setReading(false)
		}
	}, [bridge])
	useEffect(() => {
		void read()
	}, [read])
	return (
		<div className="worktrees-panel" data-settings-worktrees>
			{problem && (
				<p role="alert" className="settings-error">
					{problem}
				</p>
			)}
			{!inventory && !problem && <p className="settings-empty">Reading…</p>}
			{inventory && (
				<WorktreeList
					inventory={inventory}
					onDelete={(entry, opener) => {
						setProblem(undefined)
						setAsking({ entry, opener })
					}}
				/>
			)}
			<Button
				type="button"
				variant="outline"
				size="sm"
				disabled={reading}
				onClick={() => {
					setProblem(undefined)
					void read()
				}}
			>
				Refresh
			</Button>
			{asking && (
				<SettingsConfirmDialog
					copy={deleteWorktreeCopy(asking.entry)}
					returnFocus={() => (asking.opener.isConnected ? asking.opener : null)}
					onCancel={() => setAsking(undefined)}
					onConfirm={async () => {
						const { entry } = asking
						try {
							await bridge.deleteWorktree?.(entry.projectId, entry.path, entry.token)
						} catch (failure) {
							// What was shown may no longer be what is there: it is read again.
							setProblem(plainErrorText(failure, 'delete the worktree'))
						}
						setAsking(undefined)
						await read()
					}}
				>
					<Losses entry={asking.entry} />
				</SettingsConfirmDialog>
			)}
		</div>
	)
}
