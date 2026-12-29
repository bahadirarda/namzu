/* Command surface adapted from the user's local design-system composition. */
import { Autocomplete } from '@base-ui/react/autocomplete'
import { Dialog } from '@base-ui/react/dialog'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import {
	matchesCommandOrText,
	matchesCommandQuery,
	matchesCommandShortcut,
} from './command-palette-filter.js'
import { XIcon } from './icons.js'
import {
	SEARCH_SCOPES,
	type SearchScope,
	projectSearchGroups,
	projectSearchMessage,
	projectSearchNote,
} from './project-search-results.js'
import { foldedIncludes } from './text-fold.js'
import type { ConversationTextMatches } from './use-conversation-search.js'
import type { ProjectSearch } from './use-project-search.js'
import './command-palette.css'

export interface CommandPaletteItem {
	id: string
	label: string
	group: string
	keywords?: readonly string[]
	icon?: ReactNode
	meta?: string
	/** When it last changed, after `meta` once something is typed; a long name gives way to it. */
	day?: string
	/** Ends `meta` and stays whole when that is cut, as a line number does. */
	tail?: string
	/** Chords work while open; the application registers global shortcuts. */
	shortcut?: readonly string[]
	disabled?: boolean
	/** Listed before anything is typed; every other item appears once something is. */
	atRest?: boolean
	/** Drawn in place of the label, where part of it is marked. */
	content?: ReactNode
	/** What the row is called when its label does not name it. */
	name?: string
	title?: string
	/** Already answers what is typed: whoever listed it did the matching. */
	matched?: boolean
	onAction: () => void
}

export interface CommandPaletteProps {
	open: boolean
	onOpenChange: (open: boolean) => void
	/** Asked only while the box is drawn, so that a closed one costs its owner nothing. */
	items: () => readonly CommandPaletteItem[]
	triggerRef?: RefObject<HTMLElement | null>
	/** Where focus goes when the element that opened the palette is gone or is the page itself. */
	fallbackFocusRef?: RefObject<HTMLElement | null>
	loading?: boolean
	notice?: string
	onRetry?: () => void
	/** Called with the text in the box; the host may answer with `textMatches`. */
	onQueryChange?: (query: string) => void
	/** Conversations whose own text matched what is in the box, with an excerpt each. */
	textMatches?: ConversationTextMatches
	/** The text in the box is still being searched for in what conversations said. */
	searching?: boolean
	/** That search could not read every conversation. */
	searchIncomplete?: boolean
	onSearchRetry?: () => void
	/** The project's own files, by name and by what they hold; absent where there are none. */
	projectSearch?: ProjectSearch
}

export function CommandPalette({
	open,
	onOpenChange,
	items,
	triggerRef,
	fallbackFocusRef,
	loading,
	notice,
	onRetry,
	onQueryChange,
	textMatches,
	searching,
	searchIncomplete,
	onSearchRetry,
	projectSearch,
}: CommandPaletteProps) {
	const input = useRef<HTMLInputElement>(null)
	const invoked = useRef(false)
	useEffect(() => {
		if (open) invoked.current = false
	}, [open])
	const run = (item: CommandPaletteItem) => {
		if (item.disabled) return
		invoked.current = true
		onOpenChange(false)
		item.onAction()
	}
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Backdrop className="command-palette-backdrop" />
				<Dialog.Viewport className="command-palette-viewport">
					<Listed items={items}>
						{(listed) => (
							<Dialog.Popup
								className="command-palette-popup"
								initialFocus={input}
								finalFocus={() => {
									if (invoked.current) return false
									const opener = triggerRef?.current
									if (opener?.isConnected && opener !== document.body) return opener
									return fallbackFocusRef?.current ?? true
								}}
								onKeyDown={(event) => {
									if (event.nativeEvent.isComposing || event.keyCode === 229) return
									const item = listed.find((item) => matchesCommandShortcut(item.shortcut, event))
									if (!item) return
									event.preventDefault()
									event.stopPropagation()
									run(item)
								}}
							>
								<Dialog.Title className="command-palette-accessible">
									Search conversations and actions
								</Dialog.Title>
								<CommandResults
									items={listed}
									inputRef={input}
									loading={loading}
									notice={notice}
									onRetry={onRetry}
									onRun={run}
									onQueryChange={onQueryChange}
									textMatches={textMatches}
									searching={searching}
									searchIncomplete={searchIncomplete}
									onSearchRetry={onSearchRetry}
									projectSearch={projectSearch}
								/>
							</Dialog.Popup>
						)}
					</Listed>
				</Dialog.Viewport>
			</Dialog.Portal>
		</Dialog.Root>
	)
}

/** Drawn only inside the open box, or the closing one: this is where the rows are asked for. */
function Listed({
	items,
	children,
}: {
	items: () => readonly CommandPaletteItem[]
	children: (listed: readonly CommandPaletteItem[]) => ReactNode
}) {
	return children(items())
}

function CommandResults({
	items,
	inputRef,
	loading,
	notice,
	onRetry,
	onRun,
	onQueryChange,
	textMatches,
	searching,
	searchIncomplete,
	onSearchRetry,
	projectSearch,
}: {
	items: readonly CommandPaletteItem[]
	inputRef: RefObject<HTMLInputElement | null>
	loading?: boolean
	notice?: string
	onRetry?: () => void
	onRun: (item: CommandPaletteItem) => void
	onQueryChange?: (query: string) => void
	textMatches?: ConversationTextMatches
	searching?: boolean
	searchIncomplete?: boolean
	onSearchRetry?: () => void
	projectSearch?: ProjectSearch
}) {
	const [query, setQuery] = useState('')
	const [chosenScope, setScope] = useState<SearchScope>('all')
	const scope = projectSearch ? chosenScope : 'all'
	// Matches answer one query; once the box holds another they say nothing.
	const excerpts =
		textMatches && textMatches.query === query.trim() ? textMatches.excerpts : undefined
	const typed = query.trim()
	// A row that cannot be chosen is not offered. Before anything is typed only the rows for going
	// back to work are.
	const offered = items
		.filter((item) => !item.disabled && (typed !== '' || item.atRest))
		.map((item) => (typed === '' ? { ...item, day: undefined } : item))
	const named = (item: CommandPaletteItem) => matchesCommandQuery(item, typed, foldedIncludes)
	// Matches found only in what was said arrive after the names do; they go last, under their own
	// heading, so no row moves from under the highlight when they land.
	const saidOnly = (item: CommandPaletteItem) =>
		typed !== '' && excerpts?.has(item.id) === true && !named(item)
	const groups = new Map<string, CommandPaletteItem[]>()
	for (const item of [
		...offered.filter((item) => !saidOnly(item)),
		...offered.filter(saidOnly).map((item) => ({
			...item,
			group: item.group === 'Archived' ? item.group : 'Found in conversations',
		})),
	]) {
		const members = groups.get(item.group)
		if (members) members.push(item)
		else groups.set(item.group, [item])
	}
	const listed = [
		...(scope === 'all' ? [...groups].map(([label, members]) => ({ label, items: members })) : []),
		...(projectSearch ? projectSearchGroups(projectSearch, scope, query) : []),
	]
	// Conversations and the files' text answer at their own times. For one query a group keeps the
	// place it first had and a later one goes under it, so no row moves from under the highlight.
	const order = useRef({ key: '', labels: [] as string[] })
	const key = `${scope}\0${query}`
	if (order.current.key !== key) order.current = { key, labels: [] }
	for (const { label } of listed)
		if (!order.current.labels.includes(label)) order.current.labels.push(label)
	const grouped = projectSearch
		? listed.sort(
				(left, right) =>
					order.current.labels.indexOf(left.label) - order.current.labels.indexOf(right.label),
			)
		: listed
	// Each scope says its own reason for an empty list; "All" keeps the one for conversations.
	const conversations = scope === 'all'
	const found = projectSearch ? projectSearchMessage(projectSearch, scope, query) : undefined
	const note = projectSearch ? projectSearchNote(projectSearch, scope) : undefined
	const busy = conversations && (loading || searching)
	const status = conversations
		? loading
			? 'Loading conversations…'
			: searching
				? 'Searching what was said…'
				: searchIncomplete
					? 'Some conversations could not be searched.'
					: (notice ?? note)
		: note
	const action = conversations
		? !busy && searchIncomplete && onSearchRetry
			? {
					label: 'Try again',
					run: () => {
						inputRef.current?.focus()
						onSearchRetry()
					},
				}
			: !busy && notice && onRetry
				? { label: 'Retry', run: onRetry }
				: undefined
		: found?.failed
			? {
					label: 'Try again',
					run: () => {
						inputRef.current?.focus()
						projectSearch?.retry()
					},
				}
			: undefined
	const chooseScope = (next: SearchScope) => {
		setScope(next)
		inputRef.current?.focus()
	}
	return (
		<Autocomplete.Root
			inline
			open
			items={grouped}
			value={query}
			onValueChange={(value) => {
				setQuery(value)
				onQueryChange?.(value)
				projectSearch?.onQueryChange(value)
			}}
			itemToStringValue={(item: CommandPaletteItem) => item.label}
			filter={(item: CommandPaletteItem, value) =>
				item.matched || matchesCommandOrText(item, value, foldedIncludes, excerpts)
			}
			autoHighlight="always"
			keepHighlight
			loopFocus={false}
		>
			<div className="command-palette-search">
				<Autocomplete.Input
					ref={inputRef}
					className="command-palette-input"
					aria-label={conversations ? 'Search conversations and actions' : 'Search files'}
					aria-description={projectSearch ? 'Tab switches search' : undefined}
					placeholder={conversations ? 'Search conversations and actions' : 'Search files'}
					autoComplete="off"
					spellCheck={false}
					onKeyDown={(event) => {
						// Let input methods commit text without selecting a command or
						// dismissing the enclosing modal.
						if (event.nativeEvent.isComposing || event.keyCode === 229) {
							event.preventBaseUIHandler()
							event.stopPropagation()
						} else if (event.key === 'Home' || event.key === 'End') {
							// These keys edit the focused text field, including Shift and
							// platform modifiers. Keep the browser's default selection.
							event.preventBaseUIHandler()
							event.stopPropagation()
						} else if (
							// A button under the list keeps Tab as the way to it.
							projectSearch &&
							!action &&
							event.key === 'Tab' &&
							!event.ctrlKey &&
							!event.metaKey &&
							!event.altKey
						) {
							event.preventDefault()
							const step = event.shiftKey ? SEARCH_SCOPES.length - 1 : 1
							const at = SEARCH_SCOPES.findIndex((item) => item.id === scope)
							const next = SEARCH_SCOPES[(at + step) % SEARCH_SCOPES.length]
							if (next) setScope(next.id)
						}
					}}
				/>
				<Dialog.Close className="command-palette-close" aria-label="Close search">
					<XIcon aria-hidden="true" />
				</Dialog.Close>
			</div>
			{projectSearch && (
				<div className="command-palette-scopes" role="tablist" aria-label="Search in">
					{SEARCH_SCOPES.map((item) => (
						<button
							key={item.id}
							type="button"
							role="tab"
							tabIndex={action ? 0 : -1}
							aria-selected={item.id === scope}
							onClick={() => chooseScope(item.id)}
						>
							{item.label}
						</button>
					))}
				</div>
			)}
			<Autocomplete.List
				className="command-palette-list"
				aria-label={conversations ? 'Conversations and actions' : 'Files'}
			>
				{(group: { label: string; items: readonly CommandPaletteItem[] }) => (
					<Autocomplete.Group
						key={group.label}
						items={group.items}
						className="command-palette-group"
					>
						<Autocomplete.GroupLabel className="command-palette-group-label">
							{group.label}
						</Autocomplete.GroupLabel>
						<Autocomplete.Collection>
							{(item: CommandPaletteItem) => (
								<Autocomplete.Item
									key={item.id}
									value={item}
									disabled={item.disabled}
									className="command-palette-item"
									data-command-id={item.id}
									aria-label={item.name ?? item.label}
									title={item.title}
									onClick={() => onRun(item)}
								>
									<span className="command-palette-icon" aria-hidden="true">
										{item.icon}
									</span>
									{excerpts?.get(item.id) && excerpts.get(item.id) !== item.label ? (
										<span className="command-palette-text">
											<span className="command-palette-label">{item.label}</span>
											<span className="command-palette-excerpt">{excerpts.get(item.id)}</span>
										</span>
									) : (
										<span className="command-palette-label">{item.content ?? item.label}</span>
									)}
									{(item.meta || item.day) && (
										<span className="command-palette-meta">
											{item.meta && <span className="command-palette-place">{item.meta}</span>}
											{item.tail && <span className="command-palette-day">{item.tail}</span>}
											{item.day && (
												<span className="command-palette-day">
													{item.meta ? ` · ${item.day}` : item.day}
												</span>
											)}
										</span>
									)}
									{item.shortcut?.length ? (
										// The whole chord in one keycap, written as the menus write it.
										<span className="command-palette-shortcut" aria-hidden="true">
											<kbd>{item.shortcut.join('+')}</kbd>
										</span>
									) : null}
								</Autocomplete.Item>
							)}
						</Autocomplete.Collection>
					</Autocomplete.Group>
				)}
			</Autocomplete.List>
			<Autocomplete.Empty className="command-palette-empty">
				{found
					? found.text
					: loading
						? 'Loading conversations…'
						: searching
							? 'Searching…'
							: searchIncomplete
								? 'No match in what could be searched.'
								: 'No matching conversations or actions.'}
			</Autocomplete.Empty>
			{status || action ? (
				<div className="command-palette-status">
					<output>{status}</output>
					{action && (
						<button type="button" onClick={action.run}>
							{action.label}
						</button>
					)}
				</div>
			) : null}
			<footer className="command-palette-footer" aria-hidden="true">
				<span>
					<kbd>↑</kbd>
					<kbd>↓</kbd>
					Move
				</span>
				<span>
					<kbd>↵</kbd>
					Open
				</span>
				<span>
					<kbd>Esc</kbd>
					Close
				</span>
			</footer>
		</Autocomplete.Root>
	)
}
