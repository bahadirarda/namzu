import { Menu } from '@base-ui/react/menu'
import {
	type DragEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react'
import { formatSize } from '../shared/format-size.js'
import type {
	ProjectFileEntry,
	ProjectFilesAddRequest,
	ProjectFilesAddResult,
	ProjectFilesView,
	ProjectStorageView,
} from '../shared/project-files-protocol.js'
import type { DesktopApi } from '../shared/protocol.js'
import {
	ChevronRightIcon,
	FileIcon,
	FolderIcon,
	FolderPlusIcon,
	MoreHorizontalIcon,
	PencilIcon,
	PlusIcon,
	SearchIcon,
	TrashIcon,
	UploadIcon,
} from './icons.js'
import { MENU_OFFSET } from './menu-metrics.js'
import { plainErrorText } from './plain-error.js'
import {
	FILES_EMPTY_TEXT,
	FILES_EMPTY_TITLE,
	type FileRow,
	addOutcomeWords,
	deleteCopy,
	largeAskCopy,
	startNoticeTimer,
	storageFill,
	storageLine,
	visibleRows,
} from './project-files-model.js'
import { SettingsConfirmDialog } from './settings-confirm-dialog.js'
import { Button } from './ui/button.js'
import { FLOATING_PADDING } from './ui/floating.js'
import { Input } from './ui/input.js'
import './project-files.css'

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')

/**
 * The Context tab of a project that is not a folder: the project's own files (a tree, a menu to
 * add to it, a drop zone, a name search), with the cards that belong above and below, and a line
 * for the space they use. Files are copies kept in the project's own files folder; the window
 * never changes anything outside it.
 */
export function ProjectContextFiles({
	api,
	projectId,
	top,
	children,
}: {
	api: DesktopApi
	projectId: string
	/** Cards shown above the files. */
	top: ReactNode
	/** What follows the files (memory, attached folders). */
	children: ReactNode
}) {
	const [view, setView] = useState<ProjectFilesView>()
	const [storage, setStorage] = useState<ProjectStorageView>()
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
	const [query, setQuery] = useState('')
	const [note, setNote] = useState<{ done: string | undefined; problems: string[] }>()
	const [failure, setFailure] = useState<string>()
	const [busy, setBusy] = useState(false)
	const [renaming, setRenaming] = useState<string>()
	const [naming, setNaming] = useState(false)
	const [deleting, setDeleting] = useState<ProjectFileEntry>()
	const [large, setLarge] = useState<{ token: string; large: { name: string; bytes: number }[] }>()
	const [dragging, setDragging] = useState(false)
	const depth = useRef(0)

	const refresh = useCallback(async () => {
		try {
			const [files, used] = await Promise.all([
				api.projectFiles?.(projectId),
				api.projectStorage?.(projectId),
			])
			if (files) setView(files)
			if (used) setStorage(used)
		} catch (error) {
			setFailure(plainErrorText(error, 'read the project files'))
		}
	}, [api, projectId])
	useEffect(() => {
		setView(undefined)
		setStorage(undefined)
		void refresh()
	}, [refresh])

	// A message about what just happened fades by itself; the next action clears it sooner (see guard).
	useEffect(() => {
		if (!note && !failure) return
		return startNoticeTimer(() => {
			setNote(undefined)
			setFailure(undefined)
		})
	}, [note, failure])

	const guard = async (run: () => Promise<void>, what: string) => {
		if (busy) return
		setBusy(true)
		setFailure(undefined)
		setNote(undefined)
		try {
			await run()
		} catch (error) {
			setFailure(plainErrorText(error, what))
		} finally {
			setBusy(false)
			void refresh()
		}
	}
	const took = (result: ProjectFilesAddResult) => {
		if (result.cancelled) return
		if (result.confirm) setLarge(result.confirm)
		setNote(addOutcomeWords(result))
	}
	const add = (request: ProjectFilesAddRequest) =>
		guard(async () => {
			const result = await api.addProjectFiles?.(projectId, request)
			if (result) took(result)
		}, 'copy those files')
	const dropped = (files: File[]) =>
		guard(async () => {
			const result = await api.dropProjectFiles?.(projectId, files, '')
			if (result) took(result)
		}, 'copy those files')

	const entries = view?.entries ?? []
	const rows = useMemo(() => visibleRows(entries, open, query), [entries, open, query])
	const toggle = (path: string) =>
		setOpen((current) => {
			const next = new Set(current)
			if (!next.delete(path)) next.add(path)
			return next
		})

	const onDragEnter = (event: DragEvent) => {
		if (!carriesFiles(event)) return
		event.preventDefault()
		depth.current += 1
		setDragging(true)
	}
	const onDragOver = (event: DragEvent) => {
		if (!carriesFiles(event)) return
		// Taking the drop here keeps the window from offering it to the message box.
		event.preventDefault()
		event.dataTransfer.dropEffect = 'copy'
	}
	const onDragLeave = (event: DragEvent) => {
		if (!carriesFiles(event)) return
		depth.current = Math.max(0, depth.current - 1)
		if (depth.current === 0) setDragging(false)
	}
	const onDrop = (event: DragEvent) => {
		if (!carriesFiles(event)) return
		event.preventDefault()
		depth.current = 0
		setDragging(false)
		const files = Array.from(event.dataTransfer.files)
		if (files.length > 0) void dropped(files)
	}

	const empty = view !== undefined && entries.length === 0
	const fill = storageFill(storage)
	return (
		<div
			className="project-context pf-context"
			data-project-context
			data-project-files
			data-dragging={dragging || undefined}
			onDragEnter={onDragEnter}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
		>
			<div className="pf-scroll" data-files-scroll>
				{top}
				<div className="pf-head">
					<h3 className="project-threads-group pf-title">All files</h3>
					<Menu.Root>
						<Menu.Trigger
							render={
								<Button
									variant="ghost-muted"
									size="icon-xs"
									className="pane-control"
									aria-label="Add to the project files"
									title="Add"
									disabled={busy}
								/>
							}
						>
							<PlusIcon aria-hidden="true" />
						</Menu.Trigger>
						<Menu.Portal>
							<Menu.Positioner
								collisionPadding={FLOATING_PADDING}
								className="z-(--z-popover) outline-none"
								align="end"
								sideOffset={MENU_OFFSET}
							>
								<Menu.Popup
									aria-label="Add to the project files"
									className="menu-popup"
									data-files-add-menu
								>
									<Menu.Item
										className="menu-item"
										onClick={() => void add({ from: 'files', into: '' })}
									>
										<UploadIcon aria-hidden="true" />
										<span>Upload files</span>
									</Menu.Item>
									<Menu.Item
										className="menu-item"
										onClick={() => void add({ from: 'folder', into: '' })}
									>
										<FolderIcon aria-hidden="true" />
										<span>Upload folder</span>
									</Menu.Item>
									<Menu.Item className="menu-item" onClick={() => setNaming(true)}>
										<FolderPlusIcon aria-hidden="true" />
										<span>New folder</span>
									</Menu.Item>
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				</div>
				{!empty && view && (
					<div className="pf-search">
						<SearchIcon aria-hidden="true" />
						<Input
							nativeInput
							unstyled
							type="search"
							aria-label="Search files"
							placeholder="Search files"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>
				)}
				{failure && (
					<p role="alert" className="project-threads-error">
						{failure}
					</p>
				)}
				{note && (note.done || note.problems.length > 0) && (
					<div className="pf-note" data-files-note>
						{note.done && <output>{note.done}</output>}
						{note.problems.map((problem) => (
							<p key={problem} role="alert" className="pf-problem">
								{problem}
							</p>
						))}
					</div>
				)}
				{view === undefined && !failure && <p className="pf-reading">Reading…</p>}
				{empty && !naming && (
					<div className="pf-drop" data-files-empty>
						<p className="pf-drop-title">{FILES_EMPTY_TITLE}</p>
						<p className="pf-drop-text">{FILES_EMPTY_TEXT}</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() => void add({ from: 'files', into: '' })}
						>
							<UploadIcon aria-hidden="true" />
							Upload files
						</Button>
					</div>
				)}
				{(naming || rows.length > 0) && (
					<ul className="pf-list" aria-label="Project files">
						{naming && (
							<li className="pf-row" data-file-new-folder>
								<FolderIcon className="pf-icon" aria-hidden="true" />
								<NameField
									label="Folder name"
									initial=""
									onCancel={() => setNaming(false)}
									onSubmit={(name) => {
										setNaming(false)
										void guard(async () => {
											const made = await api.newProjectFolder?.(projectId, '', name)
											if (made) setOpen((current) => new Set(current).add(made))
										}, 'make that folder')
									}}
								/>
							</li>
						)}
						{rows.map((row) => (
							<FileRowView
								key={row.entry.path}
								row={row}
								renaming={renaming === row.entry.path}
								onToggle={() => toggle(row.entry.path)}
								onOpen={() =>
									void guard(async () => {
										await api.openProjectFile?.(projectId, row.entry.path)
									}, 'open that file')
								}
								onShow={() =>
									void guard(async () => {
										await api.showProjectFile?.(projectId, row.entry.path)
									}, 'show that file')
								}
								onRename={() => setRenaming(row.entry.path)}
								onRenameCancel={() => setRenaming(undefined)}
								onRenameSubmit={(name) => {
									setRenaming(undefined)
									if (name === row.entry.name) return
									void guard(async () => {
										await api.renameProjectFile?.(projectId, row.entry.path, name)
									}, 'rename that')
								}}
								onDelete={() => setDeleting(row.entry)}
							/>
						))}
					</ul>
				)}
				{query.trim() !== '' && rows.length === 0 && view && (
					<p className="pf-reading" data-files-no-match>
						No file has that name.
					</p>
				)}
				{view?.truncated && (
					<p className="pf-reading">
						This list shows the first {entries.length.toLocaleString('en-US')} items.
					</p>
				)}
				{children}
			</div>
			<div className="pf-storage" data-project-storage>
				<span className="pf-storage-title">Project storage</span>
				<span className="pf-storage-text" data-storage-text>
					{storageLine(storage)}
				</span>
				<span
					className="pf-storage-bar"
					role="img"
					aria-label={`Project storage: ${storageLine(storage)}`}
				>
					<span style={{ width: `${Math.round(fill * 100)}%` }} />
				</span>
			</div>
			{dragging && (
				<div className="pf-dropping" data-files-dropping aria-hidden="true">
					<UploadIcon />
					<span>Drop to add to this project</span>
				</div>
			)}
			{deleting && (
				<SettingsConfirmDialog
					copy={deleteCopy(deleting.name, deleting.kind === 'folder')}
					onCancel={() => setDeleting(undefined)}
					onConfirm={async () => {
						await api.deleteProjectFile?.(projectId, deleting.path)
						setDeleting(undefined)
						void refresh()
					}}
				/>
			)}
			{large && (
				<SettingsConfirmDialog
					copy={largeAskCopy(large.large)}
					onCancel={() => setLarge(undefined)}
					onConfirm={async () => {
						const result = await api.confirmProjectFiles?.(projectId, large.token)
						setLarge(undefined)
						if (result) setNote(addOutcomeWords(result))
						void refresh()
					}}
				/>
			)}
		</div>
	)
}

function NameField({
	label,
	initial,
	onSubmit,
	onCancel,
}: {
	label: string
	initial: string
	onSubmit: (name: string) => void
	onCancel: () => void
}) {
	const [value, setValue] = useState(initial)
	return (
		<input
			className="pf-name-input"
			aria-label={label}
			value={value}
			// biome-ignore lint/a11y/noAutofocus: the person just chose to name it
			autoFocus
			onFocus={(event) => event.currentTarget.select()}
			onChange={(event) => setValue(event.target.value)}
			onBlur={onCancel}
			onKeyDown={(event) => {
				if (event.key === 'Enter' && value.trim() !== '') onSubmit(value.trim())
				else if (event.key === 'Escape') onCancel()
			}}
		/>
	)
}

function FileRowView({
	row,
	renaming,
	onToggle,
	onOpen,
	onShow,
	onRename,
	onRenameCancel,
	onRenameSubmit,
	onDelete,
}: {
	row: FileRow
	renaming: boolean
	onToggle: () => void
	onOpen: () => void
	onShow: () => void
	onRename: () => void
	onRenameCancel: () => void
	onRenameSubmit: (name: string) => void
	onDelete: () => void
}) {
	const { entry } = row
	const folder = entry.kind === 'folder'
	return (
		<li
			className="pf-row"
			data-file-row
			data-file-path={entry.path}
			data-file-kind={entry.kind}
			style={{ paddingLeft: 4 + row.depth * 14 }}
		>
			{renaming ? (
				<>
					{folder ? (
						<FolderIcon className="pf-icon" aria-hidden="true" />
					) : (
						<FileIcon className="pf-icon" aria-hidden="true" />
					)}
					<NameField
						label={`New name for ${entry.name}`}
						initial={entry.name}
						onCancel={onRenameCancel}
						onSubmit={onRenameSubmit}
					/>
				</>
			) : (
				<button
					type="button"
					className="pf-row-main"
					aria-expanded={folder ? row.open : undefined}
					aria-label={folder ? `${entry.name}, folder` : `Open ${entry.name}`}
					title={entry.path}
					onClick={folder ? onToggle : onOpen}
				>
					{folder ? (
						<ChevronRightIcon
							className="pf-chevron"
							data-open={row.open || undefined}
							aria-hidden="true"
						/>
					) : (
						<span className="pf-chevron-gap" aria-hidden="true" />
					)}
					{folder ? (
						<FolderIcon className="pf-icon" aria-hidden="true" />
					) : (
						<FileIcon className="pf-icon" aria-hidden="true" />
					)}
					<span className="pf-name">
						<span className="pf-name-text">{entry.name}</span>
						{row.where && <span className="pf-where">{row.where}</span>}
					</span>
					{!folder && <span className="pf-size">{formatSize(entry.size)}</span>}
				</button>
			)}
			{!renaming && (
				<Menu.Root>
					<Menu.Trigger
						render={
							<Button
								variant="ghost-muted"
								size="icon-xs"
								className="pf-row-menu"
								aria-label={`Actions for ${entry.name}`}
							/>
						}
					>
						<MoreHorizontalIcon aria-hidden="true" />
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner
							collisionPadding={FLOATING_PADDING}
							className="z-(--z-popover) outline-none"
							align="end"
							sideOffset={MENU_OFFSET}
						>
							<Menu.Popup aria-label={`Actions for ${entry.name}`} className="menu-popup">
								<Menu.Item className="menu-item" onClick={onShow}>
									<FolderIcon aria-hidden="true" />
									<span>Show in folder</span>
								</Menu.Item>
								<Menu.Item className="menu-item" onClick={onRename}>
									<PencilIcon aria-hidden="true" />
									<span>Rename</span>
								</Menu.Item>
								<Menu.Item className="menu-item" onClick={onDelete}>
									<TrashIcon aria-hidden="true" />
									<span>Delete</span>
								</Menu.Item>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</li>
	)
}
