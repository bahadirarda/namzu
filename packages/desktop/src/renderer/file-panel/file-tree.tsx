import { asyncDataLoaderFeature, hotkeysCoreFeature } from '@headless-tree/core'
import { useTree } from '@headless-tree/react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { DesktopApi, ProjectFileEntry } from '../../shared/protocol.js'
import { type FileListing, heldListing, readListing } from '../file-listing.js'
import { ChevronRightIcon, SearchIcon } from '../icons.js'
import { plainErrorText } from '../plain-error.js'
import { FileTypeIcon } from './file-icons.js'
import type { FileLinkAction } from './file-link-actions.js'
import { type FileHit, directoryOf, prepareIndex, searchFiles } from './file-search.js'
import { FileContextMenu } from './project-files.js'
import { baseNameOf, isMarkdownPath, parentOf } from './project-refs.js'

const ROW_HEIGHT = 28
const INDENT = 14

/** Folders to open, outermost first, so a file deep in the project shows in the tree. */
export function ancestorsOf(path: string): string[] {
	const parts = path.split('/')
	parts.pop()
	return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** The folders to open for `path`, where an added folder is one step from the top of the tree. */
export function foldersAbove(path: string, added: readonly string[]): string[] {
	const root = added.find((folder) => path === folder || path.startsWith(`${folder}/`))
	if (!root) return ancestorsOf(path)
	if (path === root) return []
	return [root, ...ancestorsOf(path.slice(root.length + 1)).map((rest) => `${root}/${rest}`)]
}

/** An added folder by its whole path: the middle is what gets cut, never the folder's own name. */
function AddedFolderName({ name }: { name: string }) {
	const cut = name.lastIndexOf('/')
	return (
		<span className="file-tree-name file-tree-added-name">
			<span>{name.slice(0, Math.max(0, cut))}</span>
			<span>{name.slice(Math.max(0, cut))}</span>
		</span>
	)
}

function FileBadge({ path }: { path: string }) {
	return isMarkdownPath(path) ? (
		<span className="file-tree-badge" aria-hidden="true">
			M↓
		</span>
	) : (
		<FileTypeIcon path={path} className="file-tree-file-icon" />
	)
}

function Highlighted({ hit }: { hit: FileHit }) {
	let offset = 0
	return (
		<>
			{hit.segments.map((segment) => {
				const key = offset
				offset += segment.text.length
				return segment.match ? (
					<mark key={key}>{segment.text}</mark>
				) : (
					<span key={key}>{segment.text}</span>
				)
			})}
		</>
	)
}

/** What a right-click on a row offers, asked when its menu opens. */
export type TreeActions = (path: string, folder: boolean) => FileLinkAction[]

/**
 * What the filter looks through: the project's own files, and those of its added folders under the
 * folder's name. `whole` answers the path such a name stands for.
 */
export function filterNames(found: Pick<FileListing, 'paths' | 'added'>): {
	paths: string[]
	whole: Map<string, string>
} {
	const whole = new Map<string, string>()
	if (!found.added?.length) return { paths: found.paths, whole }
	const paths = [...found.paths]
	const taken = new Set(paths)
	for (const folder of found.added)
		for (const path of folder.paths) {
			const real = `${folder.path}/${path}`
			const short = `${folder.label}/${path}`
			const shown = taken.has(short) ? real : short
			whole.set(shown, real)
			taken.add(shown)
			paths.push(shown)
		}
	return { paths, whole }
}

/** A result, and the path it is opened by where its shown name is not that. */
type FilterHit = FileHit & { opens: string }

/** Results of the filter: best match first, the folder dimmed beside the name. */
function FilterResults({
	id: listId,
	hits,
	active,
	onOpen,
	selected,
	actions,
}: {
	/** Two trees can be on screen at once, such as the project's and a ZIP's. */
	id: string
	hits: FilterHit[]
	active?: string
	selected: number
	onOpen: (path: string) => void
	actions?: TreeActions
}) {
	if (hits.length === 0) return <p className="file-tree-empty">No files match.</p>
	return (
		// biome-ignore lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive lint/a11y/noNoninteractiveElementToInteractiveRole: the combobox keeps focus in the filter and points at options with aria-activedescendant.
		<ul id={listId} className="file-tree-results" role="listbox" aria-label="Matching files">
			{hits.map((hit, index) => {
				const row = (
					<button
						type="button"
						id={`${listId}-${index}`}
						// biome-ignore lint/a11y/useSemanticElements: a button row cannot be a native option.
						role="option"
						aria-selected={index === selected}
						// Focus stays in the filter; the arrow keys move the selection.
						tabIndex={-1}
						className="file-tree-row"
						data-active={hit.opens === active || undefined}
						data-selected={index === selected || undefined}
						title={hit.opens}
						onClick={() => onOpen(hit.opens)}
					>
						<FileBadge path={hit.path} />
						<span className="file-tree-name">
							<Highlighted hit={hit} />
						</span>
						<span className="file-tree-dir">{directoryOf(hit.path)}</span>
					</button>
				)
				return (
					<li key={hit.opens} role="presentation">
						{actions ? (
							<FileContextMenu render={row} actions={() => actions(hit.opens, false)} />
						) : (
							row
						)}
					</li>
				)
			})}
		</ul>
	)
}

/** Asks the tree to open the folders above `path` (and `path` itself for a folder). */
/** What a working-tree change shows beside a file: U for a file git has not seen yet, M for one it has. */
export type FileMark = 'U' | 'M'

const MARK_WORDS: Record<FileMark, string> = { U: 'Untracked', M: 'Modified' }

/** The folders above any marked file, so a closed folder says it holds a change. */
export function markedFolders(marks: ReadonlyMap<string, FileMark>): Set<string> {
	const folders = new Set<string>()
	for (const path of marks.keys()) for (const folder of ancestorsOf(path)) folders.add(folder)
	return folders
}

export interface TreeReveal {
	path: string
	folder: boolean
	/** A new token repeats a reveal of the same path. */
	token: string
}

function Tree({
	api,
	projectId,
	activePath,
	reveal,
	onOpen,
	refreshToken,
	onExpandedFolders,
	marks,
	actions,
	label,
}: {
	label: string
	api: DesktopApi
	projectId: string
	activePath?: string
	reveal?: TreeReveal
	onOpen: (path: string) => void
	refreshToken?: number
	onExpandedFolders?: (folders: readonly string[]) => void
	marks?: ReadonlyMap<string, FileMark>
	actions?: TreeActions
}) {
	const folders = useMemo(() => (marks ? markedFolders(marks) : undefined), [marks])
	const entries = useRef(new Map<string, ProjectFileEntry>())
	const scroller = useRef<HTMLDivElement>(null)
	const virtualizer = useRef<{ scrollToIndex(index: number): void } | null>(null)
	const [error, setError] = useState('')
	const open = useRef(onOpen)
	open.current = onOpen
	const tree = useTree<ProjectFileEntry>({
		rootItemId: '',
		indent: INDENT,
		getItemName: (item) => item.getItemData().name,
		isItemFolder: (item) => item.getItemData().kind === 'directory',
		onPrimaryAction: (item) => {
			const data = item.getItemData()
			if (data.kind === 'file') open.current(data.path)
		},
		scrollToItem: (item) => virtualizer.current?.scrollToIndex(item.getItemMeta().index),
		// A row needs its entry as soon as it exists, so each listing ships the entries with the ids.
		createLoadingItemData: () => ({ name: '', path: '', kind: 'file' as const }),
		dataLoader: {
			getItem: (id) =>
				entries.current.get(id) ?? { name: baseNameOf(id), path: id, kind: 'directory' as const },
			getChildrenWithData: async (id) => {
				try {
					const list = (await api.listProjectDirectory?.(projectId, id)) ?? []
					for (const entry of list) entries.current.set(entry.path, entry)
					setError('')
					return list.map((entry) => ({ id: entry.path, data: entry }))
				} catch (failure) {
					setError(plainErrorText(failure, 'read the folder'))
					return []
				}
			},
		},
		features: [asyncDataLoaderFeature, hotkeysCoreFeature],
	})
	// The controlled expansion list changes only when a folder opens or closes.
	const expandedItems = tree.getState().expandedItems
	useEffect(() => {
		onExpandedFolders?.(expandedItems ?? [])
	}, [expandedItems, onExpandedFolders])
	useEffect(() => () => onExpandedFolders?.([]), [onExpandedFolders])
	const items = tree.getItems()
	const rows = useVirtualizer({
		count: items.length,
		getScrollElement: () => scroller.current,
		estimateSize: () => ROW_HEIGHT,
		overscan: 10,
	})
	virtualizer.current = rows

	// New files from the agent: every listing the tree holds is read again, open folders first.
	const refreshed = useRef(refreshToken)
	useEffect(() => {
		if (refreshed.current === refreshToken) return
		refreshed.current = refreshToken
		for (const item of tree.getItems())
			if (item.isFolder() && item.isExpanded()) item.invalidateChildrenIds(true)
		tree.getItemInstance('').invalidateChildrenIds(true)
	}, [refreshToken, tree])

	// Reveal: open each folder above the target, then bring it into view once its row exists.
	const revealed = useRef<string | undefined>(undefined)
	const [revealTick, setRevealTick] = useState(0)
	useEffect(() => {
		if (!reveal || revealed.current === reveal.token) return
		revealed.current = reveal.token
		let current = true
		void (async () => {
			// The top of the tree says which of its folders are added ones.
			await tree.loadChildrenIds('')
			const added = [...entries.current.values()]
				.filter((entry) => entry.added)
				.map((entry) => entry.path)
			const above = (path: string) => (added.includes(path) ? '' : parentOf(path))
			const folders = [...foldersAbove(reveal.path, added), ...(reveal.folder ? [reveal.path] : [])]
			for (const folder of folders) {
				if (!current) return
				await tree.loadChildrenIds(above(folder))
				tree.getItemInstance(folder).expand()
			}
			await tree.loadChildrenIds(above(reveal.path))
			if (current) setRevealTick((value) => value + 1)
		})()
		return () => {
			current = false
			// A reveal cut short by a newer one must not block the same token later.
			revealed.current = undefined
		}
	}, [reveal, tree])
	// biome-ignore lint/correctness/useExhaustiveDependencies: rows and items change as folders load.
	useEffect(() => {
		if (!reveal) return
		const index = items.findIndex((item) => item.getId() === reveal.path)
		if (index >= 0) rows.scrollToIndex(index, { align: 'auto' })
	}, [revealTick, reveal, items.length])

	// The project's own entries begin below the added folders, with a line between them.
	const firstOwn = items.some((item) => item.getItemData().added)
		? items.findIndex((item) => item.getItemMeta().level === 0 && !item.getItemData().added)
		: -1
	return (
		<div ref={scroller} className="file-tree-scroll">
			{error && (
				<p className="file-tree-empty" role="alert">
					{error}
				</p>
			)}
			<div
				{...tree.getContainerProps(label)}
				className="file-tree"
				style={{ height: rows.getTotalSize() }}
			>
				{rows.getVirtualItems().map((row) => {
					const item = items[row.index]
					if (!item) return null
					const data = item.getItemData()
					const folder = item.isFolder()
					const button = (
						<button
							{...item.getProps()}
							key={item.getId()}
							type="button"
							className="file-tree-row"
							data-starts-root={row.index === firstOwn || undefined}
							data-folder={folder || undefined}
							data-active={(!folder && item.getId() === activePath) || undefined}
							data-focused={item.isFocused() || undefined}
							title={data.path}
							style={{
								position: 'absolute',
								top: 0,
								left: 0,
								width: '100%',
								height: ROW_HEIGHT,
								transform: `translateY(${row.start}px)`,
								paddingInlineStart: 8 + item.getItemMeta().level * INDENT,
							}}
						>
							{folder ? (
								<ChevronRightIcon
									className="file-tree-chevron"
									data-open={item.isExpanded() || undefined}
								/>
							) : (
								<FileBadge path={data.path} />
							)}
							{data.added ? (
								<AddedFolderName name={data.name} />
							) : (
								<span className="file-tree-name">{data.name}</span>
							)}
							{!folder && marks?.get(data.path) && (
								<span
									className="file-tree-mark"
									data-mark={marks.get(data.path)}
									role="img"
									aria-label={MARK_WORDS[marks.get(data.path) as FileMark]}
									title={MARK_WORDS[marks.get(data.path) as FileMark]}
								>
									{marks.get(data.path)}
								</span>
							)}
							{folder && folders?.has(data.path) && (
								<span
									className="file-tree-mark"
									data-mark="dot"
									role="img"
									aria-label="Holds changes"
									title="Holds changes"
								>
									•
								</span>
							)}
						</button>
					)
					if (!actions) return button
					return (
						<FileContextMenu
							key={item.getId()}
							render={button}
							actions={() => actions(data.path, folder)}
						/>
					)
				})}
			</div>
		</div>
	)
}

/** "Filter files…" over the project index, above a lazy, virtualised folder tree. */
export function FileTree({
	api,
	projectId,
	activePath,
	focusFilter,
	reveal,
	onOpen,
	refreshToken,
	onExpandedFolders,
	marks,
	home,
	actions,
	label = 'Project files',
}: {
	/** What the tree is a tree of. */
	label?: string
	actions?: TreeActions
	refreshToken?: number
	onExpandedFolders?: (folders: readonly string[]) => void
	/** Working-tree changes by project path. */
	marks?: ReadonlyMap<string, FileMark>
	/** The tree is the whole pane, not a column beside a document. */
	home?: boolean
	api: DesktopApi
	projectId: string
	activePath?: string
	reveal?: TreeReveal
	/** Changes when the filter should take focus, as when "+" opens quick open. */
	focusFilter?: number
	onOpen: (path: string) => void
}) {
	const resultsId = useId()
	const [query, setQuery] = useState('')
	const [index, setIndex] = useState<FileListing | 'failed'>()
	const [selected, setSelected] = useState(0)
	const input = useRef<HTMLInputElement>(null)
	// The whole-project listing is a walk of the repository, so it waits for the first query.
	const [wantIndex, setWantIndex] = useState(false)
	if (!wantIndex && query.trim().length > 0) setWantIndex(true)
	// biome-ignore lint/correctness/useExhaustiveDependencies: the refreshed project may have new paths.
	useEffect(() => {
		if (!wantIndex) return
		let current = true
		const list = api.projectFileIndex
		if (!list) {
			setIndex('failed')
			return
		}
		// What was last read here is searched at once, and gives way to what is read now.
		const held = heldListing(projectId)
		if (held) setIndex(held)
		readListing(projectId, list(projectId))
			.then((value) => current && setIndex(value))
			.catch(() => current && setIndex('failed'))
		return () => {
			current = false
		}
	}, [api, projectId, wantIndex, refreshToken])
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks for focus.
	useEffect(() => {
		if (!focusFilter) return
		input.current?.focus()
		// Typing over what is there beats appending to an old query.
		input.current?.select()
	}, [focusFilter])
	const prepared = useMemo(() => {
		if (!index || index === 'failed') return null
		const { paths, whole } = filterNames(index)
		return { index: prepareIndex(paths), whole }
	}, [index])
	const hits = useMemo(
		(): FilterHit[] =>
			prepared && query.trim()
				? searchFiles(prepared.index, query).map((hit) => ({
						...hit,
						opens: prepared.whole.get(hit.path) ?? hit.path,
					}))
				: [],
		[prepared, query],
	)
	const filtering = query.trim().length > 0
	// A file chosen from the results ends the search, so the tree comes back with it revealed.
	const openHit = (path: string) => {
		setQuery('')
		onOpen(path)
	}
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new query starts at the best match.
	useEffect(() => setSelected(0), [query])
	return (
		<div className="file-tree-column" data-home={home || undefined}>
			<label className="file-tree-filter">
				<SearchIcon aria-hidden="true" />
				<input
					ref={input}
					type="text"
					value={query}
					placeholder="Filter files…"
					aria-label="Filter files"
					role="combobox"
					aria-expanded={filtering && hits.length > 0}
					aria-controls={resultsId}
					aria-autocomplete="list"
					aria-activedescendant={
						filtering && hits[selected] ? `${resultsId}-${selected}` : undefined
					}
					spellCheck={false}
					autoComplete="off"
					onChange={(event) => setQuery(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === 'Escape') setQuery('')
						else if (event.key === 'ArrowDown') {
							event.preventDefault()
							setSelected((value) => Math.min(hits.length - 1, value + 1))
						} else if (event.key === 'ArrowUp') {
							event.preventDefault()
							setSelected((value) => Math.max(0, value - 1))
						} else if (event.key === 'Enter') {
							const hit = hits[selected]
							if (hit) openHit(hit.opens)
						}
					}}
				/>
			</label>
			{filtering &&
				(index === undefined ? (
					<p className="file-tree-empty">Reading the project…</p>
				) : index === 'failed' ? (
					<p className="file-tree-empty" role="alert">
						The project files could not be listed.
					</p>
				) : (
					<>
						<FilterResults
							id={resultsId}
							hits={hits}
							active={activePath}
							selected={selected}
							onOpen={openHit}
							actions={actions}
						/>
						{index.truncated && (
							<p className="file-tree-note">Very large project: only part of it is searched.</p>
						)}
					</>
				))}
			{/* Kept mounted while filtering, so the folders a person opened stay open. */}
			<div className="file-tree-host" hidden={filtering}>
				<Tree
					api={api}
					projectId={projectId}
					activePath={activePath}
					reveal={reveal}
					onOpen={onOpen}
					refreshToken={refreshToken}
					onExpandedFolders={onExpandedFolders}
					marks={marks}
					actions={actions}
					label={label}
				/>
			</div>
		</div>
	)
}
